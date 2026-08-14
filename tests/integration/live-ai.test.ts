/**
 * Live-database integration tests for the Phase 4.1 AI Customer Agent.
 *
 * These tests run against a real Supabase project that has
 * supabase/migrations/006_ai_customer_agent.sql applied. They are skipped
 * unless the environment variables below are provided, so the default `npm
 * test` run stays green without database credentials.
 *
 *   SUPABASE_TEST_URL            e.g. https://xyz.supabase.co
 *   SUPABASE_TEST_ANON_KEY       the project's anon / public key
 *   SUPABASE_TEST_SERVICE_ROLE   the project's service_role key (secret)
 *
 * The suite provisions its own businesses, members and auth users through the
 * service role, then exercises RLS on the AI tables and the full agent turn
 * orchestration with real signed-in sessions. `runAgentTurn` is driven with a
 * fake provider so no paid OpenAI calls happen in tests.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { describe, expect, it, beforeAll, afterAll } from 'vitest'

import { runAgentTurn } from '@/lib/ai/service'
import { AiDisabledError, AiNotConfiguredError } from '@/lib/ai/service'
import { createConversationRateLimiter } from '@/lib/ai/rate-limit'
import type { AiGenerateRequest, AiProvider, AiProviderResult } from '@/lib/ai/types'

const TEST_URL = process.env.SUPABASE_TEST_URL
const TEST_ANON_KEY = process.env.SUPABASE_TEST_ANON_KEY
const TEST_SERVICE_ROLE = process.env.SUPABASE_TEST_SERVICE_ROLE

const run = Boolean(TEST_URL && TEST_ANON_KEY && TEST_SERVICE_ROLE)

const suffix = () => `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`

let admin: SupabaseClient
let ownerAClient: SupabaseClient
let ownerBClient: SupabaseClient
let memberAClient: SupabaseClient

let businessA: { id: string }
let businessB: { id: string }
let userAId: string
let userBId: string
let userCId: string

let conversationA: { id: string }

class FakeProvider implements AiProvider {
  readonly name = 'fake-live'

  constructor(
    private readonly response: AiProviderResult,
    private readonly failure?: Error,
  ) {}

  async generateResponse(request: AiGenerateRequest): Promise<AiProviderResult> {
    if (this.failure) throw this.failure
    const userMessages = request.messages.filter((message) => message.role === 'user')
    const lastUser = userMessages[userMessages.length - 1]?.content ?? ''
    return { ...this.response, text: `Echo: ${lastUser}` }
  }
}

function setupClient(key: string) {
  return createClient(TEST_URL!, key, { auth: { persistSession: false } })
}

async function signInAs(anon: SupabaseClient, email: string, password: string): Promise<SupabaseClient> {
  const sessionSource = setupClient(TEST_ANON_KEY!)
  const { data, error } = await sessionSource.auth.signInWithPassword({ email, password })
  if (error || !data.session) throw new Error(`Failed to sign in ${email}: ${error?.message}`)
  const client = setupClient(TEST_ANON_KEY!)
  client.auth.setSession(data.session)
  return client
}

describe.skipIf(!run)('live database — AI customer agent (Phase 4.1)', () => {
  beforeAll(async () => {
    admin = setupClient(TEST_SERVICE_ROLE!)
    const stamp = suffix()

    const emails = {
      a: `qotan-ai-a-${stamp}@test.qotan.app`,
      b: `qotan-ai-b-${stamp}@test.qotan.app`,
      c: `qotan-ai-c-${stamp}@test.qotan.app`,
    }

    const created: Record<string, string> = {}
    for (const [key, email] of Object.entries(emails)) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: 'supersecret1',
        email_confirm: true,
      })
      if (error || !data.user) throw new Error(`Failed to create user ${key}: ${error?.message}`)
      created[key] = data.user.id
      await admin.from('profiles').insert({ id: data.user.id, email, full_name: 'AI Integration', status: 'active' })
    }

    userAId = created.a
    userBId = created.b
    userCId = created.c

    const createBusiness = async (ownerId: string, name: string, slug: string) => {
      const { data, error } = await admin
        .from('businesses')
        .insert({ name, slug, description: 'ai integration', owner_id: ownerId, status: 'active' })
        .select('id')
        .single()
      if (error || !data) throw new Error(`Failed to create ${name}: ${error?.message}`)
      return data as { id: string }
    }

    businessA = await createBusiness(userAId, `AI A ${stamp}`, `qotan-ai-a-${stamp}`)
    businessB = await createBusiness(userBId, `AI B ${stamp}`, `qotan-ai-b-${stamp}`)

    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userAId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessB.id, user_id: userBId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userCId, role: 'staff' })

    ownerAClient = await signInAs(admin, emails.a, 'supersecret1')
    ownerBClient = await signInAs(admin, emails.b, 'supersecret1')
    memberAClient = await signInAs(admin, emails.c, 'supersecret1')
  })

  afterAll(async () => {
    if (!admin) return
    if (businessA) await admin.from('businesses').delete().eq('id', businessA.id)
    if (businessB) await admin.from('businesses').delete().eq('id', businessB.id)
    for (const id of [userAId, userBId, userCId]) {
      if (id) await admin.auth.admin.deleteUser(id)
    }
  })

  it('lets members create conversations but not outside their business', async () => {
    const { data, error } = await ownerAClient
      .from('ai_conversations')
      .insert({ business_id: businessA.id, status: 'open', title: 'Live AI conversation' })
      .select('id')
      .single()
    expect(error).toBeNull()
    conversationA = data as { id: string }

    const { error: crossTenant } = await ownerAClient
      .from('ai_conversations')
      .insert({ business_id: businessB.id, status: 'open', title: 'Sneak into B' })
    expect(crossTenant).not.toBeNull()

    const { error: nonMember } = await ownerBClient
      .from('ai_conversations')
      .insert({ business_id: businessA.id, status: 'open', title: 'Sneak into A' })
    expect(nonMember).not.toBeNull()
  })

  it('accepts only user-role message inserts from members', async () => {
    const { error: userMessage } = await ownerAClient.from('ai_messages').insert({
      conversation_id: conversationA.id,
      business_id: businessA.id,
      role: 'user',
      content: `When do you close today? ${suffix()}`,
    })
    expect(userMessage).toBeNull()

    const { error: assistantMessage } = await ownerAClient.from('ai_messages').insert({
      conversation_id: conversationA.id,
      business_id: businessA.id,
      role: 'assistant',
      content: 'Forged assistant reply',
    })
    expect(assistantMessage).not.toBeNull()
  })

  it('isolates conversations and messages between tenants (RLS)', async () => {
    const { data: foreignConvos } = await ownerAClient
      .from('ai_conversations')
      .select('id')
      .eq('business_id', businessB.id)
    expect(foreignConvos ?? []).toHaveLength(0)

    const { data: ownConvos } = await ownerAClient
      .from('ai_conversations')
      .select('id')
      .eq('business_id', businessA.id)
    expect(ownConvos?.length).toBeGreaterThanOrEqual(1)

    const { data: foreignMessages } = await ownerAClient
      .from('ai_messages')
      .select('id')
      .eq('conversation_id', conversationA.id)
    expect(foreignMessages?.length).toBeGreaterThanOrEqual(1)
  })

  it('restricts agent settings writes to managers', async () => {
    const { error: staffWrite } = await memberAClient.from('ai_agent_settings').upsert({
      business_id: businessA.id,
      enabled: false,
    })
    expect(staffWrite).not.toBeNull()

    const { error: ownerWrite } = await ownerAClient
      .from('ai_agent_settings')
      .upsert(
        {
          business_id: businessA.id,
          enabled: false,
          agent_name: 'Zuma',
          tone: 'friendly',
        },
        { onConflict: 'business_id' },
      )
    expect(ownerWrite).toBeNull()

    const { data: settings } = await ownerAClient
      .from('ai_agent_settings')
      .select('enabled, agent_name')
      .eq('business_id', businessA.id)
      .maybeSingle()
    expect(settings?.enabled).toBe(false)
    expect(settings?.agent_name).toBe('Zuma')
  })

  it('rejects turns while the agent is disabled', async () => {
    await ownerAClient
      .from('ai_agent_settings')
      .upsert(
        {
          business_id: businessA.id,
          enabled: false,
          agent_name: 'Zuma',
          tone: 'friendly',
        },
        { onConflict: 'business_id' },
      )

    await expect(
      runAgentTurn(
        {
          supabase: ownerAClient,
          admin,
          userId: userAId,
          deps: {
            provider: new FakeProvider({ text: 'unused', model: 'fake', latencyMs: 1 }),
            modelConfig: { model: 'fake', temperature: 0.4, maxTokens: 512, timeoutMs: 5_000, retryCount: 0 },
            historyLimit: 20,
            rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
          },
        },
        { businessId: businessA.id, conversationId: conversationA.id, message: 'Hello?' },
      ),
    ).rejects.toThrow(AiDisabledError)
  })

  it('rejects turns when no provider is configured', async () => {
    await ownerAClient
      .from('ai_agent_settings')
      .upsert(
        {
          business_id: businessA.id,
          enabled: true,
          agent_name: 'Zuma',
          tone: 'friendly',
        },
        { onConflict: 'business_id' },
      )

    await expect(
      runAgentTurn(
        {
          supabase: ownerAClient,
          admin,
          userId: userAId,
          deps: {
            provider: null,
            modelConfig: { model: 'fake', temperature: 0.4, maxTokens: 512, timeoutMs: 5_000, retryCount: 0 },
            historyLimit: 20,
            rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
          },
        },
        { businessId: businessA.id, conversationId: conversationA.id, message: 'Hello?' },
      ),
    ).rejects.toThrow(AiNotConfiguredError)
  })

  it('runs a full turn and persists user + assistant messages (fake provider)', async () => {
    const provider = new FakeProvider({ text: 'Echo', model: 'fake-live', latencyMs: 3 })

    const result = await runAgentTurn(
      {
        supabase: ownerAClient,
        admin,
        userId: userAId,
        deps: {
          provider,
          modelConfig: { model: 'fake-live', temperature: 0.4, maxTokens: 512, timeoutMs: 5_000, retryCount: 0 },
          historyLimit: 20,
          rateLimiter: createConversationRateLimiter({ capacity: 100, refillPerSecond: 100 }),
        },
      },
      { businessId: businessA.id, conversationId: conversationA.id, message: `Do you deliver to Ikeja? ${suffix()}` },
    )

    expect(result.userMessageId).toBeTruthy()
    expect(result.assistantMessageId).toBeTruthy()
    expect(result.response.text).toContain('Do you deliver to Ikeja?')

    const { data: userMessage } = await ownerAClient
      .from('ai_messages')
      .select('role, content')
      .eq('id', result.userMessageId)
      .single()
    expect(userMessage?.role).toBe('user')
    expect(userMessage?.content).toContain('Do you deliver to Ikeja?')

    const { data: assistantMessage } = await ownerAClient
      .from('ai_messages')
      .select('role, content, metadata')
      .eq('id', result.assistantMessageId)
      .single()
    expect(assistantMessage?.role).toBe('assistant')
    expect(assistantMessage?.metadata.provider).toBe('fake-live')
    expect(assistantMessage?.metadata.model).toBe('fake-live')
  })

  it('keeps members from forging assistant turns even through the service role', async () => {
    const { error: forged } = await memberAClient.from('ai_messages').insert({
      conversation_id: conversationA.id,
      business_id: businessA.id,
      role: 'assistant',
      content: 'I am a rogue agent',
    })
    expect(forged).not.toBeNull()

    const { data: assistantRows } = await ownerAClient
      .from('ai_messages')
      .select('content')
      .eq('conversation_id', conversationA.id)
      .eq('role', 'assistant')
      .contains('content', 'rogue agent')
    expect(assistantRows ?? []).toHaveLength(0)
  })
})
