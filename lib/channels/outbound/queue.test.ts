import { describe, expect, it } from 'vitest'

import {
  claimChannelOutboundBatch,
  claimChannelOutboundById,
  enqueueChannelOutbound,
  enqueueOperatorChannelOutbound,
  markChannelOutboundFailed,
  markChannelOutboundSent,
  type ChannelOutboundEnqueueInput,
  type ChannelOutboundOperatorEnqueueInput,
} from '@/lib/channels/outbound/queue'
import {
  createFakeSupabase,
  type FakeDatabase,
  type FakeRow,
} from '@/tests/helpers/fake-supabase-actions'

const NOW = new Date('2026-08-01T12:00:00.000Z')

function outboundRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'o-1',
    business_id: 'b-1',
    channel: 'telegram',
    channel_connection_id: 'conn-1',
    channel_identity_id: 'id-1',
    conversation_id: 'conv-1',
    channel_message_id: 'cm-1',
    ai_message_id: 'am-1',
    external_recipient_id: '101',
    message_type: 'text',
    text: 'Hello from Qotan',
    status: 'queued',
    attempt_count: 0,
    claimed_at: null,
    sent_at: null,
    failed_at: null,
    last_error: null,
    created_at: '2026-08-01T10:00:00.000Z',
    ...overrides,
  }
}

function dbWithOutbound(rows: FakeRow[], identities: FakeRow[] = []): FakeDatabase {
  const db = {
    channel_outbound_messages: [],
    channel_identities: [],
    integration_audit_logs: [],
  } as unknown as FakeDatabase
  db.channel_outbound_messages = rows
  db.channel_identities = identities
  return db
}

function admin(db: FakeDatabase) {
  return createFakeSupabase(db)
}

function enqueueInput(overrides: Partial<ChannelOutboundEnqueueInput> = {}): ChannelOutboundEnqueueInput {
  return {
    businessId: 'b-1',
    channelConnectionId: 'conn-1',
    channel: 'telegram',
    channelIdentityId: 'id-1',
    conversationId: 'conv-1',
    channelMessageId: 'cm-1',
    aiMessageId: 'am-1',
    messageType: 'text',
    text: 'Hello from Qotan',
    ...overrides,
  }
}

describe('enqueueChannelOutbound', () => {
  it('queues a row with the recipient derived server-side from the identity', async () => {
    const db = dbWithOutbound([], [{ id: 'id-1', business_id: 'b-1', external_user_id: '101' }])
    const result = await enqueueChannelOutbound(admin(db), enqueueInput())

    expect(result.status).toBe('queued')
    const row = db.channel_outbound_messages[0]
    expect(row.external_recipient_id).toBe('101')
    expect(row.status).toBe('queued')
    expect(row.ai_message_id).toBe('am-1')
    expect(row.channel_message_id).toBe('cm-1')
    expect(row.attempt_count).toBe(0)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_queued')).toBe(true)
  })

  it('skips (no row) when the recipient identity is missing', async () => {
    const db = dbWithOutbound([], [])
    const result = await enqueueChannelOutbound(admin(db), enqueueInput())
    expect(result).toEqual({ status: 'skipped', outboundMessageId: null })
    expect(db.channel_outbound_messages).toHaveLength(0)
  })

  it('skips (no row) when the identity has no external user id', async () => {
    const db = dbWithOutbound([], [{ id: 'id-1', business_id: 'b-1', external_user_id: '' }])
    const result = await enqueueChannelOutbound(admin(db), enqueueInput())
    expect(result).toEqual({ status: 'skipped', outboundMessageId: null })
    expect(db.channel_outbound_messages).toHaveLength(0)
  })

  it('reports a duplicate instead of double-inserting when the unique key collides', async () => {
    const db = dbWithOutbound([outboundRow({ id: 'o-existing' })], [
      { id: 'id-1', business_id: 'b-1', external_user_id: '101' },
    ])
    let shouldFail = true
    const supabase = createFakeSupabase(
      db,
      undefined,
      undefined,
      () => {
        if (!shouldFail) return null
        shouldFail = false
        return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      },
    )

    const result = await enqueueChannelOutbound(supabase, enqueueInput())

    expect(result.status).toBe('duplicate')
    expect(db.channel_outbound_messages).toHaveLength(1)
    expect(db.integration_audit_logs.some((entry) => entry.action === 'channel.outbound_duplicate')).toBe(true)
  })
})

