import type { SupabaseClient } from '@supabase/supabase-js'

export type PlatformAlertSeverity = 'warning' | 'info'

export interface PlatformDashboardAlert {
  id: string
  severity: PlatformAlertSeverity
  title: string
  detail: string
  href: string
  linkLabel: string
}

export interface AlertCount {
  available: boolean
  count: number | null
}

export interface AiUsageSnapshot {
  available: boolean
  sampleCount: number
  totalTokens: number
  unknownTokenRows: number
  truncated: boolean
  warningThreshold: number | null
}

export interface PlatformDashboardAlertData {
  aiFailures: AlertCount
  automationFailures: AlertCount
  staleQueuedRuns: AlertCount
  staleProcessingRuns: AlertCount
  staleWebhookFailures: AlertCount
  aiUsage: AiUsageSnapshot
}

type CountQueryResult = { count?: number | null; error: { message: string } | null }
type UsageQueryResult = { data: Array<{ total_tokens?: number | null }> | null; error: { message: string } | null }

const UNKNOWN_COUNT: AlertCount = { available: false, count: null }

async function readCount(query: PromiseLike<CountQueryResult>): Promise<AlertCount> {
  try {
    const result = await query
    return result.error || result.count == null
      ? UNKNOWN_COUNT
      : { available: true, count: result.count }
  } catch {
    return UNKNOWN_COUNT
  }
}

function readWarningThreshold(env: Readonly<Record<string, string | undefined>>): number | null {
  const raw = env.AI_USAGE_WARNING_TOKENS?.trim()
  if (!raw || !/^[1-9]\d*$/.test(raw)) return null
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : null
}

async function readAiUsage(
  query: PromiseLike<UsageQueryResult>,
  warningThreshold: number | null,
): Promise<AiUsageSnapshot> {
  try {
    const result = await query
    if (result.error || !result.data) {
      return { available: false, sampleCount: 0, totalTokens: 0, unknownTokenRows: 0, truncated: false, warningThreshold }
    }

    const truncated = result.data.length > 5000
    const rows = result.data.slice(0, 5000)
    let totalTokens = 0
    let unknownTokenRows = 0
    for (const row of rows) {
      const tokens = Number(row.total_tokens)
      if (!Number.isSafeInteger(tokens) || tokens <= 0) {
        unknownTokenRows += 1
      } else {
        totalTokens += tokens
      }
    }

    return {
      available: true,
      sampleCount: rows.length,
      totalTokens,
      unknownTokenRows,
      truncated,
      warningThreshold,
    }
  } catch {
    return { available: false, sampleCount: 0, totalTokens: 0, unknownTokenRows: 0, truncated: false, warningThreshold }
  }
}

function unavailableAlert(id: string, title: string, detail: string, href: string, linkLabel: string): PlatformDashboardAlert {
  return { id, severity: 'warning', title, detail, href, linkLabel }
}

