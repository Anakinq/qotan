import { describe, expect, it } from 'vitest'

import { channelConnectionCreateSchema, channelTypeSchema } from '@/lib/validation/schemas'

describe('channel type schema', () => {
  it('accepts every channel type including whapi', () => {
    for (const channel of ['web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi']) {
      expect(channelTypeSchema.safeParse(channel).success).toBe(true)
    }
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
