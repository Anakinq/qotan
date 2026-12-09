import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { verifyHmacSha256Signature } from '../security'
import {
  metaPageId,
  metaPayloadConnectionMismatch,
  verifyHubChallenge,
  whatsAppPhoneNumberId,
} from './security'
import type { ChannelConnectionLike, WebhookPayload } from '@/lib/channels/types'

const SECRET = 'meta-app-secret'

function payload(body: unknown, rawText?: string): WebhookPayload {
  return { rawText: rawText ?? JSON.stringify(body), body, contentType: 'application/json' }
}

describe('verifyHmacSha256Signature (Meta scheme)', () => {
  const raw = '{"object":"whatsapp_business_account"}'

  it('verifies the X-Hub-Signature-256 scheme', () => {
    const expected = `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`
    expect(verifyHmacSha256Signature(SECRET, expected, raw)).toBe(true)
  })

  it('rejects a wrong secret', () => {
    const expected = `sha256=${createHmac('sha256', 'other').update(raw).digest('hex')}`
    expect(verifyHmacSha256Signature(SECRET, expected, raw)).toBe(false)
  })

  it('rejects a missing header', () => {
    expect(verifyHmacSha256Signature(SECRET, null, raw)).toBe(false)
  })

  it('rejects a correctly sized signature containing non-hex characters', () => {
    expect(verifyHmacSha256Signature(SECRET, `sha256=${'z'.repeat(64)}`, raw)).toBe(false)
  })
})

describe('verifyHubChallenge', () => {
  it('echoes the challenge when the verify token matches', () => {
    const params = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': SECRET, 'hub.challenge': '12345' })
    expect(verifyHubChallenge(params, SECRET)).toBe('12345')
  })

  it('rejects a wrong verify token', () => {
    const params = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '12345' })
    expect(verifyHubChallenge(params, SECRET)).toBeNull()
  })

  it('rejects a non-subscribe mode', () => {
    const params = new URLSearchParams({ 'hub.mode': 'unsubscribe', 'hub.verify_token': SECRET, 'hub.challenge': '12345' })
    expect(verifyHubChallenge(params, SECRET)).toBeNull()
  })

  it('fails closed with no configured secret', () => {
    const params = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': SECRET, 'hub.challenge': '12345' })
    expect(verifyHubChallenge(params, null)).toBeNull()
  })
})

describe('whatsAppPhoneNumberId', () => {
  const waBody = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        changes: [
          {
            value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '107961423147018' }, messages: [] },
            field: 'messages',
          },
        ],
      },
    ],
  }

  it('extracts the phone number id from the payload', () => {
    expect(whatsAppPhoneNumberId(payload(waBody))).toBe('107961423147018')
  })

  it('returns null when absent', () => {
    expect(whatsAppPhoneNumberId(payload({ object: 'whatsapp_business_account' }))).toBeNull()
  })
})

describe('metaPageId', () => {
  it('extracts the page id from a Facebook Messenger entry', () => {
    const body = { object: 'page', entry: [{ id: 'PAGE_ID_1', messaging: [] }] }
    expect(metaPageId(payload(body))).toBe('PAGE_ID_1')
  })

  it('extracts the page id from an Instagram metadata block', () => {
    const body = { object: 'instagram', entry: [{ id: 'entry-1', changes: [{ field: 'messages', value: { metadata: { page_id: 'IG_PAGE_9' } } }] }] }
    expect(metaPageId(payload(body))).toBe('IG_PAGE_9')
  })

  it('returns null when absent', () => {
    expect(metaPageId(payload({ object: 'page', entry: [] }))).toBeNull()
  })
})

describe('metaPayloadConnectionMismatch', () => {
  const connection: ChannelConnectionLike = {
    id: 'conn-1',
    businessId: 'bus-1',
    channel: 'whatsapp',
    displayName: 'WhatsApp',
    externalAccountId: '107961423147018',
    status: 'disconnected',
    enabled: true,
    configMetadata: {},
    webhookSecretId: 's',
  }

  it('accepts a payload that matches the connection account id', () => {
    const body = {
      entry: [{ changes: [{ value: { metadata: { phone_number_id: '107961423147018' } } }] }],
    }
    expect(metaPayloadConnectionMismatch('whatsapp', payload(body), connection)).toBeNull()
  })

  it('rejects a payload that declares another account id (tenant isolation)', () => {
    const body = {
      entry: [{ changes: [{ value: { metadata: { phone_number_id: 'OTHER_NUMBER_42' } } }] }],
    }
    expect(metaPayloadConnectionMismatch('whatsapp', payload(body), connection)).toMatch(/OTHER_NUMBER_42/)
  })

  it('skips the check when the connection has no external account id', () => {
    const bare: ChannelConnectionLike = { ...connection, externalAccountId: null }
    const body = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'OTHER_NUMBER_42' } } }] }] }
    expect(metaPayloadConnectionMismatch('whatsapp', payload(body), bare)).toBeNull()
  })
})
