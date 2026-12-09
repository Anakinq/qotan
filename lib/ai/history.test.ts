import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { buildHistoryMessages, loadRecentMessages } from '@/lib/ai/history'
import type { ConversationTurn } from '@/lib/ai/history'

describe('bounded conversation history', () => {
  const turns: ConversationTurn[] = Array.from({ length: 50 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `message-${index}`,
  }))

  it('keeps only the most recent window in chronological order', () => {
    const history = buildHistoryMessages(turns, 10)
    expect(history).toHaveLength(10)
    expect(history[0].content).toBe('message-40')
    expect(history[9].content).toBe('message-49')
  })

  it('does not grow beyond the available messages', () => {
    expect(buildHistoryMessages(turns, 100)).toHaveLength(50)
  })

  it('strips internal roles from the model window', () => {
    const mixed: ConversationTurn[] = [
      { role: 'system', content: 'internal system note' },
      { role: 'tool', content: 'tool payload' },
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
    ]

    const history = buildHistoryMessages(mixed, 10)
    expect(history).toEqual([
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
    ])
  })

  it('clamps a degenerate limit to at least one message', () => {
    expect(buildHistoryMessages(turns, 0)).toHaveLength(1)
  })

  it('loads the newest bounded window and returns it in chronological order', async () => {
    const orders: Array<{ column: string; ascending: boolean }> = []
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      order: vi.fn((column: string, options: { ascending: boolean }) => {
        orders.push({ column, ascending: options.ascending })
        return builder
      }),
      limit: vi.fn(async (count: number) => ({
        data: [
          { id: 'm5', role: 'assistant', content: 'message-5' },
          { id: 'm4', role: 'user', content: 'message-4' },
          { id: 'm3', role: 'assistant', content: 'message-3' },
        ].slice(0, count),
      })),
    }
    const supabase = { from: vi.fn(() => builder) } as unknown as SupabaseClient

    const recent = await loadRecentMessages(supabase, 'conversation-1', 3)

    expect(orders).toEqual([
      { column: 'created_at', ascending: false },
      { column: 'id', ascending: false },
    ])
    expect(recent.map((turn) => turn.content)).toEqual(['message-3', 'message-4', 'message-5'])
  })
})
