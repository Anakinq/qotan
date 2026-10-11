import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { getRecentDiagnostics, getDiagnosticsStats } from '@/lib/ai/diagnostics'
import { getRuntimeConfig } from '@/lib/ai/health'
import { validateAiConfig } from '@/lib/ai/safety'
import { logger } from '@/lib/logger'

// GET /api/ai/diagnostics?businessId=xxx  — recent requests + stats + runtime config
export async function GET(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const recent = getRecentDiagnostics(50)
    // Filter to requested business (store is process-local, may contain multiple)
    const filtered = recent.filter(r => r.businessId === businessId)
    const stats = getDiagnosticsStats()
    // Filtered stats for this business
    const businessRecords = recent.filter(r => r.businessId === businessId)
    const filteredStats = businessRecords.length > 0 ? {
      total: businessRecords.length,
      successful: businessRecords.filter(r => r.status === 'success').length,
      failed: businessRecords.filter(r => r.status === 'failed').length,
      timeouts: businessRecords.filter(r => r.errorCode === 'AI_TIMEOUT' || r.errorCode === 'timeout').length,
      deterministic: businessRecords.filter(r => r.route === 'deterministic').length,
      ai: businessRecords.filter(r => r.route === 'ai').length,
    } : { total: 0, successful: 0, failed: 0, timeouts: 0, deterministic: 0, ai: 0 }

    const config = getRuntimeConfig(process.env)
    const safety = validateAiConfig(process.env)

    return NextResponse.json({
      ok: true,
      data: {
        stats: filteredStats,
        globalStats: stats,
        recent: filtered,
        config,
        safety,
      },
    })
  } catch (err) {
    logger.error('AI diagnostics fetch failed', { error: err instanceof Error ? err.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to fetch diagnostics' }, { status: 500 })
  }
}
