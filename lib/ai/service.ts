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
import { createGateway } from '@/lib/ai/gateway'
import { defaultConversationRateLimiter, type ConversationRateLimiter } from '@/lib/ai/rate-limit'
import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult } from '@/lib/ai/types'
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
import { AppError, ForbiddenError, NotFoundError, UnauthorizedError } from '@/lib/errors'
import { logger } from '@/lib/logger'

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Detect if a message is a vendor teaching instruction.
 * Uses pattern matching to identify common teaching patterns.
 */
function isTeachingInstruction(message: string): boolean {
  const normalized = message.toLowerCase().trim()

  // Teaching patterns: "we now...", "change...", "update...", "add...", "remove..."
  const teachingPatterns = [
    /\b(we (now |also )?(open|close|accept|deliver|charge|offer|have|don'?t|no longer))/i,
    /\b(change|update|set|modify|adjust)\b.*\b(price|fee|hours|time|method|payment|delivery|policy|faq|answer|question)/i,
    /\b(add|create|new|insert)\b.*\b(product|item|faq|policy|rule|method|payment|delivery)/i,
    /\b(remove|delete|deactivate|stop)\b.*\b(product|item|faq|policy|rule|method|payment|delivery)/i,
    /\b(our|the)\b.*\b(price|fee|hours|time|method|payment|delivery|policy|faq|address|phone|email|location)\b.*\b(is|are|was|will be|should be|now)/i,
    /\b(accept|accepts|accepting)\b.*\b(cash|card|transfer|pos|payment)/i,
    /\b(deliver|delivery)\b.*\b(fee|cost|charge|free|threshold)/i,
    /\b(return|refund|cancellation)\b.*\b(policy|period|days|hours)/i,
    /\b(open|close|opening|closing)\b.*\b(hours|time|at|from|to)/i,
    /\b(phone|email|address|website|location|branch)\b.*\b(is|are|was|will be|now|changed|updated|new)/i,
  ]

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

async function callProviderWithRetry(provider: AiProvider, request: AiGenerateRequest, maxAttempts: number): Promise<AiProviderResult> {
  let attempt = 0
  for (;;) {
    try {
      return await provider.generateResponse(request)
    } catch (error) {
      const retryable = error instanceof AiProviderError && error.retryable
      attempt += 1
      if (!retryable || attempt >= maxAttempts) throw error
      await sleep(250 * Math.pow(2, attempt - 1))
    }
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

  const systemPrompt = buildSystemPrompt({
    agentName: settings.agentName,
    tone: settings.tone,
    instructions: settings.instructions,
    context: businessContext,
    pendingActionNote: pendingNote,
    channelContext,
  })

  const request: AiGenerateRequest = {
    model: deps.modelConfig.model,
    messages: [{ role: 'system', content: systemPrompt }, ...buildHistoryMessages(history, deps.historyLimit)],
    temperature: deps.modelConfig.temperature,
    maxTokens: deps.modelConfig.maxTokens,
    timeoutMs: deps.modelConfig.timeoutMs,
  }

  const providerResult = await callProviderWithRetry(deps.provider, request, deps.modelConfig.retryCount + 1)
  let response = normalizeProviderResult({
    text: providerResult.text,
    model: providerResult.model,
    usage: providerResult.usage,
    latencyMs: providerResult.latencyMs,
    maxTokens: deps.modelConfig.maxTokens,
  })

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
  const startedAt = Date.now()

  const conversation = await supabase
    .from('ai_conversations')
    .select('id, business_id, status, customer_id')
    .eq('id', input.conversationId)
    .eq('business_id', input.businessId)
    .maybeSingle()

  if (!conversation.data) {
    throw new NotFoundError('Conversation not found')
  }

  const settingsRes = await supabase.from('ai_agent_settings').select('*').eq('business_id', input.businessId).maybeSingle()
  const settings = normalizeAgentSettings(settingsRes.data)

  if (!settings.enabled) {
    throw new AiDisabledError()
  }

  const rateLimit = deps.rateLimiter.check(context.rateLimitKey ?? `${userId}:${input.businessId}`)
  if (!rateLimit.allowed) {
    throw new AiRateLimitedError(rateLimit.retryAfterSeconds)
  }

  const userInsert = await supabase
    .from('ai_messages')
    .insert({ conversation_id: input.conversationId, business_id: input.businessId, role: 'user', content: input.message, metadata: {} })
    .select('id')
    .single()

  if (userInsert.error || !userInsert.data) {
    logger.error('AI user message insert failed', { businessId: input.businessId, conversationId: input.conversationId, error: userInsert.error?.message })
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
  let request: AiGenerateRequest | null = null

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
      response = { text: result.ok ? result.message : `Failed to confirm proposal: ${result.error}`, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = 'teach.confirm'
      sources = ['knowledge_proposals']
    } else if (pendingProposal && isDecline(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await rejectKnowledgeProposal(teachCtx, pendingProposal.id)
      response = { text: result.ok ? result.message : `Failed to reject proposal: ${result.error}`, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = 'teach.reject'
      sources = ['knowledge_proposals']
    } else if (isTeachingInstruction(input.message)) {
      const teachCtx: TeachContext = { supabase, admin, businessId: input.businessId, userId: userId!, conversationId: input.conversationId }
      const result = await createKnowledgeProposal(teachCtx, input.message)
      response = { text: result.ok ? result.message : `I couldn't understand that teaching instruction: ${result.error}`, model: 'teach-engine', usage: null, latencyMs: 0 }
      queryType = result.ok ? 'teach.create' : 'teach.error'
      sources = result.ok ? ['knowledge_proposals'] : []
    } else {
      const normal = await runNormalFlow(supabase, input.businessId, input.conversationId, customerId, input.message, deps, settings, history, actionContext, input.channelContext)
      response = normal.response
      queryType = normal.queryType
      sources = normal.sources
      retrievalLatencyMs = normal.retrievalLatencyMs
      actionTurn = normal.actionTurn
      request = normal.request
    }
  } else {
    const normal = await runNormalFlow(supabase, input.businessId, input.conversationId, customerId, input.message, deps, settings, history, actionContext, input.channelContext)
    response = normal.response
    queryType = normal.queryType
    sources = normal.sources
    retrievalLatencyMs = normal.retrievalLatencyMs
    actionTurn = normal.actionTurn
    request = normal.request
  }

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

  if (assistantInsert.error || !assistantInsert.data) {
    logger.error('AI assistant message insert failed', { businessId: input.businessId, conversationId: input.conversationId, error: assistantInsert.error?.message })
    throw new AppError('Unable to record the AI response', { statusCode: 500, code: 'AI_MESSAGE_WRITE_FAILED' })
  }

  logger.info('AI agent turn completed', {
    businessId: input.businessId,
    conversationId: input.conversationId,
    userId,
    provider: actionTurn ? 'action-engine' : response.model === 'teach-engine' ? 'teach-engine' : response.model === 'deterministic-engine' ? 'deterministic' : deps.provider!.name,
    model: response.model,
    latencyMs: Date.now() - startedAt,
    promptMessages: request?.messages.length ?? 0,
    queryType,
    sources,
    retrievalLatencyMs,
    action: actionTurn?.name ?? null,
  })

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
