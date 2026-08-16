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
import { createAiProvider } from '@/lib/ai/provider-factory'
import { defaultConversationRateLimiter, type ConversationRateLimiter } from '@/lib/ai/rate-limit'
import { AiProviderError, type AiGenerateRequest, type AiProvider, type AiProviderResult } from '@/lib/ai/types'
import { formatSourceList } from '@/lib/retrieval/format'
import { retrieveBusinessContext } from '@/lib/retrieval/orchestrator'
import { handlePendingTurn, parseAndPropose, pendingActionNote } from '@/lib/actions/service'
import { findActiveProposal } from '@/lib/actions/store'
import type { ActionContext, ActionTurnResult } from '@/lib/actions/types'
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
    provider: createAiProvider(),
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

  if (!deps.provider) {
    throw new AiNotConfiguredError()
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

  if (pendingTurn) {
    response = {
      text: pendingTurn.message,
      model: 'action-engine',
      usage: null,
      latencyMs: 0,
    }
    queryType = `action.${pendingTurn.status}`
    actionTurn = pendingTurn
  } else {
    const retrievalStartedAt = Date.now()
    const businessContext = await retrieveBusinessContext({
      supabase,
      businessId: input.businessId,
      query: input.message,
      customerId,
    })
    retrievalLatencyMs = Date.now() - retrievalStartedAt
    sources = formatSourceList(businessContext)

    let pendingNote: string | null = null
    const pendingProposal = await findActiveProposal(actionContext.supabase, {
      businessId: input.businessId,
      conversationId: input.conversationId,
    }).catch(() => null)
    if (pendingProposal) {
      pendingNote = `The following proposal is awaiting the customer's confirmation and must not be proposed again: ${pendingActionNote(pendingProposal)}.`
    }

    const systemPrompt = buildSystemPrompt({
      agentName: settings.agentName,
      tone: settings.tone,
      instructions: settings.instructions,
      context: businessContext,
      pendingActionNote: pendingNote,
      channelContext: input.channelContext,
    })

    request = {
      model: deps.modelConfig.model,
      messages: [{ role: 'system', content: systemPrompt }, ...buildHistoryMessages(history, deps.historyLimit)],
      temperature: deps.modelConfig.temperature,
      maxTokens: deps.modelConfig.maxTokens,
      timeoutMs: deps.modelConfig.timeoutMs,
    }

    const providerResult = await callProviderWithRetry(deps.provider, request, deps.modelConfig.retryCount + 1)
    response = normalizeProviderResult({
      text: providerResult.text,
      model: providerResult.model,
      usage: providerResult.usage,
      latencyMs: providerResult.latencyMs,
      maxTokens: deps.modelConfig.maxTokens,
    })

    actionTurn = await parseAndPropose(actionContext, response.text)
    if (actionTurn) {
      response = { ...response, text: actionTurn.message }
    }
    queryType = businessContext.intent
  }

  const assistantInsert = await admin
    .from('ai_messages')
    .insert({
      conversation_id: input.conversationId,
      business_id: input.businessId,
      role: 'assistant',
      content: response.text,
      metadata: {
        provider: actionTurn ? 'action-engine' : deps.provider.name,
        model: response.model,
        latency_ms: response.latencyMs,
        usage: response.usage ?? null,
        query_type: queryType,
        sources,
        retrieval_latency_ms: retrievalLatencyMs,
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
    provider: actionTurn ? 'action-engine' : deps.provider.name,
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