export function buildPlatformDashboardAlerts(data: PlatformDashboardAlertData): PlatformDashboardAlert[] {
  const alerts: PlatformDashboardAlert[] = []
  const aiFailures = data.aiFailures

  if (!aiFailures.available || aiFailures.count == null) {
    alerts.push(unavailableAlert(
      'ai-failures-unavailable',
      'AI failure data unavailable',
      'The request-log query failed; provider health cannot be concluded from this dashboard.',
      '/owner/system',
      'System checks',
    ))
  } else if (aiFailures.count > 0) {
    alerts.push(unavailableAlert(
      'ai-failures',
      'AI request failures recorded',
      `${aiFailures.count} failed provider request(s) were logged in the last 24 hours.`,
      '/owner/usage',
      'Review AI usage',
    ))
  } else {
    alerts.push({
      id: 'ai-failures-clear',
      severity: 'info',
      title: 'No AI request failures recorded',
      detail: 'The request log contains no failed provider calls for the last 24 hours; this is not a live provider connectivity test.',
      href: '/owner/system',
      linkLabel: 'System checks',
    })
  }

  const automationChecks = [
    { key: 'automation-failures', result: data.automationFailures, title: 'Automation runs failed', suffix: 'failed run(s) in the last 24 hours.' },
    { key: 'stale-queued-runs', result: data.staleQueuedRuns, title: 'Automation runs are queued too long', suffix: 'queued run(s) are older than one hour.' },
    { key: 'stale-processing-runs', result: data.staleProcessingRuns, title: 'Automation runs may be stuck', suffix: 'processing run(s) have been claimed for over one hour.' },
  ]

  for (const check of automationChecks) {
    if (!check.result.available || check.result.count == null) {
      alerts.push(unavailableAlert(
        `${check.key}-unavailable`,
        `${check.title} data unavailable`,
        'The automation run query failed; no zero-count assumption was made.',
        '/owner/automations',
        'Review automations',
      ))
    } else if (check.result.count > 0) {
      alerts.push(unavailableAlert(
        check.key,
        check.title,
        `${check.result.count} ${check.suffix}`,
        '/owner/automations',
        'Review automations',
      ))
    }
  }

  const webhooks = data.staleWebhookFailures
  if (!webhooks.available || webhooks.count == null) {
    alerts.push(unavailableAlert(
      'webhook-failures-unavailable',
      'Webhook failure data unavailable',
      'The subscription webhook event query failed; no zero-count assumption was made.',
      '/owner/subscriptions',
      'Review subscriptions',
    ))
  } else if (webhooks.count > 0) {
    alerts.push(unavailableAlert(
      'webhook-failures',
      'Subscription webhook failures need review',
      `${webhooks.count} unprocessed webhook failure(s) are older than 15 minutes.`,
      '/owner/subscriptions',
      'Review subscriptions',
    ))
  }

  const usage = data.aiUsage
  if (!usage.available) {
    alerts.push(unavailableAlert(
      'ai-usage-unavailable',
      'AI usage data unavailable',
      'Provider usage logs could not be read, so token warnings cannot be evaluated. Cost estimates are not available as a trusted substitute.',
      '/owner/usage',
      'Review AI usage',
    ))
  } else if (usage.sampleCount === 0) {
    alerts.push(unavailableAlert(
      'ai-usage-missing',
      'No AI usage logs this month',
      'No provider usage rows were found this month. Token and cost warnings cannot be evaluated; no cost has been inferred.',
      '/owner/usage',
      'Review AI usage',
    ))
  } else if (usage.truncated || usage.unknownTokenRows > 0) {
    const reasons = [
      usage.truncated ? 'more than 5,000 rows were returned' : null,
      usage.unknownTokenRows > 0 ? `${usage.unknownTokenRows} row(s) have no positive token count` : null,
    ].filter(Boolean).join('; ')
    alerts.push(unavailableAlert(
      'ai-usage-incomplete',
      'AI usage coverage is incomplete',
      `${reasons}. ${usage.totalTokens.toLocaleString()} logged tokens are a partial count; no threshold result is asserted.`,
      '/owner/usage',
      'Review AI usage',
    ))
  } else if (usage.warningThreshold == null) {
    alerts.push({
      id: 'ai-usage-threshold-missing',
      severity: 'info',
      title: 'AI usage is tracked; warn-only threshold not configured',
      detail: `${usage.totalTokens.toLocaleString()} provider-reported tokens are logged this month. Set AI_USAGE_WARNING_TOKENS to enable an advisory token warning. USD amounts use placeholder pricing and are not used for alerts.`,
      href: '/owner/usage',
      linkLabel: 'Review AI usage',
    })
  } else if (usage.totalTokens >= usage.warningThreshold) {
    alerts.push(unavailableAlert(
      'ai-usage-threshold',
      'AI token usage warning',
      `${usage.totalTokens.toLocaleString()} logged tokens this month reached the warn-only threshold of ${usage.warningThreshold.toLocaleString()}. Customer replies are never blocked by this warning; USD estimates are excluded because pricing is provisional.`,
      '/owner/usage',
      'Review AI usage',
    ))
  } else {
    alerts.push({
      id: 'ai-usage-within-threshold',
      severity: 'info',
      title: 'AI token usage is below the advisory threshold',
      detail: `${usage.totalTokens.toLocaleString()} logged tokens this month; warn-only threshold ${usage.warningThreshold.toLocaleString()}. USD estimates use placeholder pricing and are not used for alerts.`,
      href: '/owner/usage',
      linkLabel: 'Review AI usage',
    })
  }

  return alerts
}

export async function getPlatformDashboardAlerts(
  admin: SupabaseClient,
  env: Readonly<Record<string, string | undefined>> = process.env,
  now = Date.now(),
): Promise<PlatformDashboardAlert[]> {
  const since24Hours = new Date(now - 24 * 60 * 60 * 1000).toISOString()
  const staleAutomationBefore = new Date(now - 60 * 60 * 1000).toISOString()
  const staleWebhookBefore = new Date(now - 15 * 60 * 1000).toISOString()
  const monthStart = new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1)).toISOString()
  const threshold = readWarningThreshold(env)

  const [aiFailures, automationFailures, staleQueuedRuns, staleProcessingRuns, staleWebhookFailures, usage] = await Promise.all([
    readCount(admin.from('ai_request_logs' as unknown as string).select('id', { count: 'exact', head: true }).eq('status', 'failed').gte('created_at', since24Hours)),
    readCount(admin.from('automation_runs' as unknown as string).select('id', { count: 'exact', head: true }).eq('status', 'failed').gte('created_at', since24Hours)),
    readCount(admin.from('automation_runs' as unknown as string).select('id', { count: 'exact', head: true }).eq('status', 'queued').lt('created_at', staleAutomationBefore)),
    readCount(admin.from('automation_runs' as unknown as string).select('id', { count: 'exact', head: true }).eq('status', 'processing').lt('claimed_at', staleAutomationBefore)),
    readCount(admin.from('platform_subscription_events' as unknown as string).select('id', { count: 'exact', head: true }).eq('processed', false).not('error', 'is', null).lt('created_at', staleWebhookBefore)),
    readAiUsage(
      admin.from('ai_request_logs' as unknown as string).select('total_tokens').gte('created_at', monthStart).limit(5001),
      threshold,
    ),
  ])

  return buildPlatformDashboardAlerts({
    aiFailures,
    automationFailures,
    staleQueuedRuns,
    staleProcessingRuns,
    staleWebhookFailures,
    aiUsage: usage,
  })
}
