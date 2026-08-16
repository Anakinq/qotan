import { describe, expect, it } from 'vitest'

import { EmailAdapter } from './email'
import { TikTokAdapter } from './tiktok'
import { XAdapter } from './x'
import type { OutboundMessage } from '@/lib/channels/types'

function outboundMessage(channel: 'email' | 'x' | 'tiktok'): OutboundMessage {
  return {
    channel,
    conversationId: 'conv-1',
    externalConversationId: 'recipient-1',
    text: 'Hello from Qotan',
    direction: 'outbound',
  }
}

describe('contract-only adapters fail closed on outbound delivery', () => {
  const adapters: Array<{ channel: 'email' | 'x' | 'tiktok'; adapter: EmailAdapter | XAdapter | TikTokAdapter }> = [
    { channel: 'email', adapter: new EmailAdapter() },
    { channel: 'x', adapter: new XAdapter() },
    { channel: 'tiktok', adapter: new TikTokAdapter() },
  ]

  for (const { channel, adapter } of adapters) {
    it(`${channel} sendMessage rejects with OUTBOUND_UNSUPPORTED even with a secret`, async () => {
      await expect(adapter.sendMessage(outboundMessage(channel), 'anything')).rejects.toMatchObject({
        code: 'OUTBOUND_UNSUPPORTED',
        retryable: false,
      })
    })
  }
})
