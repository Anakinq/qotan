import { afterEach, describe, expect, it } from 'vitest'

import { clearChannelRegistry, getChannel, isRegisteredChannel, listRegisteredChannels, registerChannel } from '@/lib/channels/registry'
import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'

class StubAdapter implements ChannelAdapter {
  readonly channel = 'whatsapp' as const

  async verifyWebhook(_request: Request, _payload: WebhookPayload, _secret: string | null): Promise<void> {}

  async normalizeInbound(_payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return []
  }

  formatOutbound(message: OutboundMessage): unknown {
    return { body: message.text }
  }

  async sendMessage(_message: OutboundMessage, _secret: string | null): Promise<SendResult> {
    return { ok: true, providerMessageId: 'msg-1' }
  }
}

describe('channel registry', () => {
  afterEach(() => {
    clearChannelRegistry()
  })

  it('registers and returns an adapter by channel', () => {
    const adapter = new StubAdapter()
    registerChannel(adapter)

    expect(getChannel('whatsapp')).toBe(adapter)
  })

  it('reports whether a channel is registered', () => {
    registerChannel(new StubAdapter())

    expect(isRegisteredChannel('whatsapp')).toBe(true)
    expect(isRegisteredChannel('telegram')).toBe(false)
  })

  it('lists registered channels', () => {
    registerChannel(new StubAdapter())

    expect(listRegisteredChannels()).toEqual(['whatsapp'])
  })

  it('throws for an unregistered channel', () => {
    expect(() => getChannel('telegram')).toThrow(/No channel adapter registered/)
  })

  it('clears between tests', () => {
    registerChannel(new StubAdapter())
    clearChannelRegistry()
    expect(listRegisteredChannels()).toHaveLength(0)
  })
})
