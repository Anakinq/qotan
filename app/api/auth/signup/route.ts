import { NextResponse } from 'next/server'

import { signUpSchema } from '@/lib/validation/schemas'
import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { withCorrelation } from '@/lib/correlation'
import { uniqueBusinessSlug } from '@/lib/slug'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { authRateLimiter } from '@/lib/rate-limit'

function safeCleanup(promise: PromiseLike<unknown>) {
  return Promise.resolve(promise).catch(() => null)
}

function getClientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? request.headers.get('x-real-ip')
    ?? 'unknown'
}

export const POST = withCorrelation(async (request: Request) => {
  try {
    const ip = getClientIp(request)
    const rateLimit = authRateLimiter.check(`signup:${ip}`)
    if (!rateLimit.allowed) {
      logger.warn('Signup rate limited', { ip, retryAfterSeconds: rateLimit.retryAfterSeconds })
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
      )
    }

    const body = await request.json()
    const parsed = signUpSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid signup payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const admin = createAdminSupabaseClient()

    // Create auth user
    const { data: { user }, error: authError } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
    })

    if (authError || !user) {
      logger.warn('Signup failed during auth creation', { email: parsed.data.email, error: authError?.message })
      if (authError?.message?.includes('already registered')) {
        return NextResponse.json({ error: 'Email already registered' }, { status: 409 })
      }
      return NextResponse.json({ error: 'Unable to create account' }, { status: 400 })
    }

    // Create profile
    const { error: profileError } = await admin
      .from('profiles')
      .insert({
        id: user.id,
        email: parsed.data.email,
        full_name: parsed.data.fullName,
      })

    if (profileError) {
      logger.error('Profile creation failed', { userId: user.id, error: profileError.message })
      // Clean up auth user if profile creation fails
      await admin.auth.admin.deleteUser(user.id).catch(() => null)
      return NextResponse.json({ error: 'Failed to create profile' }, { status: 500 })
    }

    const businessName = parsed.data.businessName ?? `${parsed.data.fullName}'s Business`

    // Slug is generated server-side; never trust a client-supplied one at signup.
    const slug = await uniqueBusinessSlug(businessName, admin)

    // Create business
    const { data: business, error: businessError } = await admin
      .from('businesses')
      .insert({
        owner_id: user.id,
        name: businessName,
        slug,
        status: 'active',
      })
      .select()
      .single()

    if (businessError || !business) {
      logger.error('Business creation failed', { userId: user.id, error: businessError?.message })
      await safeCleanup(admin.from('profiles').delete().eq('id', user.id))
      await admin.auth.admin.deleteUser(user.id).catch(() => null)
      return NextResponse.json({ error: 'Failed to create business' }, { status: 500 })
    }

    // Add user as owner
    const { error: memberError } = await admin.from('business_members').insert({
      business_id: business.id,
      user_id: user.id,
      role: 'owner',
    })

    if (memberError) {
      logger.error('Business membership creation failed', { userId: user.id, businessId: business.id, error: memberError.message })
      await safeCleanup(admin.from('businesses').delete().eq('id', business.id))
      await safeCleanup(admin.from('profiles').delete().eq('id', user.id))
      await admin.auth.admin.deleteUser(user.id).catch(() => null)
      return NextResponse.json({ error: 'Failed to set up business membership' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: user.id,
        businessId: business.id,
        action: 'business.created',
        tableName: 'businesses',
        recordId: business.id,
        newData: { name: business.name, slug: business.slug },
      },
      auditContextFromRequest(request),
    )

    logger.info('User signup successful', { userId: user.id, email: user.email, businessId: business.id })

    return NextResponse.json(
      {
        ok: true,
        message: 'Account created successfully. Please check your email to verify.',
        data: {
          user: {
            id: user.id,
            email: user.email,
          },
          business: {
            id: business.id,
            name: business.name,
          },
        },
      },
      { status: 201 },
    )
  } catch (err) {
    logger.error('Signup error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to process signup request' }, { status: 500 })
  }
})
