/**
 * Channel queue observability (Phase 4.4E).
 *
 * Minimal, manager-gated view of where each connection's messages sit in the
 * inbound-AI and outbound pipelines: pending / in-flight / retryable-failed /
 * terminal-failed counts. Used by the Channels stats API. Row sets are bounded
 * (counts are approximate under very large volumes; this is a health surface,
 * not an analytics system).
 */

import { DEFAULT_CHANNEL_AI_MAX_ATTEMPTS } from './ai/queue'
import { listChannelConnections } from './connection'
import { DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS } from './outbound/queue'
import type { ChannelConnectionLike, ChannelDb } from './types'

const STATS_ROW_CAP = 10000

export interface ChannelConnectionStats {
  connectionId: string
  channel: ChannelConnectionLike['channel']
  status: ChannelConnectionLike['status']
  enabled: boolean
  inboundTotal: number
  aiPending: number
  aiProcessing: number
  aiFailedRetryable: number
  aiFailedTerminal: number
  outboundQueued: number
  outboundProcessing: number
  outboundFailedRetryable: number
  outboundFailedTerminal: number
  outboundSent: number
}

export async function getChannelQueueStats(
  client: ChannelDb,
  businessId: string,
): Promise<ChannelConnectionStats[]> {
  const connections = await listChannelConnections(client, businessId)
  const stats = new Map<string, ChannelConnectionStats>()

  for (const connection of connections) {
    stats.set(connection.id, {
      connectionId: connection.id,
      channel: connection.channel,
      status: connection.status,
      enabled: connection.enabled,
      inboundTotal: 0,
      aiPending: 0,
      aiProcessing: 0,
      aiFailedRetryable: 0,
      aiFailedTerminal: 0,
      outboundQueued: 0,
      outboundProcessing: 0,
      outboundFailedRetryable: 0,
      outboundFailedTerminal: 0,
      outboundSent: 0,
    })
  }

  const [inbound, outbound] = await Promise.all([
    client
      .from('channel_messages')
      .select('channel_connection_id, ai_status, ai_attempt_count')
      .eq('business_id', businessId)
      .eq('direction', 'inbound')
      .limit(STATS_ROW_CAP),
    client
      .from('channel_outbound_messages')
      .select('channel_connection_id, status, attempt_count')
      .eq('business_id', businessId)
      .limit(STATS_ROW_CAP),
  ])

  if (inbound.error) throw inbound.error
  if (outbound.error) throw outbound.error

  for (const row of inbound.data ?? []) {
    const entry = stats.get(row.channel_connection_id as string)
    if (!entry) continue
    entry.inboundTotal += 1
    const status = row.ai_status as string | null
    if (status === null) {
      entry.aiPending += 1
    } else if (status === 'processing') {
      entry.aiProcessing += 1
    } else if (status === 'failed') {
      if (Number(row.ai_attempt_count) < DEFAULT_CHANNEL_AI_MAX_ATTEMPTS) {
        entry.aiFailedRetryable += 1
      } else {
        entry.aiFailedTerminal += 1
      }
    }
  }

  for (const row of outbound.data ?? []) {
    const entry = stats.get(row.channel_connection_id as string)
    if (!entry) continue
    const status = row.status as string
    if (status === 'queued') {
      entry.outboundQueued += 1
    } else if (status === 'processing') {
      entry.outboundProcessing += 1
    } else if (status === 'failed') {
      if (Number(row.attempt_count) < DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS) {
        entry.outboundFailedRetryable += 1
      } else {
        entry.outboundFailedTerminal += 1
      }
    } else if (status === 'sent') {
      entry.outboundSent += 1
    }
  }

  return [...stats.values()]
}
