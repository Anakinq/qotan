import { describe, expect, it } from 'vitest'

import { buildHistoryMessages } from '@/lib/ai/history'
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
})