describe('enqueueOperatorChannelOutbound', () => {
  function operatorInput(overrides: Partial<ChannelOutboundOperatorEnqueueInput> = {}): ChannelOutboundOperatorEnqueueInput {
    return {
      businessId: 'b-1',
      channelConnectionId: 'conn-1',
      channel: 'telegram',
      channelIdentityId: 'id-1',
      conversationId: 'conv-1',
      clientMessageId: '00000000-0000-4000-8000-000000000001',
      messageType: 'text',
      text: 'We got your message',
      ...overrides,
    }
  }

  it('queues an operator row with the recipient derived server-side, no transcript links', async () => {
    const db = dbWithOutbound([], [{ id: 'id-1', business_id: 'b-1', external_user_id: '101' }])
    const result = await enqueueOperatorChannelOutbound(admin(db), operatorInput())

    expect(result.status).toBe('queued')
    const row = db.channel_outbound_messages[0]
    expect(row.source).toBe('operator')
    expect(row.external_recipient_id).toBe('101')
    expect(row.client_message_id).toBe(operatorInput().clientMessageId)
    expect(row.ai_message_id).toBeNull()
    expect(row.channel_message_id).toBeNull()
    expect(row.conversation_id).toBe('conv-1')
    expect(
      db.integration_audit_logs.some(
        (entry) => entry.action === 'channel.outbound_queued' && entry.metadata?.source === 'operator',
      ),
    ).toBe(true)
  })

  it('reports a duplicate keyed on business+conversation+clientMessageId instead of double-inserting', async () => {
    const db = dbWithOutbound(
      [
        outboundRow({
          id: 'o-existing',
          source: 'operator',
          ai_message_id: null,
          channel_message_id: null,
          client_message_id: operatorInput().clientMessageId,
        }),
      ],
      [{ id: 'id-1', business_id: 'b-1', external_user_id: '101' }],
    )
    let shouldFail = true
    const supabase = createFakeSupabase(
      db,
      undefined,
      undefined,
      () => {
        if (!shouldFail) return null
        shouldFail = false
        return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      },
    )

    const result = await enqueueOperatorChannelOutbound(supabase, operatorInput())

    expect(result.status).toBe('duplicate')
    expect(result.outboundMessageId).toBe('o-existing')
    expect(db.channel_outbound_messages).toHaveLength(1)
    expect(
      db.integration_audit_logs.some(
        (entry) => entry.action === 'channel.outbound_duplicate' && entry.metadata?.source === 'operator',
      ),
    ).toBe(true)
  })

  it('skips when the recipient identity is missing or has no external id', async () => {
    const missing = dbWithOutbound([], [])
    expect(await enqueueOperatorChannelOutbound(admin(missing), operatorInput())).toEqual({
      status: 'skipped',
      outboundMessageId: null,
    })
    expect(missing.channel_outbound_messages).toHaveLength(0)

    const noExternalId = dbWithOutbound([], [{ id: 'id-1', business_id: 'b-1', external_user_id: '' }])
    expect(await enqueueOperatorChannelOutbound(admin(noExternalId), operatorInput())).toEqual({
      status: 'skipped',
      outboundMessageId: null,
    })
    expect(noExternalId.channel_outbound_messages).toHaveLength(0)
  })
})

