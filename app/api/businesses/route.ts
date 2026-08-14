import { NextResponse } from 'next/server'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { businessSchema } from '@/lib/validation/schemas'
import { requireAuth, isProtectedContext } from '@/lib/auth/route-protection'
import { getUserBusinesses } from '@/lib/auth/tenant'
import { uniqueBusinessSlug } from '@/lib/slug'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

export async function GET() {
  try {
    const auth = await requireAuth()

    if (!isProtectedContext(auth)) {
      return auth
    }

    const businesses = await getUserBusinesses(auth.userId)

    return NextResponse.json({
      ok: true,
      data: businesses,
    })
  } catch (err) {
    logger.error('Get businesses error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch businesses' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth()

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = businessSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid business payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    // Slug is optional from the client; generate a unique one server-side.
    const slug = parsed.data.slug ?? (await uniqueBusinessSlug(parsed.data.name, admin))

    const { data: business, error: businessError } = await admin
      .from('businesses')
      .insert({
        name: parsed.data.name,
        slug,
        description: parsed.data.description ?? null,
        owner_id: auth.userId,
        status: 'active',
      })
      .select()
      .single()

    if (businessError || !business) {
      logger.error('Business creation failed', { userId: auth.userId, error: businessError?.message })
      return NextResponse.json({ error: 'Unable to create business' }, { status: 500 })
    }

    const { error: memberError } = await admin.from('business_members').insert({
      business_id: business.id,
      user_id: auth.userId,
      role: 'owner',
    })

    if (memberError) {
      logger.error('Business membership creation failed', { userId: auth.userId, businessId: business.id, error: memberError.message })
      return NextResponse.json({ error: 'Failed to set up business membership' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId: business.id,
        action: 'business.created',
        tableName: 'businesses',
        recordId: business.id,
        newData: { name: business.name, slug: business.slug },
      },
      auditContextFromRequest(request),
    )

    logger.info('Business created successfully', { userId: auth.userId, businessId: business.id, name: business.name })

    return NextResponse.json(
      {
        ok: true,
        message: 'Business created successfully',
        data: {
          ...business,
          role: 'owner',
        },
      },
      { status: 201 },
    )
  } catch (err) {
    logger.error('Create business error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to process business request' }, { status: 500 })
  }
}
