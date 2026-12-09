/**
 * Edge-safe cron secret helpers.
 *
 * This module MUST NOT import Node built-ins (e.g. `node:crypto`) because it is
 * consumed by `proxy.ts`, which runs on the Edge runtime. The comparison uses
 * Web Crypto (`crypto.subtle`) plus a manual constant-time byte comparison so
 * it works in both the Edge runtime and Node (tests).
 */

export const CRON_SECRET_HEADER = 'x-qotan-cron-secret'

/**
 * Environment variables that hold a per-route cron secret. Each cron route
 * validates against its own entry; the proxy only needs to know that *some*
 * configured secret matched before letting the request reach the route.
 */
export const CRON_SECRET_ENV_VARS = [
  'CRON_CHANNELS_SECRET',
  'CRON_AUTOMATIONS_SECRET',
  'CRON_MARKETING_SECRET',
  'CRON_AUDIT_CLEANUP_SECRET',
  'CRON_BRIEFING_SECRET',
] as const

const encoder = new TextEncoder()

async function sha256(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return new Uint8Array(digest)
}

/**
 * Constant-time string comparison. Both inputs are SHA-256 hashed first so the
 * comparison length never leaks the secret's length and the comparison itself
 * does not short-circuit.
 */
export async function secretsMatch(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256(a), sha256(b)])
  let diff = 0
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= hashA[i] ^ hashB[i]
  }
  return diff === 0
}

/**
 * Reads the cron secret from the `x-qotan-cron-secret` header, falling back to
 * an `Authorization: Bearer <secret>` header (what Vercel Cron sends when the
 * `CRON_SECRET` environment variable is configured).
 */
export function readProvidedCronSecret(request: Request): string | null {
  const header = request.headers.get(CRON_SECRET_HEADER)
  if (header && header.length > 0) return header

  const authorization = request.headers.get('authorization')
  if (authorization && authorization.toLowerCase().startsWith('bearer ')) {
    const token = authorization.slice('bearer '.length).trim()
    return token.length > 0 ? token : null
  }

  return null
}

/**
 * Returns true when the request carries a secret matching any of the supplied
 * candidates. Fails closed: no provided secret, or no configured candidates,
 * means false.
 */
export async function matchesAnySecret(
  provided: string | null,
  candidates: ReadonlyArray<string | undefined>,
): Promise<boolean> {
  if (!provided) return false
  const secrets = candidates.filter((value): value is string => Boolean(value && value.length > 0))
  if (secrets.length === 0) return false

  for (const secret of secrets) {
    if (await secretsMatch(provided, secret)) return true
  }
  return false
}
