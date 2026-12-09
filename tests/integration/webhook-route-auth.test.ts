import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AppError } from '@/lib/errors'

const mocks = vi.hoisted(() => ({
  handleWebhookGet: vi.fn(),
  handleWebhookPost: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
  adminClient: { admin: true },
}))

vi.mock('@/lib/channels/providers/ingress', () => ({
  handleWebhookGet: mocks.handleWebhookGet,
  handleWebhookPost: mocks.handleWebhookPost,
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: mocks.createAdminSupabaseClient,
}))

import { GET, POST } from '@/app/api/webhooks/[channel]/route'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createAdminSupabaseClient.mockReturnValue(mocks.adminClient)
})

function routeContext(channel = 'telegram') {
  return { params: Promise.resolve({ channel }) } as { params: Promise<{ channel: string }> }
}

describe('provider webhook route authentication', () => {
  it('allows the provider request through to signed ingress without a browser session', async () => {
    mocks.handleWebhookPost.mockResolvedValue({
      status: 200,
      body: { ok: true, handled: 1, accepted: 1 },
    })
    const request = new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'provider-token' },
      body: JSON.stringify({ update_id: 1 }),
    })

    const response = await POST(request, routeContext())

    expect(response.status).toBe(200)
    expect(mocks.handleWebhookPost).toHaveBeenCalledWith(
      mocks.adminClient,
      'telegram',
      'business-a',
      expect.any(Request),
    )
  })

  it('returns the ingress verification failure', async () => {
    mocks.handleWebhookPost.mockResolvedValue({
      status: 401,
      body: { error: 'Unauthorized' },
    })
    const request = new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a', {
      method: 'POST',
      body: JSON.stringify({ update_id: 1 }),
    })

    const response = await POST(request, routeContext())

    expect(response.status).toBe(401)
    expect(mocks.handleWebhookPost).toHaveBeenCalledOnce()
  })

  it('returns a non-success response for invalid Meta signatures so delivery is not acknowledged', async () => {
    mocks.handleWebhookPost.mockRejectedValue(
      new AppError('WhatsApp webhook signature verification failed.', {
        statusCode: 400,
        code: 'CHANNEL_INPUT_INVALID',
      }),
    )
    const request = new Request('https://qotan.example.com/api/webhooks/whatsapp?businessId=business-a', {
      method: 'POST',
      body: JSON.stringify({ object: 'whatsapp_business_account' }),
    })

    const response = await POST(request, routeContext('whatsapp'))

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Webhook verification failed.' })
  })

  it('returns the same generic response for unknown businesses and invalid signatures', async () => {
    mocks.handleWebhookPost
      .mockRejectedValueOnce(new AppError('No channel connection found for this business.', {
        statusCode: 404,
        code: 'CHANNEL_CONNECTION_NOT_FOUND',
      }))
      .mockRejectedValueOnce(new AppError('Invalid Telegram webhook secret token.', {
        statusCode: 401,
        code: 'CHANNEL_VERIFICATION_FAILED',
      }))

    const unknownBusiness = await POST(
      new Request('https://qotan.example.com/api/webhooks/telegram?businessId=unknown-business', { method: 'POST' }),
      routeContext(),
    )
    const invalidSignature = await POST(
      new Request('https://qotan.example.com/api/webhooks/telegram?businessId=business-a', { method: 'POST' }),
      routeContext(),
    )

    expect(unknownBusiness.status).toBe(401)
    expect(invalidSignature.status).toBe(401)
    expect(await unknownBusiness.json()).toEqual({ error: 'Webhook verification failed.' })
    expect(await invalidSignature.json()).toEqual({ error: 'Webhook verification failed.' })
  })

  it('does not create an admin client when the business selector is missing', async () => {
    const request = new Request('https://qotan.example.com/api/webhooks/telegram', { method: 'POST' })

    const response = await POST(request, routeContext())

    expect(response.status).toBe(400)
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled()
    expect(mocks.handleWebhookPost).not.toHaveBeenCalled()
  })

  it('uses signed Meta ingress for verification challenges', async () => {
    mocks.handleWebhookGet.mockResolvedValue({ status: 200, body: { ok: true }, raw: 'challenge' })
    const request = new Request(
      'https://qotan.example.com/api/webhooks/whatsapp?businessId=business-a&hub.mode=subscribe',
    )

    const response = await GET(request, routeContext('whatsapp'))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('challenge')
    expect(mocks.handleWebhookGet).toHaveBeenCalledWith(
      mocks.adminClient,
      'whatsapp',
      'business-a',
      expect.any(Request),
    )
  })
})
