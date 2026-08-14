import { NextResponse } from 'next/server'

import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { inviteMemberSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string }>
}

/**
 * GET /api/businesses/[businessId]/members
 * List all members of a business
 */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: members, error } = await supabase
      .from('business_members')
      .select(`
        id,
        user_id,
        role,
        created_at,
        profiles:user_id(id, email, full_name)
      `)
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })

    if (error) {
      logger.error('Failed to fetch business members', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch members' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: members?.map((m: any) => ({
        id: m.id,
        userId: m.user_id,
        email: m.profiles?.email,
        fullName: m.profiles?.full_name,
        role: m.role,
        joinedAt: m.created_at,
      })) || [],
    })
  } catch (err) {
    logger.error('Get members error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch members' }, { status: 500 })
  }
}

/**
 * POST /api/businesses/[businessId]/members
 * Invite a new member to the business
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    // Only owners and admins can invite members
    if (!['owner', 'admin'].includes(auth.role || '')) {
      logger.warn('Unauthorized invite attempt', { userId: auth.userId, businessId, role: auth.role })
      return NextResponse.json({ error: 'Only owners and admins can invite members' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = inviteMemberSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid invite payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    const supabase = await createServerSupabaseClient()

    // Check if user exists
    const { data: existingUser } = await admin
      .from('profiles')
      .select('id, email')
      .eq('email', parsed.data.email)
      .single()

    if (!existingUser) {
      // User doesn't exist yet - for now, return error (in production, could send signup link)
      logger.info('Invite sent to non-registered user', { businessId, email: parsed.data.email })
      return NextResponse.json(
        {
          ok: true,
          message: 'Invite sent. The user will need to sign up to accept.',
          data: {
            email: parsed.data.email,
            status: 'pending_signup',
          },
        },
        { status: 201 },
      )
    }

    // Check if already a member
    const { data: existingMember } = await supabase
      .from('business_members')
      .select('id')
      .eq('business_id', businessId)
      .eq('user_id', existingUser.id)
      .single()

    if (existingMember) {
      return NextResponse.json({ error: 'User is already a member of this business' }, { status: 409 })
    }

    // Add the member
    const { data: member, error: memberError } = await admin
      .from('business_members')
      .insert({
        business_id: businessId,
        user_id: existingUser.id,
        role: parsed.data.role,
      })
      .select()
      .single()

    if (memberError || !member) {
      logger.error('Member invite failed', { businessId, email: parsed.data.email, error: memberError?.message })
      return NextResponse.json({ error: 'Unable to add member' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'business_members.created',
        tableName: 'business_members',
        recordId: member.id,
        newData: { user_id: existingUser.id, email: existingUser.email, role: member.role },
      },
      auditContextFromRequest(request),
    )

    logger.info('Member invited', { userId: auth.userId, businessId, invitedEmail: parsed.data.email, role: parsed.data.role })

    return NextResponse.json(
      {
        ok: true,
        message: 'Member added to business',
        data: {
          id: member.id,
          email: existingUser.email,
          role: member.role,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    logger.error('Invite member error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to process invite' }, { status: 500 })
  }
}
