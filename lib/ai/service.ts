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
 *   8. assemble modular system prompt, call provider (with retry)
 *   9. normalize the response, persist the assistant turn through the service
 *      role (members can never forge assistant turns)
 *
 * Phase 4.2 takes NO business actions: the model only generates language, and
 * every fact it may use comes from the retrieval orchestrator (tenant-scoped,
 * live data preferred over static knowledge).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { createAdminSupabaseClient, createServerSupabaseClient, getCurrentUser } from '@/lib/auth/supabase-server'
import { getUserBusinessMembership } from '@/lib/auth/tenant'
import { normalizeAgentSettings } from '@/lib/ai/context'
import { getAiModelConfig, getHistoryMessageLimit, type AiEnv, type AiModelConfig } from '@/lib/ai/config'
import { buildHistoryMessages, loadRecentMessages } from '@/lib/ai/history'
import { normalizeProviderResult, type NormalizedAgentResponse } from '@/lib/ai/normalize'
import { buildSystemPrompt } from '@/lib/ai/prompts'
import { createGateway, callProviderWithRetry } from '@/lib/ai/gateway'
import { defaultConversationRateLimiter, type ConversationRateLimiter } from '@/lib/ai/rate-limit'
import { AiProviderError, type AiGenerateRequest, type AiProvider } from '@/lib/ai/types'
import { runDeterministicEngine } from '@/lib/deterministic/responder'
import type { DeterministicResponse } from '@/lib/deterministic/types'
import { formatSourceList } from '@/lib/retrieval/format'
import { retrieveBusinessContext } from '@/lib/retrieval/orchestrator'
import { handlePendingTurn, parseAndPropose, pendingActionNote } from '@/lib/actions/service'
import { findActiveProposal } from '@/lib/actions/store'
import type { ActionContext, ActionTurnResult } from '@/lib/actions/types'
import { createKnowledgeProposal, confirmKnowledgeProposal, rejectKnowledgeProposal } from '@/lib/teach'
import { isConfirmation, isDecline } from '@/lib/actions/confirmation'
import type { TeachContext } from '@/lib/teach'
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

export interface AgentTurnInput {
  businessId: string
  conversationId: string
  message: string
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
}

export interface AgentServiceDeps {
  provider: AiProvider | null
  modelConfig: AiModelConfig
  historyLimit: number
  rateLimiter: ConversationRateLimiter
}

