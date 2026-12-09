/**
 * Conversation memory — bounded history retrieval.
 *
 * Never send an unbounded transcript to the model. This module loads only the
 * most recent `limit` messages and maps them to provider-safe chat turns.
 * Future summary support slots in here; Phase 4.1 uses a simple window.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { AiChatMessage, AiRole } from '@/lib/ai/types'
import type { AiMessage } from '@/lib/types/database'

export interface ConversationTurn {
  role: AiMessage['role']
  content: string
}

/**
 * Pure bounded-window builder. Keeps the last `limit` messages in chronological
 * order. Roles are normalized to provider-safe turns ('system'/'tool' messages
 * are excluded from the model window — they are internal, not dialogue).
 */
export function buildHistoryMessages(messages: ConversationTurn[], limit: number): AiChatMessage[] {
  const window = messages.slice(-Math.max(1, Math.floor(limit)))
  return window
    .filter((message): message is ConversationTurn => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({ role: message.role as AiRole, content: message.content }))
}

export async function loadRecentMessages(
  supabase: SupabaseClient,
  conversationId: string,
  limit: number,
): Promise<ConversationTurn[]> {
  const safeLimit = Math.max(1, Math.floor(limit))

  const { data } = await supabase
    .from('ai_messages')
    .select('role, content, created_at, id')
    .eq('conversation_id', conversationId)
    // Fetch the newest bounded window, then restore chronological order below.
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(safeLimit)

  return (data ?? []).reverse().map((row) => ({
    role: row.role as AiMessage['role'],
    content: row.content,
  }))
}
