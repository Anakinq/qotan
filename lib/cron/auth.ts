import { createHash, timingSafeEqual } from 'node:crypto'

import { NextResponse } from 'next/server'

import { readProvidedCronSecret } from './secret'

/**
 * Constant-time comparison of cron secrets using Node's `crypto` module. Both
 * sides are SHA-256 hashed first so the comparison length never leaks the
 * length of the configured secret.
 */
export function constantTimeEqual(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false
  const hashA = createHash('sha256').update(a).digest()
  const hashB = createHash('sha256').update(b).digest()
  return timingSafeEqual(hashA, hashB)
}

/**
 * Validates that the request carries the secret configured in `envVarName`.
 *
 * Returns a ready-to-return 401 response when the request is NOT authorized,
 * or `null` when it is authorized. Route handlers should use it as:
 *
 *   const unauthorized = requireCronSecret(request, 'CRON_CHANNELS_SECRET')
 *   if (unauthorized) return unauthorized
 */
export function requireCronSecret(request: Request, envVarName: string): NextResponse | null {
  const secret = process.env[envVarName]
  const provided = readProvidedCronSecret(request)

  if (!secret || !provided || !constantTimeEqual(provided, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return null
}
