import { NextResponse } from 'next/server'

import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { AUTOMATION_STATUSES } from '@/lib/automation/constants'
import { findRuleById, updateRule } from '@/lib/automation/store'
import { transitionAutomationStatus } from '@/lib/automation/lifecycle'
import { validateUpdateAutomation } from '@/lib/automation/validation'
import { AppError } from '@/lib/errors'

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
    const rule = await findRuleById(supabase, businessId, id)

    if (!rule) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, data: rule })
  } catch (error) {
    logger.error('Automation get error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessManagerAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const body = await request.json()
    const admin = createAdminSupabaseClient()

    // Lifecycle transition via `transition` field
    if (body.transition && AUTOMATION_STATUSES.includes(body.transition)) {
      await transitionAutomationStatus(
        admin,
        businessId,
        id,
        body.transition,
        auth.userId,
        { rejectionReason: body.rejectionReason },
      )

      await writeAuditLog({
        userId: auth.userId,
        businessId,
        action: `automation.${body.transition}`,
        tableName: 'automation_rules',
        recordId: id,
        newData: { status: body.transition },
      }, auditContextFromRequest(request))

      return NextResponse.json({ ok: true })
    }

    // Field updates
    const parsed = validateUpdateAutomation(body)
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 })
    }

    // Only allow field edits in draft or pending_approval
    const rule = await findRuleById(admin, businessId, id)
    if (!rule) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }
    if (rule.status !== 'draft' && rule.status !== 'pending_approval') {
      return NextResponse.json({ error: 'Cannot edit automation in current state' }, { status: 422 })
    }

    const updates: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) updates.name = parsed.data.name
    if (parsed.data.description !== undefined) updates.description = parsed.data.description
    if (parsed.data.triggerType !== undefined) updates.trigger_type = parsed.data.triggerType
    if (parsed.data.conditions !== undefined) updates.conditions = JSON.stringify(parsed.data.conditions)
    if (parsed.data.actions !== undefined) updates.actions = JSON.stringify(parsed.data.actions)
    if (parsed.data.schedule !== undefined) updates.schedule = parsed.data.schedule ? JSON.stringify(parsed.data.schedule) : null
    updates.updated_by = auth.userId

    if (Object.keys(updates).length === 1) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 })
    }

    await updateRule(admin, businessId, id, updates)

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'automation.updated',
      tableName: 'automation_rules',
      recordId: id,
      newData: updates,
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Automation update error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessManagerAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const admin = createAdminSupabaseClient()

    // Archive via lifecycle transition (soft delete)
    await transitionAutomationStatus(admin, businessId, id, 'archived', auth.userId)

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'automation.archived',
      tableName: 'automation_rules',
      recordId: id,
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Automation archive error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
