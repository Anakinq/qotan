import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { listRuns } from '@/lib/automation/store'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const supabase = await createServerSupabaseClient()
    const status = searchParams.get('status') ?? undefined
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') ?? '25', 10)))

    const { runs, total } = await listRuns(supabase, businessId, id, { status, page, pageSize })

    return NextResponse.json({
      ok: true,
      data: runs,
      total,
      page,
      pageSize,
    })
  } catch (error) {
    logger.error('Automation runs list error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
