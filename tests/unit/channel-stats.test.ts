import { describe, expect, it } from 'vitest'

import { getChannelQueueStats } from '@/lib/channels/stats'
import { createFakeSupabase, type FakeDatabase, type FakeRow } from '@/tests/helpers/fake-supabase-actions'

function seedDb(): FakeDatabase {
  return {
    channel_connections: [
      {
        id: 'conn-1',
        business_id: 'b-1',
        channel: 'telegram',
        display_name: 'Zuma TG',
        external_account_id: null,
        status: 'connected',
        enabled: true,
        config_metadata: {},
        webhook_secret_id: null,
      },
      {
        id: 'conn-2',
        business_id: 'b-1',
        channel: 'whatsapp',
        display_name: 'Zuma WA',
        external_account_id: 'PHONE_ID_1',
        status: 'error',
        enabled: false,
        config_metadata: {},
        webhook_secret_id: null,
      },
    ],
    channel_identities: [],
    channel_messages: [
      { id: 'm1', business_id: 'b-1', channel_connection_id: 'conn-1', direction: 'inbound', ai_status: null, ai_attempt_count: 0 },
      { id: 'm2', business_id: 'b-1', channel_connection_id: 'conn-1', direction: 'inbound', ai_status: 'processing', ai_attempt_count: 1 },
      { id: 'm3', business_id: 'b-1', channel_connection_id: 'conn-1', direction: 'inbound', ai_status: 'failed', ai_attempt_count: 1 },
      { id: 'm4', business_id: 'b-1', channel_connection_id: 'conn-1', direction: 'inbound', ai_status: 'failed', ai_attempt_count: 3 },
      { id: 'm5', business_id: 'b-1', channel_connection_id: 'conn-1', direction: 'inbound', ai_status: 'completed', ai_attempt_count: 1 },
      { id: 'm6', business_id: 'b-1', channel_connection_id: 'conn-2', direction: 'inbound', ai_status: null, ai_attempt_count: 0 },
      { id: 'm7', business_id: 'b-2', channel_connection_id: 'conn-x', direction: 'inbound', ai_status: null, ai_attempt_count: 0 },
    ],
    channel_outbound_messages: [
      { id: 'o1', business_id: 'b-1', channel_connection_id: 'conn-1', status: 'queued', attempt_count: 0 },
      { id: 'o2', business_id: 'b-1', channel_connection_id: 'conn-1', status: 'processing', attempt_count: 1 },
      { id: 'o3', business_id: 'b-1', channel_connection_id: 'conn-1', status: 'failed', attempt_count: 1 },
      { id: 'o4', business_id: 'b-1', channel_connection_id: 'conn-1', status: 'failed', attempt_count: 3 },
      { id: 'o5', business_id: 'b-1', channel_connection_id: 'conn-1', status: 'sent', attempt_count: 1 },
      { id: 'o6', business_id: 'b-1', channel_connection_id: 'conn-2', status: 'queued', attempt_count: 0 },
      { id: 'o7', business_id: 'b-2', channel_connection_id: 'conn-x', status: 'queued', attempt_count: 0 },
    ],
  } as unknown as FakeDatabase
}

describe('channel queue stats', () => {
  it('tallies per-connection pipeline state and ignores other businesses', async () => {
    const db = seedDb()
    const client = createFakeSupabase(db)
    const stats = await getChannelQueueStats(client, 'b-1')

    expect(stats).toHaveLength(2)

    const conn1 = stats.find((entry) => entry.connectionId === 'conn-1')!
    expect(conn1).toMatchObject({
      channel: 'telegram',
      status: 'connected',
      enabled: true,
      inboundTotal: 5,
      aiPending: 1,
      aiProcessing: 1,
      aiFailedRetryable: 1,
      aiFailedTerminal: 1,
      outboundQueued: 1,
      outboundProcessing: 1,
      outboundFailedRetryable: 1,
      outboundFailedTerminal: 1,
      outboundSent: 1,
    })

    const conn2 = stats.find((entry) => entry.connectionId === 'conn-2')!
    expect(conn2).toMatchObject({
      channel: 'whatsapp',
      status: 'error',
      enabled: false,
      inboundTotal: 1,
      aiPending: 1,
      outboundQueued: 1,
    })

    // b-2 rows are never attributed to a b-1 connection.
    expect(conn1.inboundTotal + conn2.inboundTotal).toBe(6)
    expect(conn1.outboundQueued + conn2.outboundQueued).toBe(2)
  })

  it('returns an empty list when a business has no connections', async () => {
    const db = seedDb()
    const client = createFakeSupabase(db)
    const stats = await getChannelQueueStats(client, 'b-other')
    expect(stats).toEqual([])
  })

  it('returns zeroed counters for a connection with no traffic', async () => {
    const db: FakeDatabase = {
      channel_connections: [
        { id: 'conn-1', business_id: 'b-1', channel: 'telegram', display_name: 'Zuma', external_account_id: null, status: 'disconnected', enabled: true, config_metadata: {}, webhook_secret_id: null } as FakeRow,
      ],
      channel_messages: [],
      channel_outbound_messages: [],
    } as unknown as FakeDatabase
    const client = createFakeSupabase(db)
    const stats = await getChannelQueueStats(client, 'b-1')

    expect(stats[0]).toMatchObject({
      connectionId: 'conn-1',
      inboundTotal: 0,
      aiPending: 0,
      outboundQueued: 0,
      outboundSent: 0,
    })
  })
})
