/** @type {import('next').NextConfig} */

const PLACEHOLDER_MARKERS = ['your-project', 'your-anon-key', 'changeme', 'placeholder', 'xxx']

function isUsableUrl(value) {
  if (!value) return false
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0) return false
  if (PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Derive the deployed Supabase origin so the CSP allows the browser client to
 * reach it (REST + realtime websocket). Falls back to the standard
 * `*.supabase.co` wildcard for hosted projects; self-hosted operators on a
 * custom domain are covered automatically when NEXT_PUBLIC_SUPABASE_URL is set.
 */
function supabaseConnectOrigins() {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!isUsableUrl(raw)) return []
  const host = new URL(raw).host
  return [`https://${host}`, `wss://${host}`]
}

/**
 * Security headers applied to every response. Exported separately from the
 * Next config so it can be unit tested without booting Next.
 */
export function buildSecurityHeaders() {
  const isDev = process.env.NODE_ENV === 'development'

  const connectSrc = [
    "'self'",
    'https://*.supabase.co',
    'wss://*.supabase.co',
    'https://va.vercel-scripts.com',
    'https://vitals.vercel-insights.com',
    ...supabaseConnectOrigins(),
  ]
  if (isDev) connectSrc.push('ws:', 'wss:')

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    // Next.js emits inline hydration/bootstrap scripts; without nonces these
    // require 'unsafe-inline'. React also needs 'unsafe-eval' in development.
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://va.vercel-scripts.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data: https:",
    "font-src 'self' data:",
    "media-src 'self' blob: data:",
    `connect-src ${connectSrc.join(' ')}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ]
  // Only upgrade transport in production; low-risk on localhost but noisy in dev.
  if (!isDev) directives.push('upgrade-insecure-requests')

  return [
    { key: 'Content-Security-Policy', value: directives.join('; ') },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
  ]
}

const nextConfig = {
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: buildSecurityHeaders(),
      },
    ]
  },
}

export default nextConfig
