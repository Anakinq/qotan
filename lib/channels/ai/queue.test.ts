import { describe, expect, it } from 'vitest'

import {
  claimChannelAiBatch,
  claimChannelMessageForAi,
  markChannelAiCompleted,
  markChannelAiFailed,
} from '@/lib/channels/ai/queue'
import {
  createFakeSupabase,
  type FakeDatabase,
  type FakeRow,
} from '@/tests/helpers/fake-supabase-actions'

const NOW = new Date('2026-08-01T12:00:00.000Z')

function messageRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'm-1',
    business_id: 'b-1',
    channel: 'whatsapp',
    channel_connection_id: 'conn-1',
    conversation_id: 'conv-1',
    external_message_id: 'ext-1',
    direction: 'inbound',
    message_type: 'text',
    text: 'hello',
    status: 'processed',
    ai_status: null,
    ai_attempt_count: 0,
    ai_claimed_at: null,
    ai_error: null,
    created_at: '2026-08-01T10:00:00.000Z',
    ...overrides,
  }
}

function dbWithMessages(rows: FakeRow[]): FakeDatabase {
  const db = { channel_messages: [], ai_messages: [] } as unknown as FakeDatabase
  db.channel_messages = rows
  return db
}

function admin(db: FakeDatabase) {
  return createFakeSupabase(db)
}

describe('claimChannelAiBatch', () => {
  it('claims fresh rows oldest-first and stamps the lease atomically', async () => {
    const db = dbWithMessages([
      messageRow({ id: 'm-old', created_at: '2026-08-01T09:00:00.000Z' }),
      messageRow({ id: 'm-new', created_at: '2026-08-01T11:00:00.000Z' }),
    ])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW, limit: 1 })
    expect(claimed.map((row) => row.id)).toEqual(['m-old'])
    const row = db.channel_messages.find((r) => r.id === 'm-old')!
    expect(row.ai_status).toBe('processing')
    expect(row.ai_attempt_count).toBe(1)
    expect(row.ai_claimed_at).toBe(NOW.toISOString())
  })

  it('never claims a row twice, even from two overlapping sweepers', async () => {
    const db = dbWithMessages([
      messageRow({ id: 'm-1' }),
      messageRow({ id: 'm-2', created_at: '2026-08-01T10:05:00.000Z' }),
    ])
    const [first, second] = await Promise.all([
      claimChannelAiBatch(admin(db), 'b-1', { now: NOW, limit: 5 }),
      claimChannelAiBatch(admin(db), 'b-1', { now: NOW, limit: 5 }),
    ])
    const ids = [...first, ...second].map((row) => row.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(2)
  })

  it('does not claim completed rows', async () => {
    const db = dbWithMessages([messageRow({ id: 'm-done', ai_status: 'completed', ai_attempt_count: 1 })])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })

  it('does not reclaim a processing lease still within its TTL', async () => {
    const db = dbWithMessages([
      messageRow({ id: 'm-busy', ai_status: 'processing', ai_attempt_count: 1, ai_claimed_at: '2026-08-01T11:55:00.000Z' }),
    ])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })

  it('reclaims a stale processing lease past its TTL', async () => {
    const db = dbWithMessages([
      messageRow({ id: 'm-stale', ai_status: 'processing', ai_attempt_count: 1, ai_claimed_at: '2026-08-01T11:00:00.000Z' }),
    ])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed.map((row) => row.id)).toEqual(['m-stale'])
    expect(db.channel_messages[0].ai_attempt_count).toBe(2)
  })

  it('reclaims a retryable failed row only after the retry delay', async () => {
    const base = {
      id: 'm-fail',
      ai_status: 'failed' as const,
      ai_attempt_count: 1,
      ai_error: { code: 'AI_TIMEOUT', message: 'timeout', retryable: true, attempt: 1 },
    }
    const within = dbWithMessages([messageRow({ ...base, ai_claimed_at: '2026-08-01T11:59:40.000Z' })])
    expect(await claimChannelAiBatch(admin(within), 'b-1', { now: NOW })).toHaveLength(0)

    const ready = dbWithMessages([messageRow({ ...base, ai_claimed_at: '2026-08-01T11:00:00.000Z' })])
    const claimed = await claimChannelAiBatch(admin(ready), 'b-1', { now: NOW })
    expect(claimed.map((row) => row.id)).toEqual(['m-fail'])
    expect(ready.channel_messages[0].ai_attempt_count).toBe(2)
    expect(ready.channel_messages[0].ai_status).toBe('processing')
  })

  it('never reclaims a non-retryable failed row', async () => {
    const db = dbWithMessages([
      messageRow({
        id: 'm-perm',
        ai_status: 'failed',
        ai_attempt_count: 1,
        ai_claimed_at: '2026-08-01T11:00:00.000Z',
        ai_error: { code: 'AI_NOT_CONFIGURED', message: 'no key', retryable: false, attempt: 1 },
      }),
    ])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })

  it('never reclaims a failed row at max attempts', async () => {
    const db = dbWithMessages([
      messageRow({
        id: 'm-max',
        ai_status: 'failed',
        ai_attempt_count: 3,
        ai_claimed_at: '2026-08-01T11:00:00.000Z',
        ai_error: { code: 'AI_UNAVAILABLE', message: 'down', retryable: true, attempt: 3 },
      }),
    ])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW, maxAttempts: 3 })
    expect(claimed).toHaveLength(0)
  })

  it('is scoped to the business', async () => {
    const db = dbWithMessages([messageRow({ id: 'm-b2', business_id: 'b-2' })])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
    expect(db.channel_messages[0].ai_status).toBeNull()
  })

  it('skips non-text and outbound rows', async () => {
    const db = dbWithMessages([
      messageRow({ id: 'm-sticker', message_type: 'sticker', status: 'unsupported' }),
      messageRow({ id: 'm-out', direction: 'outbound' }),
    ])
    const claimed = await claimChannelAiBatch(admin(db), 'b-1', { now: NOW })
    expect(claimed).toHaveLength(0)
  })
})

