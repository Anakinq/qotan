/**
 * Qotan AI service — the internal orchestrator for a single agent turn.
 *
 * Flow (tenant-safe by construction):
 *   1. caller is authenticated and a member of the business
 *   2. conversation must belong to the business (RLS-scoped read)
 *   3. agent settings must be enabled (missing settings => enabled by default)
 *   4. a provider must be configured (never crashes the rest of Qotan)
 *   5. lightweight rate limit
 *   6. persist the user turn through the member client (RLS allows role='user')
 *   7. load bounded history + retrieve verified business context (intent-driven)
 *   8. assemble modular system prompt, call provider (with retry) via agent loop
 *   9. the agent loop supports multi-iteration tool calling for business intelligence
 *  10. normalize the response, persist the assistant turn through the service
 *      role (members can never forge assistant turns)
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { createAdminSupabaseClient, createServerSupabaseClient, getCurrentUser } from '@/lib/auth/supabase-server'
import { getUserBusinessMembership } from '@/lib/auth/tenant'
import { normalizeAgentSettings } from '@/lib/ai/context'
import { getAiModelConfig, getHistoryMessageLimit, type AiEnv, type AiModelConfig } from '@/lib/ai/config'
import { buildHistoryMessages, loadRecentMessages } from '@/lib/ai/history'
import { normalizeProviderResult, type NormalizedAgentResponse } from '@/lib/ai/normalize'
import { buildSystemPrompt } from '@/lib/ai/prompts'
import { createGateway } from '@/lib/ai/gateway'
import { defaultConversationRateLimiter, type ConversationRateLimiter } from '@/lib/ai/rate-limit'
import { assertWithinPlan, type PlanGateResult } from '@/lib/subscriptions'
import { recordAiRequest, type AiRequestLogEntry } from '@/lib/ai/cost'
import { AiProviderError, type AiGenerateRequest, type AiProvider } from '@/lib/ai/types'
import { runDeterministicEngine } from '@/lib/deterministic/responder'
import type { DeterministicResponse } from '@/lib/deterministic/types'
import { formatSourceList } from '@/lib/retrieval/format'
import { retrieveBusinessContext } from '@/lib/retrieval/orchestrator'
import { handlePendingTurn, parseAndPropose, pendingActionNote } from '@/lib/actions/service'
import { findActiveProposal } from '@/lib/actions/store'
import type { ActionContext, ActionTurnResult } from '@/lib/actions/types'
import { createKnowledgeProposal, confirmKnowledgeProposal, rejectKnowledgeProposal, retargetPendingProductProposal } from '@/lib/teach'
import { isTeachingInstruction } from '@/lib/teach/detection'
import { isProductClarification, resolveProductReference } from '@/lib/teach/product-reference'
import { isConfirmation, isDecline } from '@/lib/actions/confirmation'
import type { TeachContext } from '@/lib/teach'
import { runAgentLoop } from '@/lib/ai/agent-loop'
import type { ToolContext } from '@/lib/ai/tools/types'
import { randomUUID } from 'node:crypto'

import { AppError, ForbiddenError, NotFoundError, UnauthorizedError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAiDiagnostic } from '@/lib/ai/diagnostics'
import { buildUiContextBlock, isContextualQuestion } from '@/lib/qotan/ui-context'

export class AiNotConfiguredError extends AppError {
  constructor() {
    super('The AI agent is not configured for this workspace.', { statusCode: 503, code: 'AI_NOT_CONFIGURED' })
    this.name = 'AiNotConfiguredError'
  }
}

export class AiDisabledError extends AppError {
  constructor() {
    super('The AI agent is disabled for this business.', { statusCode: 403, code: 'AI_DISABLED' })
    this.name = 'AiDisabledError'
  }
}

export class AiRateLimitedError extends AppError {
  readonly retryAfterSeconds: number
  constructor(retryAfterSeconds: number) {
    super('Too many AI requests. Please wait a moment and try again.', {
      statusCode: 429,
      code: 'AI_RATE_LIMITED',
    })
    this.name = 'AiRateLimitedError'
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export class AiPlanLimitError extends AppError {
  constructor(message?: string) {
    super(message ?? 'Your plan limit has been reached. Upgrade your plan to continue.', {
      statusCode: 402,
      code: 'AI_PLAN_LIMIT',
    })
    this.name = 'AiPlanLimitError'
  }
}

export class AiPlanUnavailableError extends AppError {
  constructor(message?: string) {
    super(message ?? 'We could not verify this plan right now. Please try again shortly.', {
      statusCode: 503,
      code: 'AI_PLAN_UNAVAILABLE',
    })
    this.name = 'AiPlanUnavailableError'
  }
}

export interface AgentTurnInput {
  businessId: string
  conversationId: string
  message: string
  /** Authenticated member ID supplied by the HTTP route to avoid a duplicate auth round trip. */
  userId?: string
  /**
   * Optional safe, pre-rendered channel context section (Phase 4.4C). Never
   * identifiers, secrets or raw payloads — only display-safe prose describing
   * the channel and verification state. Appended below the core rules when set.
   */
  channelContext?: string
  /**
   * Optional UI context — where the user is in the dashboard.
   * Small, explicit, never DOM. Used only for contextual questions.
   */
  uiContext?: import('@/lib/qotan/ui-context').QotanUiContext | null
}

export interface AgentTurnResult {
  conversationId: string
  userMessageId: string
  assistantMessageId: string
  response: NormalizedAgentResponse
  sources: string[]
  queryType: string
  /** Present when the turn was handled by the action engine. */
  action: ActionTurnResult | null
  /** Present when the response was saved as a draft pending approval. */
  isDraft?: boolean
}

export interface AgentServiceDeps {
  provider: AiProvider | null
  modelConfig: AiModelConfig
  historyLimit: number
  rateLimiter: ConversationRateLimiter
  /**
   * Plan gate for the `ai_messages` resource. Optional so unit tests can run
   * without a subscriptions catalog; when absent the gate is skipped.
   */
  assertPlan?: (admin: SupabaseClient, businessId: string) => Promise<PlanGateResult>
  /**
   * AI usage recorder. Optional so unit tests can run without the cost module;
   * when absent the recording is skipped.
   */
  recordUsage?: (admin: SupabaseClient, entry: AiRequestLogEntry) => Promise<void>
}

