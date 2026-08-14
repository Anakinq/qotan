import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { knowledgeSearchSchema } from '@/lib/validation/schemas'
import { searchBusinessKnowledge } from '@/lib/knowledge/search'
import { logger } from '@/lib/logger'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const query = knowledgeSearchSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const results = await searchBusinessKnowledge(supabase, {
      businessId,
      query: query.data.query,
      limit: query.data.limit,
    })

    return NextResponse.json({ ok: true, data: results })
  } catch (err) {
    logger.error('Knowledge search error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to search knowledge base' }, { status: 500 })
  }
}
