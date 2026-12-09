import { describe, expect, it } from 'vitest'

import { channelConnectionCreateSchema, channelSecretsWriteSchema, channelTypeSchema } from '@/lib/validation/schemas'

describe('channel type schema', () => {
  it('accepts every channel type including whapi', () => {
    for (const channel of ['web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi']) {
      expect(channelTypeSchema.safeParse(channel).success).toBe(true)
    }
  })

  describe('channel secret schema', () => {
    it('accepts distinct WhatsApp verify-token and Meta App Secret values', () => {
      const parsed = channelSecretsWriteSchema.safeParse({
        inboundSecret: 'whatsapp-verify-token',
        metaAppSecret: 'whatsapp-meta-app-secret',
      })

      expect(parsed.success).toBe(true)
      if (parsed.success) {
        expect(parsed.data).toEqual({
          inboundSecret: 'whatsapp-verify-token',
          metaAppSecret: 'whatsapp-meta-app-secret',
        })
      }
    })
  })

  it('rejects unknown channel types', () => {
    expect(channelTypeSchema.safeParse('mastodon').success).toBe(false)
    expect(channelTypeSchema.safeParse('').success).toBe(false)
  })

  it('lets a manager create a whapi connection payload', () => {
    const parsed = channelConnectionCreateSchema.safeParse({
      channel: 'whapi',
      displayName: 'Sales WhatsApp',
      externalAccountId: 'chan-123',
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.channel).toBe('whapi')
    }
  })
})