export function createAgentDeps(env: AiEnv = process.env): AgentServiceDeps {
  return {
    provider: createGateway({ env }),
    modelConfig: getAiModelConfig(env),
    historyLimit: getHistoryMessageLimit(env),
    rateLimiter: defaultConversationRateLimiter,
    assertPlan: (admin, businessId) => assertWithinPlan(admin, { businessId, resource: 'ai_messages' }),
    recordUsage: recordAiRequest,
  }
}

export interface AgentTurnContext {
  supabase: SupabaseClient
  admin: SupabaseClient
  /**
   * Business member driving the turn. Null for channel principals (Phase 4.4C):
   * a channel sender is never a real member UUID and must not be treated as one.
   */
  userId: string | null
  deps: AgentServiceDeps
  /**
   * Optional rate-limit key override. Channel turns must not collide with
   * member-driven keys, so the channel bridge passes
   * `channel:${businessId}:${conversationId}`.
   */
  rateLimitKey?: string
}

function _sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface AiRequestTimings {
  requestId: string
  startedAt: number
  apiReceivedAt?: number
  authCompletedAt?: number
  businessResolvedAt?: number
  conversationResolvedAt?: number
  deterministicEngineStartedAt?: number
  deterministicEngineCompletedAt?: number
  routeDecidedAt?: number
  aiGatewayStartedAt?: number
  providerRequestStartedAt?: number
  providerFirstResponseAt?: number
  providerFirstTokenAt?: number
  providerCompletedAt?: number
  responseParsingStartedAt?: number
  responseParsingCompletedAt?: number
  databaseWriteStartedAt?: number
  databaseWriteCompletedAt?: number
  apiResponseSentAt?: number
}

function markTiming(timings: AiRequestTimings, key: Exclude<keyof AiRequestTimings, 'requestId' | 'startedAt'>): void {
  ;(timings as unknown as Record<string, number | undefined>)[key] = Date.now()
}

function logAiRequestStage(timings: AiRequestTimings, stage: string): void {
  const elapsed = Date.now() - timings.startedAt
  logger.debug(`AI_REQUEST_${stage.toUpperCase()}`, {
    requestId: timings.requestId,
    stage,
    elapsedMs: elapsed,
  })
}

function generateRequestId(): string {
  try {
    return `qtn_ai_${randomUUID().slice(0, 8).toUpperCase()}`
  } catch {
    return `qtn_ai_${Date.now().toString(36).toUpperCase()}`
  }
}

function logAiRequestSummary(
  timings: AiRequestTimings,
  route: 'deterministic' | 'ai',
  status: 'success' | 'failed',
  error?: string,
  extra?: { businessId?: string; conversationId?: string; provider?: string | null; model?: string | null; queryType?: string },
): void {
  const totalMs = Date.now() - timings.startedAt
  const stages: Record<string, number> = {}
  
  if (timings.apiReceivedAt) stages.apiReceived = timings.apiReceivedAt - timings.startedAt
  if (timings.authCompletedAt) stages.authCompleted = timings.authCompletedAt - (timings.apiReceivedAt ?? timings.startedAt)
  if (timings.businessResolvedAt) stages.businessResolved = timings.businessResolvedAt - (timings.authCompletedAt ?? timings.startedAt)
  if (timings.conversationResolvedAt) stages.conversationResolved = timings.conversationResolvedAt - (timings.businessResolvedAt ?? timings.startedAt)
  if (timings.deterministicEngineStartedAt && timings.deterministicEngineCompletedAt) {
    stages.deterministicEngine = timings.deterministicEngineCompletedAt - timings.deterministicEngineStartedAt
  }
  if (timings.routeDecidedAt) stages.routeDecided = timings.routeDecidedAt - (timings.deterministicEngineCompletedAt ?? timings.conversationResolvedAt ?? timings.startedAt)
  if (timings.aiGatewayStartedAt && timings.providerCompletedAt) {
    stages.aiGateway = timings.providerCompletedAt - timings.aiGatewayStartedAt
  }
  if (timings.providerRequestStartedAt && timings.providerFirstResponseAt) {
    stages.firstToken = timings.providerFirstResponseAt - timings.providerRequestStartedAt
  }
  if (timings.providerRequestStartedAt && timings.providerCompletedAt) {
    stages.providerTotal = timings.providerCompletedAt - timings.providerRequestStartedAt
  }
  if (timings.responseParsingStartedAt && timings.responseParsingCompletedAt) {
    stages.responseParsing = timings.responseParsingCompletedAt - timings.responseParsingStartedAt
  }
  if (timings.databaseWriteStartedAt && timings.databaseWriteCompletedAt) {
    stages.databaseWrite = timings.databaseWriteCompletedAt - timings.databaseWriteStartedAt
  }
  if (timings.apiResponseSentAt) stages.apiResponseSent = timings.apiResponseSentAt - (timings.databaseWriteCompletedAt ?? timings.startedAt)

  logger.info('AI_REQUEST_SUMMARY', {
    requestId: timings.requestId,
    route,
    status,
    totalMs,
    stages,
    error,
    businessId: extra?.businessId,
    conversationId: extra?.conversationId,
    provider: extra?.provider,
    model: extra?.model,
    queryType: extra?.queryType,
  })

  // Record to in-memory diagnostics (no PII)
  if (extra?.businessId && extra?.conversationId) {
    recordAiDiagnostic({
      requestId: timings.requestId,
      timestamp: new Date().toISOString(),
      businessId: extra.businessId,
      conversationId: extra.conversationId,
      route,
      provider: extra.provider ?? null,
      model: extra.model ?? null,
      totalMs,
      stages,
      status,
      errorCode: error,
      queryType: extra.queryType,
    })
  }
}

