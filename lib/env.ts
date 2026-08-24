import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  AI_PROVIDER: z.string().min(1).optional(),
})

const parsed = envSchema.safeParse(process.env)

if (!parsed.success) {
  const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`).join('\n')
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Invalid environment configuration:\n${issues}`)
  }
}

const PLACEHOLDER_MARKERS = [
  'your-project.supabase.co',
  'your-anon-key',
  'your-service-role-key',
  'your-jwt-secret',
  'replace-with-a-secure-random-secret',
  'replace-with',
  'demo-business-id',
  'changeme',
  'placeholder',
  'xxx',
]

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0) return true
  return PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function requireConfigured(name: string, value: string | undefined, isUrl = false) {
  if (!value || isPlaceholder(value) || (isUrl && !isHttpUrl(value))) {
    throw new Error(`${name} is not configured correctly.`)
  }
  return value
}

/**
 * Browser/client Supabase config (anon key, RLS-respecting).
 * Public by design; safe to ship to the browser.
 *
 * Never substitutes server-only values and never falls back to them.
 */
export function getPublicSupabaseConfig() {
  const url = requireConfigured('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL, true)
  const anonKey = requireConfigured('NEXT_PUBLIC_SUPABASE_ANON_KEY', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  return { url, anonKey }
}

/**
 * Server-only Supabase admin config (service role key).
 * Never shipped to the browser and never falls back to public values.
 */
export function getServerSupabaseConfig() {
  const url = requireConfigured('SUPABASE_URL', process.env.SUPABASE_URL, true)
  const serviceRoleKey = requireConfigured('SUPABASE_SERVICE_ROLE_KEY', process.env.SUPABASE_SERVICE_ROLE_KEY)
  return { url, serviceRoleKey }
}
