/**
 * Paystack provider client (Phase 3.1/3.2).
 *
 * Thin, dependency-light wrapper around Paystack's Transaction API. All network
 * access goes through an injectable `fetchImpl` so tests never hit the network.
 * The secret key is passed in per call (resolved from Vault) and never stored or
 * logged here.
 */

export const PAYSTACK_BASE_URL = 'https://api.paystack.co'

export interface PaystackHttpResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

export type PaystackFetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<PaystackHttpResponse>

export type PaystackErrorCode = 'configuration' | 'invalid_request' | 'network' | 'provider'

export class PaystackError extends Error {
  readonly code: PaystackErrorCode
  readonly status?: number

  constructor(code: PaystackErrorCode, message: string, options?: { status?: number; cause?: unknown }) {
    super(message)
    this.name = 'PaystackError'
    this.code = code
    this.status = options?.status
    if (options?.cause) this.cause = options.cause
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function readJson(response: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function providerMessage(payload: unknown): string | null {
  if (isRecord(payload) && typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message
  }
  return null
}

function randomToken(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (cryptoObj?.randomUUID) {
    return cryptoObj.randomUUID().replace(/-/g, '').slice(0, 12)
  }
  return Math.random().toString(36).slice(2, 14)
}

/** Convert a major-unit amount (e.g. NGN 2500.00) to Paystack's lowest unit (kobo). */
export function toKobo(amount: number): number {
  const value = Number(amount)
  if (!Number.isFinite(value) || value < 0) {
    throw new PaystackError('invalid_request', 'Invalid payment amount.')
  }
  return Math.round(value * 100)
}

/** Convert kobo back to a major-unit amount. */
export function fromKobo(kobo: number): number {
  return Number(kobo) / 100
}

/**
 * Deterministic-shape, unique-ish payment reference tied to the order number so
 * it is recognizable in the Paystack dashboard. Uniqueness (not secrecy) is what
 * matters; Paystack rejects duplicate references.
 */
export function generatePaymentReference(orderNumber: string): string {
  const sanitized = orderNumber.replace(/[^a-zA-Z0-9]/g, '').slice(-24) || 'order'
  return `qtn_${sanitized}_${randomToken()}`
}

export interface InitializePaystackInput {
  secretKey: string
  email: string
  amountKobo: number
  currency: string
  reference: string
  callbackUrl?: string
  metadata?: Record<string, unknown>
  fetchImpl?: PaystackFetchFn
}

export interface PaystackInitResult {
  authorizationUrl: string
  accessCode: string
  reference: string
}

/**
 * Initialize a Paystack transaction. Returns the hosted checkout URL the
 * customer should be sent to. Throws PaystackError on any failure.
 */
export async function initializePaystackTransaction(input: InitializePaystackInput): Promise<PaystackInitResult> {
  if (!input.secretKey) {
    throw new PaystackError('configuration', 'Paystack is not configured.')
  }
  if (!input.email || !input.email.includes('@')) {
    throw new PaystackError('invalid_request', 'A customer email is required to create a payment link.')
  }
  if (!Number.isInteger(input.amountKobo) || input.amountKobo <= 0) {
    throw new PaystackError('invalid_request', 'A positive payment amount is required.')
  }

  const fetchImpl = input.fetchImpl ?? (fetch as unknown as PaystackFetchFn)

  const body: Record<string, unknown> = {
    email: input.email,
    amount: input.amountKobo,
    currency: input.currency || 'NGN',
    reference: input.reference,
  }
  if (input.callbackUrl) body.callback_url = input.callbackUrl
  if (input.metadata) body.metadata = input.metadata

  let response
  try {
    response = await fetchImpl(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  } catch (cause) {
    throw new PaystackError('network', 'Unable to reach Paystack.', { cause })
  }

  const payload = await readJson(response)

  if (response.ok !== true || !isRecord(payload) || payload.status !== true) {
    throw new PaystackError('provider', providerMessage(payload) ?? 'Paystack rejected the payment request.', {
      status: response.status,
    })
  }

  const data = payload.data
  if (!isRecord(data) || typeof data.authorization_url !== 'string') {
    throw new PaystackError('provider', 'Paystack returned an unexpected response.', { status: response.status })
  }

  return {
    authorizationUrl: data.authorization_url,
    accessCode: typeof data.access_code === 'string' ? data.access_code : '',
    reference: typeof data.reference === 'string' ? data.reference : input.reference,
  }
}

export interface PaystackVerifyResult {
  status: string
  success: boolean
  amountKobo: number
  currency: string
  reference: string
  paidAt: string | null
}

/**
 * Verify a Paystack transaction by reference. Used by the webhook to confirm the
 * provider's claim before we mark an order paid.
 */
export async function verifyPaystackTransaction(input: {
  secretKey: string
  reference: string
  fetchImpl?: PaystackFetchFn
}): Promise<PaystackVerifyResult> {
  if (!input.secretKey) {
    throw new PaystackError('configuration', 'Paystack is not configured.')
  }
  if (!input.reference) {
    throw new PaystackError('invalid_request', 'A payment reference is required.')
  }

  const fetchImpl = input.fetchImpl ?? (fetch as unknown as PaystackFetchFn)

  let response
  try {
    response = await fetchImpl(`${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(input.reference)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${input.secretKey}` },
    })
  } catch (cause) {
    throw new PaystackError('network', 'Unable to reach Paystack.', { cause })
  }

  const payload = await readJson(response)

  if (response.ok !== true || !isRecord(payload) || payload.status !== true) {
    throw new PaystackError('provider', providerMessage(payload) ?? 'Unable to verify the payment.', {
      status: response.status,
    })
  }

  const data = payload.data
  if (!isRecord(data)) {
    throw new PaystackError('provider', 'Paystack returned an unexpected response.', { status: response.status })
  }

  const status = typeof data.status === 'string' ? data.status : 'unknown'

  return {
    status,
    success: status === 'success',
    amountKobo: Number(data.amount ?? 0),
    currency: typeof data.currency === 'string' ? data.currency : 'NGN',
    reference: typeof data.reference === 'string' ? data.reference : input.reference,
    paidAt: typeof data.paid_at === 'string' ? data.paid_at : null,
  }
}
