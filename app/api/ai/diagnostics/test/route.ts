import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { testProviderConnection } from '@/lib/ai/health'
import { logger } from '@/lib/logger'

export async function POST(request: Request) {
  const url = new URL(request.url)
  const businessId = url.searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const result = await testProviderConnection(process.env)
    logger.info('AI diagnostics test executed', { businessId, ok: result.ok, provider: result.provider })
    return NextResponse.json({ ok: result.ok, data: result }, { status: result.ok ? 200 : 502 })
  } catch (err) {
    logger.error('AI diagnostics test failed', { error: err instanceof Error ? err.message : 'Unknown' })
    return NextResponse.json({ error: 'Test failed' }, { status: 500 })
  }
}
