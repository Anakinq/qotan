import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

/**
 * GET /api/business/go-live-checklist?businessId=xxx
 * Returns the go-live checklist status for a business.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const { searchParams } = new URL(request.url)
    const businessId = searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    // Verify the user has access to this business
    const auth = await requireBusinessAccess(businessId)
    if (auth instanceof NextResponse) {
      return auth
    }

    const admin = createAdminSupabaseClient()

    // Check 1: Messaging channel connected (telegram or whatsapp)
    const { data: channels, error: channelsError } = await admin
      .from('channel_connections')
      .select('id, channel')
      .eq('business_id', businessId)
      .in('channel', ['telegram', 'whatsapp', 'whapi'])
      .eq('status', 'connected')

    const channelConnected = !channelsError && (channels?.length ?? 0) > 0

    // Check 2: At least one knowledge item taught
    const { count: knowledgeCount, error: knowledgeError } = await admin
      .from('business_faqs')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)

    const knowledgeTaught = !knowledgeError && (knowledgeCount ?? 0) > 0

    // Check 3: AI responded successfully (at least one assistant message)
    const { count: aiMessagesCount, error: aiError } = await admin
      .from('ai_messages')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('role', 'assistant')

    const aiResponded = !aiError && (aiMessagesCount ?? 0) > 0

    // Check 4: Products catalog has items
    const { count: productsCount, error: productsError } = await admin
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .eq('status', 'active')

    const productsExist = !productsError && (productsCount ?? 0) > 0

    const checks = [
      { id: 'channel', label: 'Messaging channel connected', passed: channelConnected },
      { id: 'knowledge', label: 'At least one knowledge item taught', passed: knowledgeTaught },
      { id: 'ai_test', label: 'AI responded successfully', passed: aiResponded },
      { id: 'products', label: 'Products catalog has items', passed: productsExist },
    ]

    const allPassed = checks.every(c => c.passed)

    return NextResponse.json({
      ok: true,
      data: {
        allPassed,
        checks,
      },
    })
  } catch (err) {
    logger.error('Go-live checklist error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch go-live checklist' }, { status: 500 })
  }
}