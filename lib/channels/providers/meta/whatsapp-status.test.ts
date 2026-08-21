import { describe, expect, it, vi } from 'vitest'

import { normalizeWhatsAppWebhook } from './whatsapp'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

describe('normalizeWhatsAppWebhook — status webhooks', () => {
  it('ignores status-only webhooks (returns empty array)', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: '12345' },
                statuses: [
                  {
                    id: 'wamid.abc123',
                    status: 'delivered',
                    timestamp: '1691000000',
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    const result = normalizeWhatsAppWebhook(body)
    expect(result).toEqual([])
  })

  it('handles a mixed webhook with both statuses and messages', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: '12345' },
                statuses: [
                  {
                    id: 'wamid.status1',
                    status: 'sent',
                    timestamp: '1691000000',
                  },
                ],
                contacts: [{ wa_id: '5511999999999', profile: { name: 'Test User' } }],
                messages: [
                  {
                    from: '5511999999999',
                    id: 'wamid.msg1',
                    timestamp: '1691000001',
                    type: 'text',
                    text: { body: 'Hello' },
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    const result = normalizeWhatsAppWebhook(body)
    expect(result).toHaveLength(1)
    expect(result[0].externalMessageId).toBe('wamid.msg1')
    expect(result[0].text).toBe('Hello')
  })

  it('handles status webhooks with missing fields gracefully', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: '12345' },
                statuses: [
                  { id: 'wamid.abc' },
                  { status: 'read' },
                  {},
                ],
              },
            },
          ],
        },
      ],
    }
    const result = normalizeWhatsAppWebhook(body)
    expect(result).toEqual([])
  })
})
