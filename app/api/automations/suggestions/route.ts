import { NextResponse } from 'next/server'

import { requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'
import { generateAutomationSuggestions } from '@/lib/automation/suggestions'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessManagerAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const admin = createAdminSupabaseClient()
    const suggestions = await generateAutomationSuggestions(admin, businessId)

    return NextResponse.json({ ok: true, data: suggestions })
  } catch (error) {
    logger.error('Automation suggestions error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Failed to generate suggestions' }, { status: 500 })
  }
}