describe('claimChannelOutboundBatch', () => {
  it('claims fresh queued rows oldest-first and stamps the lease atomically', async () => {
    const db = dbWithOutbound([
      outboundRow({ id: 'o-old', created_at: '2026-08-01T09:00:00.000Z' }),
      outboundRow({ id: 'o-new', created_at: '2026-08-01T11:00:00.000Z' }),
    ])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW, limit: 1 })
    expect(claimed.map((row) => row.id)).toEqual(['o-old'])
    const row = db.channel_outbound_messages.find((r) => r.id === 'o-old')!
    expect(row.status).toBe('processing')
    expect(row.attempt_count).toBe(1)
    expect(row.claimed_at).toBe(NOW.toISOString())
  })

  it('never claims a row twice, even from two overlapping sweepers', async () => {
    const db = dbWithOutbound([
      outboundRow({ id: 'o-1' }),
      outboundRow({ id: 'o-2', created_at: '2026-08-01T10:05:00.000Z' }),
    ])
    const [first, second] = await Promise.all([
      claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW, limit: 5 }),
      claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW, limit: 5 }),
    ])
    const ids = [...first, ...second].map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(2)
  })

  it('does not claim sent rows', async () => {
    const db = dbWithOutbound([outboundRow({ id: 'o-sent', status: 'sent', attempt_count: 1, sent_at: NOW.toISOString() })])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })

  it('does not reclaim a processing lease still within its TTL', async () => {
    const db = dbWithOutbound([
      outboundRow({ id: 'o-busy', status: 'processing', attempt_count: 1, claimed_at: '2026-08-01T11:55:00.000Z' }),
    ])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })

  it('reclaims a stale processing lease past its TTL', async () => {
    const db = dbWithOutbound([
      outboundRow({ id: 'o-stale', status: 'processing', attempt_count: 1, claimed_at: '2026-08-01T11:00:00.000Z' }),
    ])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed.map((row) => row.id)).toEqual(['o-stale'])
    expect(db.channel_outbound_messages[0].attempt_count).toBe(2)
  })

  it('reclaims a retryable failed row only after the retry delay', async () => {
    const base = {
      id: 'o-fail',
      status: 'failed' as const,
      attempt_count: 1,
      last_error: { code: 'OUTBOUND_UNAVAILABLE', message: 'down', retryable: true, attempt: 1 },
    }
    const within = dbWithOutbound([outboundRow({ ...base, claimed_at: '2026-08-01T11:59:40.000Z' })])
    expect(await claimChannelOutboundBatch(admin(within), 'b-1', { now: NOW })).toHaveLength(0)

    const ready = dbWithOutbound([outboundRow({ ...base, claimed_at: '2026-08-01T11:00:00.000Z' })])
    const claimed = await claimChannelOutboundBatch(admin(ready), 'b-1', { now: NOW })
    expect(claimed.map((row) => row.id)).toEqual(['o-fail'])
    expect(ready.channel_outbound_messages[0].attempt_count).toBe(2)
    expect(ready.channel_outbound_messages[0].status).toBe('processing')
  })

  it('never reclaims a non-retryable failed row', async () => {
    const db = dbWithOutbound([
      outboundRow({
        id: 'o-perm',
        status: 'failed',
        attempt_count: 1,
        claimed_at: '2026-08-01T11:00:00.000Z',
        last_error: { code: 'OUTBOUND_AUTH', message: 'bad token', retryable: false, attempt: 1 },
      }),
    ])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })

  it('never reclaims a failed row at max attempts', async () => {
    const db = dbWithOutbound([
      outboundRow({
        id: 'o-max',
        status: 'failed',
        attempt_count: 3,
        claimed_at: '2026-08-01T11:00:00.000Z',
        last_error: { code: 'OUTBOUND_UNAVAILABLE', message: 'down', retryable: true, attempt: 3 },
      }),
    ])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW, maxAttempts: 3 })
    expect(claimed).toHaveLength(0)
  })

  it('is scoped to the business', async () => {
    const db = dbWithOutbound([outboundRow({ id: 'o-b2', business_id: 'b-2' })])
    const claimed = await claimChannelOutboundBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
    expect(db.channel_outbound_messages[0].status).toBe('queued')
  })
})

describe('claimChannelOutboundById', () => {
  it('returns null for an unknown outbound id', async () => {
    const db = dbWithOutbound([outboundRow()])
    const row = await claimChannelOutboundById(admin(db), 'b-1', 'nope', { now: NOW })
    expect(row).toBeNull()
  })

  it('exactly one winner across two concurrent single claims', async () => {
    const db = dbWithOutbound([outboundRow({ id: 'o-race' })])
    const [first, second] = await Promise.all([
      claimChannelOutboundById(admin(db), 'b-1', 'o-race', { now: NOW }),
      claimChannelOutboundById(admin(db), 'b-1', 'o-race', { now: NOW }),
    ])
    expect(first?.id).toBe('o-race')
    expect(second).toBeNull()
    expect(db.channel_outbound_messages[0].attempt_count).toBe(1)
  })
})

describe('markChannelOutboundSent / markChannelOutboundFailed', () => {
  it('marks sent with the provider message id and guards on processing state', async () => {
    const db = dbWithOutbound([
      outboundRow({ id: 'o-1', status: 'processing', attempt_count: 1, claimed_at: NOW.toISOString() }),
    ])
    await markChannelOutboundSent(admin(db), 'b-1', 'o-1', { externalMessageId: 'tg:42', now: NOW })
    expect(db.channel_outbound_messages[0].status).toBe('sent')
    expect(db.channel_outbound_messages[0].external_message_id).toBe('tg:42')
    expect(db.channel_outbound_messages[0].sent_at).toBe(NOW.toISOString())
    expect(db.channel_outbound_messages[0].last_error).toBeNull()
  })

  it('does not mark a row that is no longer processing', async () => {
    const db = dbWithOutbound([outboundRow({ id: 'o-1', status: 'sent', sent_at: 'old' })])
    await markChannelOutboundSent(admin(db), 'b-1', 'o-1', { externalMessageId: 'tg:2' })
    expect(db.channel_outbound_messages[0].sent_at).toBe('old')
  })

  it('records a structured safe failure', async () => {
    const db = dbWithOutbound([
      outboundRow({ id: 'o-1', status: 'processing', attempt_count: 2, claimed_at: NOW.toISOString() }),
    ])
    await markChannelOutboundFailed(admin(db), 'b-1', 'o-1', {
      code: 'OUTBOUND_UNAVAILABLE',
      message: 'unavailable',
      retryable: true,
      attempt: 2,
      now: NOW,
    })
    expect(db.channel_outbound_messages[0].status).toBe('failed')
    expect(db.channel_outbound_messages[0].last_error).toEqual({
      code: 'OUTBOUND_UNAVAILABLE',
      message: 'unavailable',
      retryable: true,
      attempt: 2,
    })
  })
})
