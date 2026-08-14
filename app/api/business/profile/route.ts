import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { businessProfileUpdateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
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

    const supabase = await createServerSupabaseClient()

    const [businessRes, profileRes] = await Promise.all([
      supabase.from('businesses').select('id, name, slug, description, logo, status').eq('id', businessId).single(),
      supabase.from('business_profiles').select('*').eq('business_id', businessId).maybeSingle(),
    ])

    if (businessRes.error || !businessRes.data) {
      return NextResponse.json({ error: 'Business not found' }, { status: 404 })
    }

    return NextResponse.json({
      ok: true,
      data: {
        business: businessRes.data,
        profile: profileRes.data ?? null,
      },
    })
  } catch (err) {
    logger.error('Get business profile error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch business profile' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Only owners and admins can manage the business profile' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = businessProfileUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid profile payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const updates: Record<string, unknown> = { business_id: businessId }
    if (input.phone !== undefined) updates.phone = input.phone
    if (input.email !== undefined) updates.email = input.email
    if (input.website !== undefined) updates.website = input.website || null
    if (input.address !== undefined) updates.address = input.address
    if (input.city !== undefined) updates.city = input.city
    if (input.state !== undefined) updates.state = input.state
    if (input.country !== undefined) updates.country = input.country
    if (input.timezone !== undefined) updates.timezone = input.timezone
    if (input.currency !== undefined) updates.currency = input.currency
    if (input.industry !== undefined) updates.industry = input.industry
    if (input.supportEmail !== undefined) updates.support_email = input.supportEmail
    if (input.supportPhone !== undefined) updates.support_phone = input.supportPhone
    if (input.socialLinks !== undefined) updates.social_links = input.socialLinks ?? {}

    const supabase = await createServerSupabaseClient()

    const { data: profile, error } = await supabase
      .from('business_profiles')
      .upsert(updates, { onConflict: 'business_id' })
      .select('*')
      .single()

    if (error || !profile) {
      logger.error('Business profile update failed', { businessId, error: error?.message })
      return NextResponse.json({ error: 'Unable to update business profile' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.profile.updated',
        tableName: 'business_profiles',
        recordId: profile.id,
        newData: { phone: profile.phone, email: profile.email, currency: profile.currency, timezone: profile.timezone },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Business profile updated', data: profile })
  } catch (err) {
    logger.error('Update business profile error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update business profile' }, { status: 500 })
  }
}