export function createAgentDeps(env: AiEnv = process.env): AgentServiceDeps {
  return {
    provider: createGateway({ env }),
    modelConfig: getAiModelConfig(env),
    historyLimit: getHistoryMessageLimit(env),
    rateLimiter: defaultConversationRateLimiter,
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

/**
 * Detect if a message is a vendor teaching instruction.
 * Uses pattern matching to identify common teaching patterns.
 * Must distinguish owner teaching ("We now sell...") from customer query ("Do you sell...").
 * We use declarative first-person and price/stock signals.
 */
function isTeachingInstruction(message: string): boolean {
  const normalized = message.toLowerCase().trim()
  // Ignore questions that start with interrogative — owners teaching are declarative
  if (/^\s*(do you|does it|is there|are there|can you|what|how|when|where|who|why)\b/i.test(normalized)) return false

  // Starts with a price + product pattern: "cake 2000", "chocolate cake 3500"
  if (/^\s*[a-z][a-z\s]+\d+\s*$/i.test(normalized) && /\d{3,}/.test(normalized)) return true

  // Explicit correction signals always teaching
  if (/\b(actually|correction|revised|not \d|change to|changed to)\b/i.test(normalized) && /\b(₦|price|rice|deliver|hours|address|policy|cake|water|product|food|drink)\b/i.test(normalized)) return true

  const teachingPatterns = [
    // We-sell / we-offer / we-stock / we no longer sell
    /\bwe\b.*\b(now|also|currently|have|has|started|no longer|don'?t|don't|stopped|begun|selling|sell|sells|offer|offering|stock|carries|have)\b/i,
    // Sell/offer with a price pattern nearby
    /\b(sell|selling|sells|offer|offering|now sell|now selling|now offer)\b.*\b(\d+[kK]?|₦|naira|NGN|for|at)\b/i,
    // Add / create product: general pattern
    /\b(add|create|new|insert|introduce|started selling|now sell|now selling|now offer)\b.*\b(product|item|menu|food|drink|snack|dessert|bakery|cake|rice|water|spaghetti|bottled|bags?|inventory)\b/i,
    // Remove / stop selling
    /\b(remove|delete|deactivate|stop|no longer|don'?t sell|we are out of|out of stock).*?\b(product|item|food|drink|snack)?\b/i,
    // Price updates: "X is now Y", "change X to Y"
    /\b(price|cost|fee|₦|naira|now costs?|is now|now is)\b/i,
    /\b(change|update|set|modify|adjust|changed)\b.*\b(price|fee|cost|product|item|hours?|time|method|payment|delivery|policy|inventory|stock)\b/i,
    // Inventory quantities: general
    /\b(have|has|add|stock|quantity|bags?|bottles?|in stock|low stock|out of|restock)\b.*\b(\d+\s*(bags?|bottles?|kg|units?)?|stock|inventory)\b/i,
    /\b(out of|out-of-stock|currently have|we are out|add \d+|stock threshold|restock)\b/i,
    // Business hours
    /\b(open|close|closing|closed|hours|until|till|from .*to|pm|am)\b.*\b(now|is|changed|until|at \d|open until|close at)\b/i,
    // Location
    /\b(address|located|location|branch|avenue|street|road|area|city|country)\b.*\b(is|new|now|changed|updated|at \d)/i,
    // Delivery zones / fees
    /\b(deliver|delivery|delivers|delivering)\b.*\b(to|in|fee|available|now|areas?|zones?|free)\b/i,
    // Payment
    /\b(accept|accepts|accepting|payment|transfer|pos|cash|card|bank)\b.*\b(now|also|method|methods|includes|via)?\b/i,
    // Policies
    /\b(return|refund|cancellation|policy|policies)\b.*\b(now|is|are|days|hours|no longer|not accept)\b/i,
    // FAQs / knowledge
    /\b(faq|customers should know|orders placed|should know that|know that)\b/i,
    // Generic our/the ... is now patterns
    /\b(our|the)\b.*\b(price|fee|hours|time|method|payment|delivery|policy|faq|address|phone|email|location)\b.*\b(is|are|was|will be|should be|now)\b/i,
  ]
  // Also catch declarative price line without we/our: "10kg rice is now ₦18,000"
  if (/\b(₦|naira|NGN)\s*[\d,]+/.test(normalized) && /\b(rice|bags?|bottles?|product|price|fee|delivery|cake|water|food|drink)\b/.test(normalized)) return true
  // Catch "product for PRICE" patterns like "cake for 2000"
  if (/\b(for|at)\s+\d+[kK]?\b/.test(normalized) && !/^\s*(do you|does|is there|can you|what|how|when|where)\b/i.test(normalized)) {
    // Has a price after "for" or "at" — likely teaching if starts with a product-like word
    if (/^\s*(we|our|add|sell|have|now|put|new|the|a)\b/i.test(normalized)) return true
  }
  if (/^\s*(we|our|our new|we now|add|change|update|we have|we are|we accept|we deliver|correction|actually|put|new|now)\b/i.test(normalized)) {
    // Starts declaratively — check if any substantive noun present
    if (/\b(rice|bags?|product|price|stock|inventory|hours|open|close|address|deliver|delivery|payment|policy|faq|transfer|pos|cash|spaghetti|water|bottled|food|drink|cake|snack|dessert|menu|item|cost|fee|phone|email|website|location)\b/i.test(normalized)) return true
  }
  return teachingPatterns.some(pattern => pattern.test(normalized))
}

/**
 * Check if there's a pending knowledge proposal awaiting confirmation.
 */
async function findPendingKnowledgeProposal(
  supabase: SupabaseClient,
  businessId: string,
  conversationId: string,
): Promise<{ id: string; status: string } | null> {
  const { data } = await supabase
    .from('knowledge_proposals')
    .select('id, status')
    .eq('business_id', businessId)
    .eq('conversation_id', conversationId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return data as { id: string; status: string } | null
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
  queryType: string
  sources: string[]
  retrievalLatencyMs: number
  actionTurn: ActionTurnResult | null
  request: AiGenerateRequest | null
}

/**
 * Phase 12 normal flow: deterministic engine → AI provider fallback.
 * Extracted so teach branches can fall through to it without duplicating code.
 */
async function runNormalFlow(
  supabase: SupabaseClient,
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
): Promise<NormalFlowResult> {
  const deterministicResult = await tryDeterministicResponse(supabase, businessId, conversationId, customerId, message)

  if (deterministicResult?.response) {
    return {
      response: { text: deterministicResult.response, model: 'deterministic-engine', usage: null, latencyMs: 0 },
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
  const businessContext = await retrieveBusinessContext({ supabase, businessId, query: message, customerId })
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
  })

  const request: AiGenerateRequest = {
    model: deps.modelConfig.model,
    messages: [{ role: 'system', content: systemPrompt }, ...buildHistoryMessages(history, deps.historyLimit)],
    temperature: deps.modelConfig.temperature,
    maxTokens: deps.modelConfig.maxTokens,
    timeoutMs: deps.modelConfig.timeoutMs,
  }

  if (timings) {
    markTiming(timings, 'aiGatewayStartedAt')
    logAiRequestStage(timings, 'ai_gateway_started')
    markTiming(timings, 'providerRequestStartedAt')
    logAiRequestStage(timings, 'provider_request_started')
  }

  const providerResult = await callProviderWithRetry(deps.provider, request, deps.modelConfig.retryCount + 1, timings?.requestId)

  if (timings) {
    markTiming(timings, 'providerCompletedAt')
    logAiRequestStage(timings, 'provider_completed')
    markTiming(timings, 'responseParsingStartedAt')
    logAiRequestStage(timings, 'response_parsing_started')
  }

  let response = normalizeProviderResult({
    text: providerResult.text,
    model: providerResult.model,
    usage: providerResult.usage,
    latencyMs: providerResult.latencyMs,
    maxTokens: deps.modelConfig.maxTokens,
  })

  if (timings) {
    markTiming(timings, 'responseParsingCompletedAt')
    logAiRequestStage(timings, 'response_parsing_completed')
  }

  const actionTurn = await parseAndPropose(actionContext, response.text)
  if (actionTurn) {
    response = { ...response, text: actionTurn.message }
  }

  return {
    response,
    queryType: businessContext.intent,
    sources,
    retrievalLatencyMs,
    actionTurn,
    request,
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

  const rateLimit = deps.rateLimiter.check(context.rateLimitKey ?? `${userId}:${input.businessId}`)
  if (!rateLimit.allowed) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_RATE_LIMITED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiRateLimitedError(rateLimit.retryAfterSeconds)
  }

  const userInsert = await supabase
    .from('ai_messages')
    .insert({ conversation_id: input.conversationId, business_id: input.businessId, role: 'user', content: input.message, metadata: {} })
    .select('id')
    .single()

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

  const history = await loadRecentMessages(supabase, input.conversationId, deps.historyLimit)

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
    } else if (isTeachingInstruction(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await createKnowledgeProposal(teachCtx, input.message)
      response = { text: result.ok ? result.message : result.error, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = result.ok ? 'teach.create' : 'teach.error'
      sources = result.ok ? ['knowledge_proposals'] : []
    } else {
      markTiming(timings, 'deterministicEngineStartedAt')
      logAiRequestStage(timings, 'deterministic_engine_started')
      
      const normal = await runNormalFlow(supabase, input.businessId, input.conversationId, customerId, input.message, deps, settings, history, actionContext, input.channelContext, input.uiContext ?? null, timings)
      
      markTiming(timings, 'deterministicEngineCompletedAt')
      logAiRequestStage(timings, 'deterministic_engine_completed')
      
      markTiming(timings, 'routeDecidedAt')
      logAiRequestStage(timings, 'route_decided')
      
      response = normal.response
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
    
    const normal = await runNormalFlow(supabase, input.businessId, input.conversationId, customerId, input.message, deps, settings, history, actionContext, input.channelContext, input.uiContext ?? null, timings)
    
    markTiming(timings, 'deterministicEngineCompletedAt')
    logAiRequestStage(timings, 'deterministic_engine_completed')
    
    markTiming(timings, 'routeDecidedAt')
    logAiRequestStage(timings, 'route_decided')
    
    response = normal.response
    queryType = normal.queryType
    sources = normal.sources
    retrievalLatencyMs = normal.retrievalLatencyMs
    actionTurn = normal.actionTurn
    _request = normal.request
    route = response.model === 'deterministic-engine' ? 'deterministic' : 'ai'
  }

  markTiming(timings, 'databaseWriteStartedAt')
  logAiRequestStage(timings, 'database_write_started')

  const assistantInsert = await admin
    .from('ai_messages')
    .insert({
      conversation_id: input.conversationId,
      business_id: input.businessId,
      role: 'assistant',
      content: response.text,
      metadata: {
        provider: actionTurn ? 'action-engine' : response.model === 'teach-engine' ? 'teach-engine' : response.model === 'deterministic-engine' ? 'deterministic' : deps.provider!.name,
        model: response.model,
        latency_ms: response.latencyMs,
        usage: response.usage ?? null,
        query_type: queryType,
        sources,
        retrieval_latency_ms: retrievalLatencyMs,
        deterministic: response.model === 'deterministic-engine',
        ...(actionTurn ? { action: actionTurn } : {}),
      },
    })
    .select('id')
    .single()

  markTiming(timings, 'databaseWriteCompletedAt')
  logAiRequestStage(timings, 'database_write_completed')

  if (assistantInsert.error || !assistantInsert.data) {
    logger.error('AI assistant message insert failed', { businessId: input.businessId, conversationId: input.conversationId, error: assistantInsert.error?.message })
    logAiRequestSummary(timings, route, 'failed', 'AI_MESSAGE_WRITE_FAILED', { businessId: input.businessId, conversationId: input.conversationId, provider: deps.provider?.name ?? null, model: response.model, queryType })
    throw new AppError('Unable to record the AI response', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
  }

  logAiRequestSummary(timings, route, 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: actionTurn ? 'action-engine' : response.model === 'teach-engine' ? 'teach-engine' : response.model === 'deterministic-engine' ? 'deterministic' : deps.provider?.name ?? null, model: response.model, queryType })

  return {
    conversationId: input.conversationId,
    userMessageId: userInsert.data.id,
    assistantMessageId: assistantInsert.data.id,
    response,
    sources,
    queryType,
    action: actionTurn,
  }
}

/**
 * HTTP-facing entry point: authenticates the caller, verifies business
 * membership, then delegates to the testable `runAgentTurn`.
 */
export async function generateAgentResponse(input: AgentTurnInput): Promise<AgentTurnResult> {
  const user = await getCurrentUser()
  if (!user) {
    throw new UnauthorizedError()
  }

  const membership = await getUserBusinessMembership(user.id, input.businessId)
  if (!membership) {
    throw new ForbiddenError()
  }

  const supabase = await createServerSupabaseClient()
  const admin = createAdminSupabaseClient()

  return runAgentTurn(
    {
      supabase,
      admin,
      userId: user.id,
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
}

/**
 * Streaming variant — same prep as runAgentTurn but yields chunks.
 * Persists assistant message only after stream completes (or partial on abort).
 * Caller is responsible for piping to ReadableStream and handling AbortSignal.
 */
export async function* streamAgentTurn(
  context: AgentTurnContext,
  input: AgentTurnInput,
  signal?: AbortSignal,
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

  const rateLimit = deps.rateLimiter.check(context.rateLimitKey ?? `${userId}:${input.businessId}`)
  if (!rateLimit.allowed) {
    logAiRequestSummary(timings, 'deterministic', 'failed', 'AI_RATE_LIMITED', { businessId: input.businessId, conversationId: input.conversationId })
    throw new AiRateLimitedError(rateLimit.retryAfterSeconds)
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
    const response = { text: pendingTurn.message, model: 'action-engine' as const }
    const assistantInsert = await admin.from('ai_messages').insert({
      conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: response.text,
      metadata: { provider: 'action-engine', model: response.model, latency_ms: 0, usage: null, query_type: `action.${pendingTurn.status}`, sources: [], retrieval_latency_ms: 0, deterministic: false, action: pendingTurn },
    }).select('id').single()
    logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'action-engine', model: response.model, queryType: `action.${pendingTurn.status}` })
    yield { text: response.text, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: response.model, queryType: `action.${pendingTurn.status}`, sources: [] }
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
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: text,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: 'teach.confirm', sources: ['knowledge_proposals'], retrieval_latency_ms: 0, deterministic: false },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: 'teach.confirm' })
      yield { text, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.confirm', sources: ['knowledge_proposals'] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.confirm', sources: ['knowledge_proposals'] }
      return
    }
    if (pendingProposal && isDecline(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await rejectKnowledgeProposal(teachCtx, pendingProposal.id)
      const text = result.ok ? `Okay, I won't save that. ${result.message}` : `Failed to reject proposal: ${result.error}`
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: text,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: 'teach.reject', sources: ['knowledge_proposals'], retrieval_latency_ms: 0, deterministic: false },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: 'teach.reject' })
      yield { text, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.reject', sources: ['knowledge_proposals'] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: 'teach.reject', sources: ['knowledge_proposals'] }
      return
    }
    if (isTeachingInstruction(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await createKnowledgeProposal(teachCtx, input.message)
      const text = result.ok ? result.message : result.error
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: text,
        metadata: { provider: 'teach-engine', model: 'teach-engine', latency_ms: 0, usage: null, query_type: result.ok ? 'teach.create' : 'teach.error', sources: result.ok ? ['knowledge_proposals'] : [], retrieval_latency_ms: 0, deterministic: false },
      }).select('id').single()
      logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'teach-engine', model: 'teach-engine', queryType: result.ok ? 'teach.create' : 'teach.error' })
      yield { text, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: result.ok ? 'teach.create' : 'teach.error', sources: result.ok ? ['knowledge_proposals'] : [] }
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'teach-engine', queryType: result.ok ? 'teach.create' : 'teach.error', sources: result.ok ? ['knowledge_proposals'] : [] }
      return
    }
  }

  // Normal flow — deterministic attempt first
  markTiming(timings, 'deterministicEngineStartedAt')
  const deterministicResult = await tryDeterministicResponse(supabase, input.businessId, input.conversationId, customerId, input.message)
  markTiming(timings, 'deterministicEngineCompletedAt')
  markTiming(timings, 'routeDecidedAt')

  if (deterministicResult?.response) {
    const text = deterministicResult.response
    const assistantInsert = await admin.from('ai_messages').insert({
      conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: text,
      metadata: { provider: 'deterministic', model: 'deterministic-engine', latency_ms: 0, usage: null, query_type: deterministicResult.intent ?? 'deterministic', sources: [deterministicResult.source], retrieval_latency_ms: 0, deterministic: true },
    }).select('id').single()
    logAiRequestSummary(timings, 'deterministic', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: 'deterministic', model: 'deterministic-engine', queryType: deterministicResult.intent ?? 'deterministic' })
    // Deterministic: single chunk then done
    yield { text, done: false, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'deterministic-engine', queryType: deterministicResult.intent ?? 'deterministic', sources: [deterministicResult.source] }
    yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: 'deterministic-engine', queryType: deterministicResult.intent ?? 'deterministic', sources: [deterministicResult.source] }
    return
  }

  if (!deps.provider) throw new AiNotConfiguredError()

  const retrievalStartedAt = Date.now()
  const businessContext = await retrieveBusinessContext({ supabase, businessId: input.businessId, query: input.message, customerId })
  const retrievalLatencyMs = Date.now() - retrievalStartedAt
  const sources = formatSourceList(businessContext)
  let pendingNote: string | null = null
  const pendingProposal = await findActiveProposal(actionContext.supabase, { businessId: input.businessId, conversationId: input.conversationId }).catch(() => null)
  if (pendingProposal) pendingNote = `The following proposal is awaiting the customer's confirmation and must not be proposed again: ${pendingActionNote(pendingProposal)}.`
  const uiContextBlock = input.uiContext && isContextualQuestion(input.message) ? buildUiContextBlock(input.uiContext) : null
  const systemPrompt = buildSystemPrompt({ agentName: settings.agentName, tone: settings.tone, instructions: settings.instructions, context: businessContext, pendingActionNote: pendingNote, channelContext: input.channelContext, uiContextBlock })
  const request: AiGenerateRequest = {
    model: deps.modelConfig.model,
    messages: [{ role: 'system', content: systemPrompt }, ...buildHistoryMessages(history, deps.historyLimit)],
    temperature: deps.modelConfig.temperature,
    maxTokens: deps.modelConfig.maxTokens,
    timeoutMs: deps.modelConfig.timeoutMs,
  }

  markTiming(timings, 'aiGatewayStartedAt')
  markTiming(timings, 'providerRequestStartedAt')

  const provider = deps.provider
  let accumulated = ''
  let firstTokenAt: number | null = null
  let providerModel = request.model
  const startedAt = Date.now()

  try {
    if (!provider.generateStream) {
      const result = await callProviderWithRetry(provider, request, deps.modelConfig.retryCount + 1, requestId)
      markTiming(timings, 'providerCompletedAt')
      const normalized = normalizeProviderResult({ text: result.text, model: result.model, usage: result.usage, latencyMs: result.latencyMs, maxTokens: deps.modelConfig.maxTokens })
      const actionTurn = await parseAndPropose(actionContext, normalized.text)
      const finalText = actionTurn ? actionTurn.message : normalized.text
      // Yield as single chunk for fallback
      yield { text: finalText, done: false, requestId, conversationId: input.conversationId, userMessageId, model: normalized.model, queryType: businessContext.intent, sources }
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: finalText,
        metadata: { provider: provider.name, model: normalized.model, latency_ms: normalized.latencyMs, usage: normalized.usage ?? null, query_type: businessContext.intent, sources, retrieval_latency_ms: retrievalLatencyMs, deterministic: false, ...(actionTurn ? { action: actionTurn } : {}) },
      }).select('id').single()
      markTiming(timings, 'databaseWriteCompletedAt')
      logAiRequestSummary(timings, 'ai', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: provider.name, model: normalized.model, queryType: businessContext.intent })
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: normalized.model, queryType: businessContext.intent, sources }
      return
    }

    const stream = provider.generateStream(request, signal)
    for await (const chunk of stream) {
      if (signal?.aborted) break
      if (chunk.text) {
        if (firstTokenAt === null) {
          firstTokenAt = Date.now()
          timings.providerFirstResponseAt = firstTokenAt
          markTiming(timings, 'providerFirstTokenAt')
          logger.debug('AI_REQUEST_FIRST_TOKEN', { requestId, elapsedMs: firstTokenAt - timings.startedAt })
        }
        accumulated += chunk.text
        yield { text: chunk.text, done: false, requestId, conversationId: input.conversationId, userMessageId, model: providerModel, queryType: businessContext.intent, sources }
      }
      if (chunk.done) break
    }

    markTiming(timings, 'providerCompletedAt')
    markTiming(timings, 'responseParsingStartedAt')

    // Normalize accumulated (may be partial on abort)
    if (accumulated.trim().length === 0 && !signal?.aborted) {
      throw new AiProviderError('invalid_request', 'The AI provider returned an empty response')
    }

    // If aborted and partial, persist partial where safe
    if (signal?.aborted && accumulated.trim().length > 0) {
      const assistantInsert = await admin.from('ai_messages').insert({
        conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: accumulated,
        metadata: { provider: provider.name, model: providerModel, latency_ms: Date.now() - startedAt, usage: null, query_type: businessContext.intent, sources, retrieval_latency_ms: retrievalLatencyMs, deterministic: false, aborted: true },
      }).select('id').single()
      logAiRequestSummary(timings, 'ai', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: provider.name, model: providerModel, queryType: businessContext.intent })
      yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: providerModel, queryType: businessContext.intent, sources }
      return
    }

    if (signal?.aborted) {
      logAiRequestSummary(timings, 'ai', 'failed', 'AI_ABORTED', { businessId: input.businessId, conversationId: input.conversationId, provider: provider.name, model: providerModel, queryType: businessContext.intent })
      yield { text: '', done: true, requestId, error: 'Request aborted', errorCode: 'AI_ABORTED' }
      return
    }

    const normalized = normalizeProviderResult({ text: accumulated, model: providerModel, usage: null, latencyMs: Date.now() - startedAt, maxTokens: deps.modelConfig.maxTokens })
    markTiming(timings, 'responseParsingCompletedAt')
    const actionTurn = await parseAndPropose(actionContext, normalized.text)
    const finalText = actionTurn ? actionTurn.message : normalized.text
    // If action rewrote, we already streamed chunks; for consistency we treat streamed as final (action is rare on stream). Persist finalText (which may equal accumulated if no action).
    const persistedText = finalText

    const assistantInsert = await admin.from('ai_messages').insert({
      conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: persistedText,
      metadata: { provider: provider.name, model: normalized.model, latency_ms: normalized.latencyMs, usage: normalized.usage ?? null, query_type: businessContext.intent, sources, retrieval_latency_ms: retrievalLatencyMs, deterministic: false, ...(actionTurn ? { action: actionTurn } : {}) },
    }).select('id').single()

    if (assistantInsert.error || !assistantInsert.data) {
      logAiRequestSummary(timings, 'ai', 'failed', 'AI_MESSAGE_WRITE_FAILED', { businessId: input.businessId, conversationId: input.conversationId, provider: provider.name, model: normalized.model, queryType: businessContext.intent })
      throw new AppError('Unable to record the AI response', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
    }

    markTiming(timings, 'databaseWriteCompletedAt')
    logAiRequestSummary(timings, 'ai', 'success', undefined, { businessId: input.businessId, conversationId: input.conversationId, provider: provider.name, model: normalized.model, queryType: businessContext.intent })
    yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data.id, model: normalized.model, queryType: businessContext.intent, sources }
  } catch (err) {
    // Stream error handling
    const isAbort = signal?.aborted || (err instanceof Error && err.name === 'AbortError')
    if (isAbort && accumulated.trim().length > 0) {
      // Already handled partial above
      return
    }
    if (accumulated.trim().length > 0) {
      // Persist partial on error after streaming started
      try {
        const assistantInsert = await admin.from('ai_messages').insert({
          conversation_id: input.conversationId, business_id: input.businessId, role: 'assistant', content: accumulated + '\n\n[Response interrupted — please try again.]',
          metadata: { provider: deps.provider?.name ?? 'openrouter', model: providerModel, latency_ms: Date.now() - startedAt, usage: null, query_type: businessContext.intent ?? 'unknown', sources: sources ?? [], retrieval_latency_ms: retrievalLatencyMs ?? 0, deterministic: false, partial: true, error: err instanceof Error ? err.message : 'Unknown' },
        }).select('id').single()
        logAiRequestSummary(timings, 'ai', 'failed', 'AI_STREAM_ERROR', { businessId: input.businessId, conversationId: input.conversationId, provider: deps.provider?.name ?? null, model: providerModel, queryType: businessContext.intent })
        yield { text: '\n\n[Response interrupted]', done: false, requestId, error: err instanceof Error ? err.message : 'Stream error', errorCode: 'AI_STREAM_ERROR' }
        yield { text: '', done: true, requestId, conversationId: input.conversationId, userMessageId, assistantMessageId: assistantInsert.data?.id, model: providerModel, queryType: businessContext.intent, sources }
        return
      } catch {
        // fall through to throw
      }
    }
    logAiRequestSummary(timings, 'ai', 'failed', err instanceof AiProviderError ? err.code : 'AI_STREAM_ERROR', { businessId: input.businessId, conversationId: input.conversationId, provider: deps.provider?.name ?? null, model: providerModel, queryType: businessContext.intent })
    throw err
  }
}
