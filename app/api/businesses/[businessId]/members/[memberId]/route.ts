import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { updateMemberRoleSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ businessId: string; memberId: string }>
}

/**
 * PATCH /api/businesses/[businessId]/members/[memberId]
 * Update a member's role
 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { businessId, memberId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    // Only owners can change roles
    if (auth.role !== 'owner') {
      logger.warn('Unauthorized role change attempt', { userId: auth.userId, businessId, role: auth.role })
      return NextResponse.json({ error: 'Only owners can change member roles' }, { status: 403 })
    }

    const body = await request.json()
    const parsed = updateMemberRoleSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid role payload', details: parsed.error.flatten() }, { status: 400 })
    }

    // Ownership is assigned when the business is created; it cannot be granted
    // through the members API (also enforced by the RLS with-check policy).
    if (parsed.data.role === 'owner') {
      return NextResponse.json({ error: 'Ownership can only be assigned when the business is created' }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    // Verify the member belongs to this business
    const { data: member, error: memberError } = await supabase
      .from('business_members')
      .select('user_id, role')
      .eq('id', memberId)
      .eq('business_id', businessId)
      .single()

    if (memberError || !member) {
      logger.warn('Member not found', { businessId, memberId })
      return NextResponse.json({ error: 'Member not found' }, { status: 404 })
    }

    // Prevent demoting the last owner (new role can never be "owner" here;
    // ownership is only ever granted at business creation).
    if (member.role === 'owner') {
      const { count: ownerCount } = await supabase
        .from('business_members')
        .select('id', { count: 'exact', head: true })
        .eq('business_id', businessId)
        .eq('role', 'owner')

      if (ownerCount === 1) {
        logger.warn('Cannot demote last owner', { businessId })
        return NextResponse.json({ error: 'Cannot demote the last owner' }, { status: 400 })
      }
    }

    // Update the role
    const { error: updateError } = await supabase
      .from('business_members')
      .update({ role: parsed.data.role })
      .eq('id', memberId)

    if (updateError) {
      logger.error('Role update failed', { businessId, memberId, error: updateError.message })
      return NextResponse.json({ error: 'Unable to update member role' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'business_members.updated',
        tableName: 'business_members',
        recordId: memberId,
        oldData: { user_id: member.user_id, role: member.role },
        newData: { user_id: member.user_id, role: parsed.data.role },
      },
      auditContextFromRequest(request),
    )

    logger.info('Member role updated', { userId: auth.userId, businessId, memberId, newRole: parsed.data.role })

    return NextResponse.json({
      ok: true,
      message: 'Member role updated successfully',
      data: {
        id: memberId,
        role: parsed.data.role,
      },
    })
  } catch (err) {
    logger.error('Update member role error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update member' }, { status: 500 })
  }
}

/**
 * DELETE /api/businesses/[businessId]/members/[memberId]
 * Remove a member from the business
 */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const { businessId, memberId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    // Only owners can remove members
    if (auth.role !== 'owner') {
      logger.warn('Unauthorized member removal attempt', { userId: auth.userId, businessId, role: auth.role })
      return NextResponse.json({ error: 'Only owners can remove members' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()

    // Verify the member belongs to this business
    const { data: member, error: memberError } = await supabase
      .from('business_members')
      .select('user_id, role')
      .eq('id', memberId)
      .eq('business_id', businessId)
      .single()

    if (memberError || !member) {
      logger.warn('Member not found', { businessId, memberId })
      return NextResponse.json({ error: 'Member not found' }, { status: 404 })
    }

    // Prevent removing the last owner
    if (member.role === 'owner') {
      const { count: ownerCount } = await supabase
        .from('business_members')
        .select('id', { count: 'exact', head: true })
        .eq('business_id', businessId)
        .eq('role', 'owner')

      if (ownerCount === 1) {
        logger.warn('Cannot remove last owner', { businessId })
        return NextResponse.json({ error: 'Cannot remove the last owner' }, { status: 400 })
      }
    }

    // Cannot remove yourself
    if (member.user_id === auth.userId) {
      logger.warn('Member tried to remove themselves', { userId: auth.userId, businessId })
      return NextResponse.json({ error: 'Cannot remove yourself. Transfer ownership first or ask another owner.' }, { status: 400 })
    }

    // Remove the member
    const { error: deleteError } = await supabase.from('business_members').delete().eq('id', memberId)

    if (deleteError) {
      logger.error('Member removal failed', { businessId, memberId, error: deleteError.message })
      return NextResponse.json({ error: 'Unable to remove member' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'business_members.deleted',
        tableName: 'business_members',
        recordId: memberId,
        oldData: { user_id: member.user_id, role: member.role },
      },
      auditContextFromRequest(_request),
    )

    logger.info('Member removed', { userId: auth.userId, businessId, removedUserId: member.user_id })

    return NextResponse.json({
      ok: true,
      message: 'Member removed successfully',
    })
  } catch (err) {
    logger.error('Remove member error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to remove member' }, { status: 500 })
  }
}
