import type { SupabaseClient } from '@supabase/supabase-js'

import { getApiKeyForProvider, getProviderName, getProviderOrder, SUPPORTED_AI_PROVIDERS } from '@/lib/ai/config'
import { logger } from '@/lib/logger'

export type SystemCheckStatus = 'healthy' | 'warning' | 'unavailable'

export interface SystemCheck {
  name: string
  status: SystemCheckStatus
  detail: string
}

type QueryOutcome<T> = {
  data: T | null
  error: { message: string } | null
  count?: number | null
}

async function runQuery<T>(
  name: string,
  query: PromiseLike<QueryOutcome<T>>,
): Promise<QueryOutcome<T>> {
  try {
    return await query
  } catch (error) {
    logger.error('Platform system check threw', {
      check: name,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return { data: null, error: { message: 'Query failed' } }
  }
}

export function getAiProviderReadiness(
  env: Readonly<Record<string, string | undefined>> = process.env,
): SystemCheck {
  const primary = getProviderName(env)
  const providerOrder = getProviderOrder(env, primary)
  const supportedProviders = providerOrder.filter((provider) =>
    SUPPORTED_AI_PROVIDERS.some((supported) => supported === provider),
  )
  const configuredProviders = supportedProviders.filter((provider) => getApiKeyForProvider(provider, env))
  const fallbackProviders = configuredProviders.filter((provider) => provider !== primary)
  const primaryConfigured = getApiKeyForProvider(primary, env) !== null

  if (!SUPPORTED_AI_PROVIDERS.some((provider) => provider === primary)) {
    return {
      name: 'AI provider configuration',
      status: 'unavailable',
      detail: `Unsupported primary provider: ${primary}.`,
    }
  }
  if (primaryConfigured) {
    return {
      name: 'AI provider configuration',
      status: 'healthy',
      detail: `Primary provider ${primary} is configured${fallbackProviders.length ? `; fallbacks configured: ${fallbackProviders.join(', ')}` : '; no fallback provider is configured'}.`,
    }
  }
  if (fallbackProviders.length) {
    return {
      name: 'AI provider configuration',
      status: 'warning',
      detail: `Primary provider ${primary} has no configured key; fallback(s) available: ${fallbackProviders.join(', ')}.`,
    }
  }
  return {
    name: 'AI provider configuration',
    status: 'unavailable',
    detail: `No supported provider in the configured chain has an API key.`,
  }
}

export async function getPlatformSystemChecks(
  admin: SupabaseClient,
  env: Readonly<Record<string, string | undefined>> = process.env,
  now = Date.now(),
): Promise<SystemCheck[]> {
  const staleBefore = new Date(now - 60 * 60 * 1000).toISOString()
  const [database, audit, automation] = await Promise.all([
    runQuery('database', admin.from('businesses').select('id').limit(1)),
    runQuery('audit', admin.from('platform_audit_logs').select('id').limit(1)),
    runQuery(
      'automation queue',
      admin
        .from('automation_runs' as unknown as string)
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending')
        .lt('created_at', staleBefore),
    ),
  ])

  if (database.error) logger.error('Platform database health check failed', { error: database.error.message })
  if (audit.error) logger.error('Platform audit health check failed', { error: audit.error.message })
  if (automation.error) logger.error('Platform automation queue check failed', { error: automation.error.message })

  const staleCount = automation.count
  return [
    {
      name: 'Database',
      status: database.error ? 'unavailable' : 'healthy',
      detail: database.error ? 'Database query failed; inspect server logs.' : 'Business data query succeeded.',
    },
    getAiProviderReadiness(env),
    {
      name: 'Platform audit log',
      status: audit.error ? 'warning' : 'healthy',
      detail: audit.error
        ? 'Audit log query failed; inspect server logs.'
        : audit.data?.length
          ? 'Audit log query succeeded; entries are available.'
          : 'Audit log is reachable; no entries were found.',
    },
    {
      name: 'Automation queue',
      status: automation.error || staleCount == null ? 'warning' : staleCount > 0 ? 'warning' : 'healthy',
      detail: automation.error || staleCount == null
        ? 'Queue status could not be checked; inspect server logs.'
        : staleCount > 0
          ? `${staleCount} pending run(s) are older than one hour. Review the automation queue.`
          : 'No pending runs older than one hour.',
    },
  ]
}
