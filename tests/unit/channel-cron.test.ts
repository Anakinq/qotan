import { describe, expect, it } from 'vitest'

import { findPendingChannelBusinesses } from '@/lib/channels/cron'
import { createFakeSupabase, type FakeDatabase } from '@/tests/helpers/fake-supabase-actions'

const NOW = new Date('2026-08-01T12:00:00.000Z')
const STALE_MS = 5 * 60 * 1000
const RETRY_MS = 30 * 1000

function inboundRow(overrides: Record<string, unknown>) {
  return {
    id: 'm-1',
    business_id: 'b-1',
    channel: 'telegram',
    channel_connection_id: 'conn-1',
    direction: 'inbound',
    message_type: 'text',
    ai_status: null as string | null,
    ai_attempt_count: 0,
    ai_claimed_at: null as string | null,
    ...overrides,
  }
}

function outboundRow(overrides: Record<string, unknown>) {
  return {
    id: 'o-1',
    business_id: 'b-1',
    channel: 'telegram',
    channel_connection_id: 'conn-1',
    status: 'queued',
    attempt_count: 0,
    claimed_at: null as string | null,
    ...overrides,
  }
}

function iso(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString()
}

function emptyDb(): FakeDatabase {
  return {
    businesses: Array.from({ length: 10 }, (_, index) => ({
      id: `b-${index}`,
      deleted_at: null,
    })),
    channel_messages: [],
    channel_outbound_messages: [],
  } as unknown as FakeDatabase
}

describe('cron pending-work discovery', () => {
  it('discovers a business with a fresh inbound message awaiting AI', async () => {
    const db = emptyDb()
    db.channel_messages.push(inboundRow({ id: 'm-fresh' }))
    const admin = createFakeSupabase(db)

    expect(await findPendingChannelBusinesses(admin, NOW)).toEqual(['b-1'])
  })

  it('ignores completed, in-flight-fresh and terminal-failed inbound messages', async () => {
    const db = emptyDb()
    db.channel_messages.push(
      inboundRow({ id: 'm-done', business_id: 'b-1', ai_status: 'completed', ai_attempt_count: 1, ai_claimed_at: NOW.toISOString() }),
      inboundRow({ id: 'm-busy', business_id: 'b-2', ai_status: 'processing', ai_attempt_count: 1, ai_claimed_at: iso(1000) }),
      inboundRow({ id: 'm-terminal', business_id: 'b-3', ai_status: 'failed', ai_attempt_count: 3, ai_claimed_at: iso(RETRY_MS + 1000) }),
    )
    const admin = createFakeSupabase(db)

    expect(await findPendingChannelBusinesses(admin, NOW)).toEqual([])
  })

  it('re-claims stale-processing and retryable-failed inbound messages', async () => {
    const db = emptyDb()
    db.channel_messages.push(
      inboundRow({ id: 'm-stale', business_id: 'b-1', ai_status: 'processing', ai_attempt_count: 1, ai_claimed_at: iso(STALE_MS + 1000) }),
      inboundRow({ id: 'm-retry', business_id: 'b-2', ai_status: 'failed', ai_attempt_count: 1, ai_claimed_at: iso(RETRY_MS + 1000) }),
    )
    const admin = createFakeSupabase(db)

    expect((await findPendingChannelBusinesses(admin, NOW)).sort()).toEqual(['b-1', 'b-2'])
  })

  it('does not re-claim failed inbound messages still inside the retry delay', async () => {
    const db = emptyDb()
    db.channel_messages.push(inboundRow({ id: 'm-recent', business_id: 'b-1', ai_status: 'failed', ai_attempt_count: 1, ai_claimed_at: iso(1000) }))
    const admin = createFakeSupabase(db)

    expect(await findPendingChannelBusinesses(admin, NOW)).toEqual([])
  })

  it('discovers queued outbound rows and ignores sent rows', async () => {
    const db = emptyDb()
    db.channel_outbound_messages.push(
      outboundRow({ id: 'o-queued', business_id: 'b-1' }),
      outboundRow({ id: 'o-sent', business_id: 'b-9', status: 'sent', sent_at: NOW.toISOString() }),
    )
    const admin = createFakeSupabase(db)

    expect(await findPendingChannelBusinesses(admin, NOW)).toEqual(['b-1'])
  })

  it('re-claims stale-processing and retryable-failed outbound rows', async () => {
    const db = emptyDb()
    db.channel_outbound_messages.push(
      outboundRow({ id: 'o-stale', business_id: 'b-1', status: 'processing', attempt_count: 1, claimed_at: iso(STALE_MS + 1000) }),
      outboundRow({ id: 'o-retry', business_id: 'b-2', status: 'failed', attempt_count: 1, claimed_at: iso(RETRY_MS + 1000) }),
    )
    const admin = createFakeSupabase(db)

    expect((await findPendingChannelBusinesses(admin, NOW)).sort()).toEqual(['b-1', 'b-2'])
  })

  it('deduplicates a business with both inbound and outbound pending work', async () => {
    const db = emptyDb()
    db.channel_messages.push(inboundRow({ id: 'm-fresh', business_id: 'b-1' }))
    db.channel_outbound_messages.push(outboundRow({ id: 'o-queued', business_id: 'b-1' }))
    const admin = createFakeSupabase(db)

    expect(await findPendingChannelBusinesses(admin, NOW)).toEqual(['b-1'])
  })
})
