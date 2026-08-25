import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireQotanOwner, writePlatformAudit } from '@/lib/platform/auth'

export async function POST(req: Request, { params }: { params: Promise<{ businessId: string }> }) {
  const auth = await requireQotanOwner()
  if (auth instanceof NextResponse) return auth
  const { businessId } = await params
  const admin = createAdminSupabaseClient()
  const { data: biz } = await admin.from('businesses').select('status').eq('id', businessId).maybeSingle()
  if (!biz) return NextResponse.json({ error: 'Business not found' }, { status: 404 })
  const next = biz.status === 'suspended' ? 'active' : 'suspended'
  const { error } = await admin.from('businesses').update({ status: next }).eq('id', businessId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await writePlatformAudit(auth.userId, auth.email, next==='suspended'?'BUSINESS_SUSPENDED':'BUSINESS_REACTIVATED', { targetType:'business', targetId: businessId, businessId, metadata: { from: biz.status, to: next } })
  return NextResponse.json({ ok: true, status: next })
}