function getTeachingConversationContext(
  history: Awaited<ReturnType<typeof loadRecentMessages>>,
  currentMessage: string,
) {
  const currentTurnWasLoaded = history.at(-1)?.role === 'user' && history.at(-1)?.content === currentMessage
  const previousTurns = currentTurnWasLoaded ? history.slice(0, -1) : history
  return previousTurns
    .filter((turn): turn is typeof turn & { role: 'user' | 'assistant' } => turn.role === 'user' || turn.role === 'assistant')
    .slice(-8)
}

/**
 * Check if there's a pending knowledge proposal awaiting confirmation.
 */
async function findPendingKnowledgeProposal(
  supabase: SupabaseClient,
  businessId: string,
  conversationId: string,
): Promise<import('@/lib/teach/types').KnowledgeProposal | null> {
  const { data } = await supabase
    .from('knowledge_proposals')
    .select('*')
    .eq('business_id', businessId)
    .eq('conversation_id', conversationId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return data as import('@/lib/teach/types').KnowledgeProposal | null
}

/**
 * Try to handle the message deterministically. Returns the deterministic
 * response if successful, null if the message should be passed to the AI agent.
 */
async function tryDeterministicResponse(
  supabase: SupabaseClient,
  businessId: string,
  conversationId: string,
  customerId: string | null,
  message: string,
): Promise<DeterministicResponse | null> {
  try {
    const result = await runDeterministicEngine(supabase, businessId, conversationId, customerId, message)

    // AMBIGUOUS product sub-intent: no product term, no domain term, no
    // numeric/price signal. Degrade to the LLM path — the deterministic
    // layer cannot resolve this without conversation memory.
    if (result.productSubIntent === 'AMBIGUOUS') {
      logger.debug('Ambiguous product sub-intent, falling back to AI', {
        businessId,
        conversationId,
      })
      return null
    }

    if (result.handled && result.confidence === 'high') {
      logger.info('Deterministic engine handled message', {
        businessId,
        conversationId,
        intent: result.intent,
        source: result.source,
      })
      return result
    }
    
    logger.debug('Deterministic engine did not handle message', {
      businessId,
      conversationId,
      intent: result.intent,
      confidence: result.confidence,
      reason: result.reason,
    })
    
    return null
  } catch (error) {
    logger.error('Deterministic engine error, falling back to AI', {
      businessId,
      conversationId,
      error: error instanceof Error ? error.message : 'Unknown',
    })
    return null
  }
}

interface NormalFlowResult {
  response: NormalizedAgentResponse
  provider: string | null
  queryType: string
  sources: string[]
  retrievalLatencyMs: number
  actionTurn: ActionTurnResult | null
  request: AiGenerateRequest | null
}

/**
 * Phase 12 normal flow: deterministic engine → agent loop (tool-calling AI).
 * Extracted so teach branches can fall through to it without duplicating code.
 */
async function runNormalFlow(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  businessId: string,
  conversationId: string,
  customerId: string | null,
  message: string,
  deps: AgentServiceDeps,
  settings: { agentName: string; tone: string; instructions: string | null },
  history: Awaited<ReturnType<typeof loadRecentMessages>>,
  actionContext: ActionContext,
  channelContext?: string,
  uiContext?: import('@/lib/qotan/ui-context').QotanUiContext | null,
  timings?: AiRequestTimings,
  isManager?: boolean,
): Promise<NormalFlowResult> {
  const deterministicResult = await tryDeterministicResponse(supabase, businessId, conversationId, customerId, message)

  if (deterministicResult?.response) {
    return {
      response: { text: deterministicResult.response, model: 'deterministic-engine', usage: null, latencyMs: 0 },
      provider: null,
      queryType: deterministicResult.intent ?? 'deterministic',
      sources: [deterministicResult.source],
      retrievalLatencyMs: 0,
      actionTurn: null,
      request: null,
    }
  }

  if (!deps.provider) {
    throw new AiNotConfiguredError()
  }

  const retrievalStartedAt = Date.now()
  const businessContext = await retrieveBusinessContext({ supabase, businessId, query: message, customerId, isManager })
  const retrievalLatencyMs = Date.now() - retrievalStartedAt
  const sources = formatSourceList(businessContext)

  let pendingNote: string | null = null
  const pendingProposal = await findActiveProposal(actionContext.supabase, { businessId, conversationId }).catch(() => null)
  if (pendingProposal) {
    pendingNote = `The following proposal is awaiting the customer's confirmation and must not be proposed again: ${pendingActionNote(pendingProposal)}.`
  }

  const uiContextBlock = uiContext && isContextualQuestion(message) ? buildUiContextBlock(uiContext) : null
  if (uiContextBlock) {
    logger.debug('UI context injected', { businessId, conversationId, section: uiContext?.section, query: message.slice(0, 40) })
  }

  const systemPrompt = buildSystemPrompt({
    agentName: settings.agentName,
    tone: settings.tone,
    instructions: settings.instructions,
    context: businessContext,
    pendingActionNote: pendingNote,
    channelContext,
    uiContextBlock,
    agentMode: true,
  })

  // Build tool context for the agent loop
  const toolCtx: ToolContext = {
    supabase,
    admin,
    businessId,
    conversationId,
    customerId,
    userId: actionContext.userId ?? null,
    isManager: isManager ?? false,
  }

  // Run the agent loop with tool calling
  const agentResult = await runAgentLoop({
    provider: deps.provider,
    modelConfig: deps.modelConfig,
    systemPrompt,
    history: buildHistoryMessages(history, deps.historyLimit),
    userMessage: message,
    toolContext: toolCtx,
    isManager: isManager ?? false,
    toolsEnabled: true,
  })

  let response = normalizeProviderResult({
    text: agentResult.text,
    model: agentResult.model,
    usage: agentResult.usage,
    latencyMs: agentResult.latencyMs,
    maxTokens: deps.modelConfig.maxTokens,
  })

  // If the agent loop used tools, note that in the query type
  const queryType = agentResult.toolCallsMade > 0
    ? `${businessContext.intent}.agent(${agentResult.toolNames.join(',')})`
    : businessContext.intent

  const actionTurn = await parseAndPropose(actionContext, response.text)
  if (actionTurn) {
    response = { ...response, text: actionTurn.message }
  }

  return {
    response,
    provider: agentResult.provider,
    queryType,
    sources,
    retrievalLatencyMs,
    actionTurn,
    request: null,
  }
}

async function checkManagerRole(client: SupabaseClient, userId: string, businessId: string): Promise<{ role: string } | null> {
  const { data } = await client
    .from('business_members')
    .select('role')
    .eq('user_id', userId)
    .eq('business_id', businessId)
    .maybeSingle()
  return data as { role: string } | null
}

export async function runAgentTurn(context: AgentTurnContext, input: AgentTurnInput): Promise<AgentTurnResult> {
  const { supabase, admin, userId, deps } = context
  
  // Initialize request timing
  const requestId = generateRequestId()
  const timings: AiRequestTimings = {
    requestId,
    startedAt: Date.now(),
  }
  
  const conversation = await supabase
    .from('ai_conversations')
    .select('id, business_id, status, customer_id')
    .eq('id', input.conversationId)
    .eq('business_id', input.businessId)
    .maybeSingle()

  markTiming(timings, 'conversationResolvedAt')
  logAiRequestStage(timings, 'conversation_resolved')

  if (!conversation.data) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'CONVERSATION_NOT_FOUND', { businessId: input.businessId, conversationId: input.conversationId })
    throw new NotFoundError('Conversation not found')
  }

  const settingsRes = await supabase.from('ai_agent_settings').select('*').eq('business_id', input.businessId).maybeSingle()
  const settings = normalizeAgentSettings(settingsRes.data)

  if (!settings.enabled) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_DISABLED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiDisabledError()
  }

  // Check reply mode
  if (settings.replyMode === 'off') {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_DISABLED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiDisabledError()
  }

  const rateLimit = deps.rateLimiter.check(context.rateLimitKey ?? `${userId}:${input.businessId}`)
  if (!rateLimit.allowed) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_RATE_LIMITED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiRateLimitedError(rateLimit.retryAfterSeconds)
  }

  if (deps.assertPlan) {
    const planGate = await deps.assertPlan(context.admin, input.businessId)
    if (!planGate.allowed) {
      const unavailable = planGate.reason === 'check_failed' || planGate.reason === 'no_plan'
      logAiRequestSummary(timings, 'deterministic', 'failed', unavailable ? 'AI_PLAN_UNAVAILABLE' : 'AI_PLAN_LIMIT', { businessId: input.businessId, conversationId: input.conversationId })
      if (unavailable) throw new AiPlanUnavailableError(planGate.message)
      throw new AiPlanLimitError(planGate.message)
    }
  }

  const userInsertPromise = supabase
    .from('ai_messages')
    .insert({ conversation_id: input.conversationId, business_id: input.businessId, role: 'user', content: input.message, metadata: {} })
    .select('id')
    .single()

  const historyPromise = loadRecentMessages(supabase, input.conversationId, deps.historyLimit)
  const [userInsert, historyWithPriorOrCurrent] = await Promise.all([userInsertPromise, historyPromise])
  markTiming(timings, 'databaseWriteCompletedAt')
  logAiRequestStage(timings, 'database_write_completed')
  if (userInsert.error || !userInsert.data) {
    logger.error('AI user message insert failed', { businessId: input.businessId, conversationId: input.conversationId, error: userInsert.error?.message })
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_MESSAGE_WRITE_FAILED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AppError('Unable to record the message', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
  }

  // -----------------------------------------------------------------------
  // Phase 14 — Human handover guard
  //
  // When a conversation has been escalated (human owns it), QOTAN must not
  // run deterministic processing, AI, Teach QOTAN, or any other response
  // generation.  The customer message is already persisted above so the
  // human can see it in the inbox.  We persist a minimal assistant marker
  // for the audit trail and return immediately.
  // -----------------------------------------------------------------------
  const conversationStatus = (conversation.data as { status: string } | null)?.status
  if (conversationStatus === 'escalated') {
    const markerInsert = await admin
      .from('ai_messages')
      .insert({
        conversation_id: input.conversationId,
        business_id: input.businessId,
        role: 'assistant',
        content: '',
        metadata: {
          provider: 'handover',
          model: 'handover',
          latency_ms: 0,
          usage: null,
          query_type: 'handover',
          sources: [],
          retrieval_latency_ms: 0,
          deterministic: false,
          handover: true,
        },
      })
      .select('id')
      .single()

    if (markerInsert.error || !markerInsert.data) {
      logger.error('Handover marker insert failed', { businessId: input.businessId, conversationId: input.conversationId, error: markerInsert.error?.message })
    }

    logger.info('AI agent turn skipped — conversation handed over to human', {
      businessId: input.businessId,
      conversationId: input.conversationId,
    })
    logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'handover', model: 'handover', queryType: 'handover' })

    return {
      conversationId: input.conversationId,
      userMessageId: userInsert.data.id,
      assistantMessageId: markerInsert.data?.id ?? userInsert.data.id,
      response: { text: '', model: 'handover', usage: null, latencyMs: 0 },
      sources: [],
      queryType: 'handover',
      action: null,
    }
  }

  const history = historyWithPriorOrCurrent.filter((turn, index, turns) =>
    index !== turns.length - 1 || turn.role !== 'user' || turn.content !== input.message,
  )

  const customerId = (conversation.data as { customer_id: string | null } | null)?.customer_id ?? null

  const actionContext: ActionContext = {
    supabase,
    businessId: input.businessId,
    conversationId: input.conversationId,
    customerId,
    userId,
  }

  const pendingTurn = await handlePendingTurn(actionContext, input.message)

  let response: NormalizedAgentResponse
  let queryType: string
  let sources: string[] = []
  let retrievalLatencyMs = 0
  let actionTurn: ActionTurnResult | null = null
  let responseProvider: string | null = null
  let _request: AiGenerateRequest | null = null
  let route: 'deterministic' | 'ai' = 'deterministic'

  const membership = userId ? await checkManagerRole(admin, userId, input.businessId) : null
  const isManager = membership?.role === 'owner' || membership?.role === 'admin'

  if (pendingTurn) {
    response = {
      text: pendingTurn.message,
      model: 'action-engine',
      usage: null,
      latencyMs: 0,
    }
    queryType = `action.${pendingTurn.status}`
    actionTurn = pendingTurn
  } else if (isManager) {
    const pendingProposal = await findPendingKnowledgeProposal(supabase, input.businessId, input.conversationId)
    if (pendingProposal && isConfirmation(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await confirmKnowledgeProposal(teachCtx, pendingProposal.id)
      let text: string
      if (result.ok) {
        // Spec requires success feedback: Done. I've added ... — proposal message already includes success, but enrich
        text = `Done. I've saved that to your business information. ${result.message}`
      } else {
        logger.error('Teach confirm failed', { businessId: input.businessId, conversationId: input.conversationId, error: result.error, code: result.code })
        text = `I understood the change, but I couldn't save it right now. Nothing was changed. (${result.error})`
      }
      response = { text, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = 'teach.confirm'
      sources = ['knowledge_proposals']
    } else if (pendingProposal && isDecline(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await rejectKnowledgeProposal(teachCtx, pendingProposal.id)
      response = { text: result.ok ? `Okay, I won't save that. ${result.message}` : `Failed to reject proposal: ${result.error}`, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = 'teach.reject'
      sources = ['knowledge_proposals']
    } else if (pendingProposal && isProductClarification(input.message)) {
      const { data: products, error } = await supabase
        .from('products')
        .select('id, name, price, currency')
        .eq('business_id', input.businessId)
        .eq('status', 'active')
        .order('name', { ascending: true })
        .limit(100)
      const reference = error
        ? { kind: 'unresolved' as const }
        : resolveProductReference(input.message, getTeachingConversationContext(history, input.message), products ?? [])
      if (error) {
        logger.error('Pending proposal product clarification lookup failed', { businessId: input.businessId, conversationId: input.conversationId, error: error.message })
      }
      const clarification = reference.kind === 'resolved'
        ? await retargetPendingProductProposal(
            { supabase, businessId: input.businessId },
            pendingProposal.id,
            reference.product,
          )
        : {
            ok: false,
            message: reference.kind === 'ambiguous'
              ? `Which product do you mean: ${reference.products.map((product) => product.name).join(', ')}?`
              : 'Which product are you referring to?',
          }
      response = { text: clarification.message, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = clarification.ok ? 'teach.clarify' : 'teach.clarify_needed'
      sources = ['knowledge_proposals', 'products']
    } else if (isTeachingInstruction(input.message)) {
      const teachCtx: TeachContext = {
        supabase,
        admin,
        businessId: input.businessId,
        userId: userId!,
        conversationId: input.conversationId,
        conversationContext: getTeachingConversationContext(history, input.message),
      }
      const result = await createKnowledgeProposal(teachCtx, input.message)
      response = { text: result.ok ? result.message : result.error, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = result.ok ? 'teach.create' : 'teach.error'
      sources = result.ok ? ['knowledge_proposals'] : []
    } else {
      markTiming(timings, 'deterministicEngineStartedAt')
      logAiRequestStage(timings, 'deterministic_engine_started')
      
      const normal = await runNormalFlow(supabase, admin, input.businessId, input.conversationId, customerId, input.message, deps, settings, history, actionContext, input.channelContext, input.uiContext ?? null, timings, isManager)
      
      markTiming(timings, 'deterministicEngineCompletedAt')
      logAiRequestStage(timings, 'deterministic_engine_completed')
      
      markTiming(timings, 'routeDecidedAt')
      logAiRequestStage(timings, 'route_decided')
      
      response = normal.response
      responseProvider = normal.provider
      queryType = normal.queryType
      sources = normal.sources
      retrievalLatencyMs = normal.retrievalLatencyMs
      actionTurn = normal.actionTurn
      _request = normal.request
      route = response.model === 'deterministic-engine' ? 'deterministic' : 'ai'
    }
  } else {
    markTiming(timings, 'deterministicEngineStartedAt')
    logAiRequestStage(timings, 'deterministic_engine_started')
    
    const normal = await runNormalFlow(supabase, admin, input.businessId, input.conversationId, customerId, input.message, deps, settings, history, actionContext, input.channelContext, input.uiContext ?? null, timings, isManager)
    
    markTiming(timings, 'deterministicEngineCompletedAt')
    logAiRequestStage(timings, 'deterministic_engine_completed')
    
    markTiming(timings, 'routeDecidedAt')
    logAiRequestStage(timings, 'route_decided')
    
    response = normal.response
    responseProvider = normal.provider
    queryType = normal.queryType
    sources = normal.sources
    retrievalLatencyMs = normal.retrievalLatencyMs
    actionTurn = normal.actionTurn
    _request = normal.request
    route = response.model === 'deterministic-engine' ? 'deterministic' : 'ai'
  }

  markTiming(timings, 'databaseWriteStartedAt')
  logAiRequestStage(timings, 'database_write_started')

  // Handle approval mode: save as draft instead of sending
  const isApprovalMode = settings.replyMode === 'approval'
  const assistantContent = isApprovalMode ? '' : response.text
  const assistantMetadata = {
    provider: actionTurn ? 'action-engine' : response.model === 'teach-engine' ? 'teach-engine' : response.model === 'deterministic-engine' ? 'deterministic' : responseProvider ?? deps.provider!.name,
    model: response.model,
    latency_ms: response.latencyMs,
    usage: response.usage ?? null,
    query_type: queryType,
    sources,
    retrieval_latency_ms: retrievalLatencyMs,
    deterministic: response.model === 'deterministic-engine',
    is_draft: isApprovalMode,
    draft_content: isApprovalMode ? response.text : undefined,
    ...(actionTurn ? { action: actionTurn } : {}),
  }

  const assistantInsert = await admin
    .from('ai_messages')
    .insert({
      conversation_id: input.conversationId,
      business_id: input.businessId,
      role: 'assistant',
      content: assistantContent,
      metadata: assistantMetadata,
    })
    .select('id')
    .single()

  markTiming(timings, 'databaseWriteCompletedAt')
  logAiRequestStage(timings, 'database_write_completed')

  if (assistantInsert.error || !assistantInsert.data) {
    logger.error('AI assistant message insert failed', { businessId: input.businessId, conversationId: input.conversationId, error: assistantInsert.error?.message })
    logAiRequestSummary(timings, route, 'failed', 'AI_MESSAGE_WRITE_FAILED', { businessId: input.businessId, conversationId: input.conversationId, provider: responseProvider ?? deps.provider?.name ?? null, model: response.model, queryType })
    throw new AppError('Unable to record the AI response', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
  }

  logAiRequestSummary(timings, route, 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: actionTurn ? 'action-engine' : response.model === 'teach-engine' ? 'teach-engine' : response.model === 'deterministic-engine' ? 'deterministic' : responseProvider ?? deps.provider?.name ?? null, model: response.model, queryType })

  // Record AI usage for cost tracking (AI provider calls only)
  if (deps.recordUsage && route === 'ai' && deps.provider) {
    try {
      await deps.recordUsage(context.admin, {
        businessId: input.businessId,
        conversationId: input.conversationId,
        provider: responseProvider ?? deps.provider.name,
        model: response.model,
        promptTokens: response.usage?.promptTokens ?? null,
        completionTokens: response.usage?.completionTokens ?? null,
        totalTokens: response.usage?.totalTokens ?? null,
        latencyMs: response.latencyMs,
        status: 'success',
      })
    } catch {
      // recordAiRequest already logs internally; never fail the turn
    }
  }

  return {
    conversationId: input.conversationId,
    userMessageId: userInsert.data.id,
    assistantMessageId: assistantInsert.data.id,
    response: isApprovalMode ? { ...response, text: 'Your response has been saved as a draft and is pending approval.' } : response,
    sources,
    queryType,
    action: actionTurn,
    isDraft: isApprovalMode,
  }
}

/**
 * HTTP-facing entry point: authenticates the caller, verifies business
 * membership, then delegates to the testable `runAgentTurn`.
 */
export async function generateAgentResponse(input: AgentTurnInput): Promise<AgentTurnResult> {
  let userId = input.userId ?? null
  if (!userId) {
    const user = await getCurrentUser()
    if (!user) {
      throw new UnauthorizedError()
    }
    const membership = await getUserBusinessMembership(user.id, input.businessId)
    if (!membership) {
      throw new ForbiddenError()
    }
    userId = user.id
  }

  const supabase = await createServerSupabaseClient()
  const admin = createAdminSupabaseClient()

  return runAgentTurn(
    {
      supabase,
      admin,
      userId,
      deps: createAgentDeps(),
    },
    input,
  )
}

export interface AgentStreamChunk {
  text: string
  done: boolean
  requestId?: string
  conversationId?: string
  userMessageId?: string
  assistantMessageId?: string
  model?: string
  queryType?: string
  sources?: string[]
  error?: string
  errorCode?: string
  isDraft?: boolean
}

/**
 * Streaming variant — same prep as runAgentTurn but yields chunks.
 * Persists assistant message only after stream completes (or partial on abort).
 * Caller is responsible for piping to ReadableStream and handling AbortSignal.
 */
export async function* streamAgentTurn(
  context: AgentTurnContext,
  input: AgentTurnInput,
  _signal?: AbortSignal,
): AsyncGenerator<AgentStreamChunk> {
  const { supabase, admin, userId, deps } = context
  const requestId = generateRequestId()
  const timings: AiRequestTimings = { requestId, startedAt: Date.now() }

  const conversation = await supabase
    .from('ai_conversations')
    .select('id, business_id, status, customer_id')
    .eq('id', input.conversationId)
    .eq('business_id', input.businessId)
    .maybeSingle()

  markTiming(timings, 'conversationResolvedAt')

  if (!conversation.data) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'CONVERSATION_NOT_FOUND', { businessId: input.businessId, conversationId: input.conversationId })
    throw new NotFoundError('Conversation not found')
  }

  const settingsRes = await supabase.from('ai_agent_settings').select('*').eq('business_id', input.businessId).maybeSingle()
  const settings = normalizeAgentSettings(settingsRes.data)
  if (!settings.enabled) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_DISABLED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiDisabledError()
  }

  // Check reply mode
  if (settings.replyMode === 'off') {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_DISABLED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiDisabledError()
  }

  // Determine approval mode once for the entire function
  const isApprovalMode = settings.replyMode === 'approval'

  // Variables for approval mode handling (reassigned in each block)
  let responseText = ''
  let draftContent: string | undefined = undefined

  const rateLimit = deps.rateLimiter.check(context.rateLimitKey ?? `${userId}:${input.businessId}`)
  if (!rateLimit.allowed) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_RATE_LIMITED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiRateLimitedError(rateLimit.retryAfterSeconds)
  }

  if (deps.assertPlan) {
    const planGate = await deps.assertPlan(context.admin, input.businessId)
    if (!planGate.allowed) {
      const unavailable = planGate.reason === 'check_failed' || planGate.reason === 'no_plan'
      logAiRequestSummary(timings, 'deterministic', 'failed', unavailable ? 'AI_PLAN_UNAVAILABLE' : 'AI_PLAN_LIMIT', { businessId: input.businessId, conversationId: input.conversationId })
      if (unavailable) throw new AiPlanUnavailableError(planGate.message)
      throw new AiPlanLimitError(planGate.message)
    }
  }

  const userInsert = await supabase
    .from('ai_messages')
    .insert({ conversation_id: input.conversationId, business_id: input.businessId, role: 'user', content: input.message, metadata: {} })
    .select('id')
    .single()

  markTiming(timings, 'databaseWriteCompletedAt')

  if (userInsert.error || !userInsert.data) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_MESSAGE_WRITE_FAILED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AppError('Unable to record the message', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
  }
  const userMessageId = userInsert.data.id

  const conversationStatus = (conversation.data as { status: string } | null)?.status
  if (conversationStatus === 'escalated') {
    const markerInsert = await admin.from('ai_messages').insert({
      conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: '', metadata: { provider: 'handover', model: 'handover', latency_ms: 0, usage: null, query_type: 'handover', sources: [], retrieval_latency_ms: 0, deterministic: false, handover: true },
    }).select('id').single()
    logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'handover', model: 'handover', queryType: 'handover' })
    yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: markerInsert.data?.id ?? userMessageId, model: 'handover', queryType: 'handover', sources: [] }
    return
  }

  const history = await loadRecentMessages(supabase, input.conversationId, deps.historyLimit)
  const customerId = (conversation.data as { customer_id: string | null } | null)?.customer_id ?? null
  const actionContext: ActionContext = { supabase, businessId: input.businessId, conversationId: input.conversationId, customerId, userId }
  const pendingTurn = await handlePendingTurn(actionContext, input.message)
  if (pendingTurn) {
    responseText = isApprovalMode ? '' : pendingTurn.message
    draftContent = isApprovalMode ? pendingTurn.message : undefined
    const response = { text: responseText, model: 'action-engine' as const }
    const assistantInsert = await admin.from('ai_messages').insert({
      conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
      metadata: { provider: 'action-engine', model: response.model, latency_ms: 0, usage: null, query_type: `action.${pendingTurn.status}`, sources: [], retrieval_latency_ms: 0, deterministic: false, action: pendingTurn, is_draft: isApprovalMode, draft_content: draftContent },
    }).select('id').single()
    logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'action-engine', model: response.model, queryType: `action.${pendingTurn.status}` })
    yield { text: responseText, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: response.model, queryType: `action.${pendingTurn.status}`, sources: [] }
    yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: response.model, queryType: `action.${pendingTurn.status}`, sources: [] }
    return
  }

  const membership = userId ? await checkManagerRole(admin, userId, input.businessId) : null
  const isManager = membership?.role === 'owner' || membership?.role === 'admin'
  if (isManager) {
    const pendingProposal = await findPendingKnowledgeProposal(supabase, input.businessId, input.conversationId)
    if (pendingProposal && isConfirmation(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await confirmKnowledgeProposal(teachCtx, pendingProposal.id)
      let text: string
if (result.ok) text = `Done. I've saved that to your business information. ${result.message}`
        else {
          logger.error('Teach confirm failed (stream)', { businessId: input.businessId, conversationId: input.conversationId, error: result.error })
          text = `I understood the change, but I couldn't save it right now. Nothing was changed. (${result.error})`
        }
      responseText = isApprovalMode ? '' : text
      draftContent = isApprovalMode ? text : undefined
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: 'teach.confirm', sources: ['knowledge_proposals'], retrieval_latency_ms: 0, deterministic: false, is_draft: isApprovalMode, draft_content: draftContent },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: 'teach.confirm' })
      yield { text: responseText, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.confirm', sources: ['knowledge_proposals'] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.confirm', sources: ['knowledge_proposals'] }
      return
    }
    if (pendingProposal && isDecline(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await rejectKnowledgeProposal(teachCtx, pendingProposal.id)
      const text = result.ok ? `Okay, I won't save that. ${result.message}` : `Failed to reject proposal: ${result.error}`
      const draftContent = isApprovalMode ? text : undefined
      const responseText = isApprovalMode ? '' : text
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: 'teach.reject', sources: ['knowledge_proposals'], retrieval_latency_ms: 0, deterministic: false, is_draft: isApprovalMode, draft_content: draftContent },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: 'teach.reject' })
      yield { text: responseText, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.reject', sources: ['knowledge_proposals'] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.reject', sources: ['knowledge_proposals'] }
      return
    }
    if (pendingProposal && isProductClarification(input.message)) {
      const { data: products, error } = await supabase
        .from('products')
        .select('id, name, price, currency')
        .eq('business_id', input.businessId)
        .eq('status', 'active')
        .order('name', { ascending: true })
        .limit(100)
      if (error) {
        logger.error('Pending proposal product clarification lookup failed (stream)', { businessId: input.businessId, conversationId: input.conversationId, error: error.message })
      }
      const reference = error
        ? { kind: 'unresolved' as const }
        : resolveProductReference(input.message, getTeachingConversationContext(history, input.message), products ?? [])
      const clarification = reference.kind === 'resolved'
        ? await retargetPendingProductProposal(
            { supabase, businessId: input.businessId },
            pendingProposal.id,
            reference.product,
          )
        : {
            ok: false,
            message: reference.kind === 'ambiguous'
              ? `Which product do you mean: ${reference.products.map((product) => product.name).join(', ')}?`
              : 'Which product are you referring to?',
          }
      const text = clarification.message
      const draftContent = isApprovalMode ? text : undefined
      const responseText = isApprovalMode ? '' : text
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: clarification.ok ? 'teach.clarify' : 'teach.clarify_needed', sources: ['knowledge_proposals', 'products'], retrieval_latency_ms: 0, deterministic: false, is_draft: isApprovalMode, draft_content: draftContent },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: clarification.ok ? 'teach.clarify' : 'teach.clarify_needed' })
      yield { text: responseText, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: clarification.ok ? 'teach.clarify' : 'teach.clarify_needed', sources: ['knowledge_proposals', 'products'] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: clarification.ok ? 'teach.clarify' : 'teach.clarify_needed', sources: ['knowledge_proposals', 'products'] }
      return
    }
    if (isTeachingInstruction(input.message)) {
      const teachCtx: TeachContext = {
        supabase,
        admin,
        businessId: input.businessId,
        userId: userId!,
        conversationId: input.conversationId,
        conversationContext: getTeachingConversationContext(history, input.message),
      }
      const result = await createKnowledgeProposal(teachCtx, input.message)
      const text = result.ok ? result.message : result.error
      const draftContent = isApprovalMode ? text : undefined
      const responseText = isApprovalMode ? '' : text
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: result.ok ? 'teach.create' : 'teach.error', sources: result.ok ? ['knowledge_proposals'] : [], retrieval_latency_ms: 0, deterministic: false, is_draft: isApprovalMode, draft_content: draftContent },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: result.ok ? 'teach.create' : 'teach.error' })
      yield { text, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: result.ok ? 'teach.create' : 'teach.error', sources: result.ok ? ['knowledge_proposals'] : [] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: result.ok ? 'teach.create' : 'teach.error', sources: result.ok ? ['knowledge_proposals'] : [] }
      return
    }
  }

  // Normal flow — deterministic attempt first, then agent loop
  markTiming(timings, 'deterministicEngineStartedAt')
  const deterministicResult = await tryDeterministicResponse(supabase, input.businessId, input.conversationId, customerId, input.message)
  markTiming(timings, 'deterministicEngineCompletedAt')
  markTiming(timings, 'routeDecidedAt')

  if (deterministicResult?.response) {
    draftContent = isApprovalMode ? deterministicResult.response : undefined
    responseText = isApprovalMode ? '' : deterministicResult.response
    const assistantInsert = await admin.from('ai_messages').insert({
      conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
      metadata: { provider: 'deterministic', model: 'deterministic-engine', latency_ms: 0, usage: null, query_type: deterministicResult.intent ?? 'deterministic', sources: [deterministicResult.source], retrieval_latency_ms: 0, deterministic: true, is_draft: isApprovalMode, draft_content: draftContent },
    }).select('id').single()
    logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'deterministic', model: 'deterministic-engine', queryType: deterministicResult.intent ?? 'deterministic' })
    yield { text: responseText, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'deterministic-engine', queryType: deterministicResult.intent ?? 'deterministic', sources: [deterministicResult.source] }
    yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'deterministic-engine', queryType: deterministicResult.intent ?? 'deterministic', sources: [deterministicResult.source] }
    return
  }

  if (!deps.provider) throw new AiNotConfiguredError()

  // Use the agent loop for tool-calling capable AI
  const retrievalStartedAt = Date.now()
  const businessContext = await retrieveBusinessContext({ supabase, businessId: input.businessId, query: input.message, customerId, isManager })
  const retrievalLatencyMs = Date.now() - retrievalStartedAt
  const sources = formatSourceList(businessContext)
  let pendingNote: string | null = null
  const pendingProposal = await findActiveProposal(actionContext.supabase, { businessId: input.businessId, conversationId: input.conversationId }).catch(() => null)
  if (pendingProposal) pendingNote = `The following proposal is awaiting the customer's confirmation and must not be proposed again: ${pendingActionNote(pendingProposal)}.`
  const uiContextBlock = input.uiContext && isContextualQuestion(input.message) ? buildUiContextBlock(input.uiContext) : null
  const systemPrompt = buildSystemPrompt({ agentName: settings.agentName, tone: settings.tone, instructions: settings.instructions, context: businessContext, pendingActionNote: pendingNote, channelContext: input.channelContext, uiContextBlock, agentMode: true })

  const toolCtx: ToolContext = {
    supabase,
    admin,
    businessId: input.businessId,
    conversationId: input.conversationId,
    customerId,
    userId,
    isManager,
  }

  markTiming(timings, 'aiGatewayStartedAt')
  markTiming(timings, 'providerRequestStartedAt')

  const agentResult = await runAgentLoop({
    provider: deps.provider,
    modelConfig: deps.modelConfig,
    systemPrompt,
    history: buildHistoryMessages(history, deps.historyLimit),
    userMessage: input.message,
    toolContext: toolCtx,
    isManager,
    toolsEnabled: true,
  })

  markTiming(timings, 'providerCompletedAt')
  markTiming(timings, 'responseParsingStartedAt')

  if (agentResult.text.trim().length === 0) {
    throw new AiProviderError('invalid_request', 'The AI provider returned an empty response')
  }

  const normalized = normalizeProviderResult({ text: agentResult.text, model: agentResult.model, usage: agentResult.usage, latencyMs: agentResult.latencyMs, maxTokens: deps.modelConfig.maxTokens })
  markTiming(timings, 'responseParsingCompletedAt')
  const actionTurn = await parseAndPropose(actionContext, normalized.text)
  const finalText = actionTurn ? actionTurn.message : normalized.text
  const queryType = agentResult.toolCallsMade > 0
    ? `${businessContext.intent}.agent(${agentResult.toolNames.join(',')})`
    : businessContext.intent

  draftContent = isApprovalMode ? finalText : undefined
  responseText = isApprovalMode ? '' : finalText

  const assistantInsert = await admin.from('ai_messages').insert({
    conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: responseText,
    metadata: { provider: agentResult.provider, model: normalized.model, latency_ms: normalized.latencyMs, usage: normalized.usage ?? null, query_type: queryType, sources, retrieval_latency_ms: retrievalLatencyMs, deterministic: false, is_draft: isApprovalMode, draft_content: draftContent, ...(actionTurn ? { action: actionTurn } : {}) },
  }).select('id').single()

  if (assistantInsert.error || !assistantInsert.data) {
    logAiRequestSummary(timings, 'ai', 'failed', 'AI_MESSAGE_WRITE_FAILED', { businessId: input.businessId, conversationId: input.conversationId, provider: agentResult.provider, model: normalized.model, queryType })
    throw new AppError('Unable to record the AI response', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
  }

  markTiming(timings, 'databaseWriteCompletedAt')
  logAiRequestSummary(timings, 'ai', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: agentResult.provider, model: normalized.model, queryType })

  // Record AI usage for cost tracking
  if (deps.recordUsage) {
    try {
      await deps.recordUsage(context.admin, {
        businessId: input.businessId,
        conversationId: input.conversationId,
        provider: agentResult.provider,
        model: normalized.model,
        promptTokens: normalized.usage?.promptTokens ?? null,
        completionTokens: normalized.usage?.completionTokens ?? null,
        totalTokens: normalized.usage?.totalTokens ?? null,
        latencyMs: normalized.latencyMs,
        status: 'success',
      })
    } catch {
      // recordAiRequest already logs internally; never fail the turn
    }
  }

  // Yield the complete response as a single chunk (agent loop runs synchronously)
  responseText = isApprovalMode ? '' : finalText
  yield { text: responseText, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data.id, model: normalized.model, queryType, sources }
  yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data.id, model: normalized.model, queryType, sources }
}