describe('claimChannelMessageForAi', () => {
  it('returns null for an unknown message id', async () => {
    const db = dbWithMessages([messageRow()])
    const row = await claimChannelMessageForAi(admin(db), 'b-1', 'nope', { now: NOW })
    expect(row).toBeNull()
  })

  it('exactly one winner across two concurrent single claims', async () => {
    const db = dbWithMessages([messageRow({ id: 'm-race' })])
    const [first, second] = await Promise.all([
      claimChannelMessageForAi(admin(db), 'b-1', 'm-race', { now: NOW }),
      claimChannelMessageForAi(admin(db), 'b-1', 'm-race', { now: NOW }),
    ])
    expect(first?.id).toBe('m-race')
    expect(second).toBeNull()
    expect(db.channel_messages[0].ai_attempt_count).toBe(1)
  })
})

describe('markChannelAiCompleted / markChannelAiFailed', () => {
  it('links the transcript ids and guards on processing state', async () => {
    const db = dbWithMessages([messageRow({ id: 'm-1', ai_status: 'processing', ai_attempt_count: 1, ai_claimed_at: NOW.toISOString() })])
    await markChannelAiCompleted(admin(db), 'b-1', 'm-1', { userMessageId: 'u-1', assistantMessageId: 'a-1' })
    expect(db.channel_messages[0].ai_status).toBe('completed')
    expect(db.channel_messages[0].ai_user_message_id).toBe('u-1')
    expect(db.channel_messages[0].ai_assistant_message_id).toBe('a-1')
    expect(db.channel_messages[0].ai_error).toBeNull()
  })

  it('does not mark a row that is no longer processing', async () => {
    const db = dbWithMessages([messageRow({ id: 'm-1', ai_status: 'completed', ai_user_message_id: 'u-old' })])
    await markChannelAiCompleted(admin(db), 'b-1', 'm-1', { userMessageId: 'u-new', assistantMessageId: 'a-new' })
    expect(db.channel_messages[0].ai_user_message_id).toBe('u-old')
  })

  it('records a structured safe failure', async () => {
    const db = dbWithMessages([messageRow({ id: 'm-1', ai_status: 'processing', ai_attempt_count: 2, ai_claimed_at: NOW.toISOString() })])
    await markChannelAiFailed(admin(db), 'b-1', 'm-1', { code: 'AI_TIMEOUT', message: 'timed out', retryable: true, attempt: 2 })
    expect(db.channel_messages[0].ai_status).toBe('failed')
    expect(db.channel_messages[0].ai_error).toEqual({ code: 'AI_TIMEOUT', message: 'timed out', retryable: true, attempt: 2 })
  })
})
