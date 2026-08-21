import { NextResponse } from 'next/server'

import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient, createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { writeAuditLog, auditContextFromRequest } from '@/lib/audit'
import { logger } from '@/lib/logger'
import { AUTOMATION_STATUSES, TRIGGER_TYPES } from '@/lib/automation/constants'
import { listRules, createRule } from '@/lib/automation/store'
import { validateCreateAutomation } from '@/lib/automation/validation'
import type { TriggerType, AutomationCondition, AutomationAction } from '@/lib/automation/types'
import { AppError } from '@/lib/errors'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const supabase = await createServerSupabaseClient()
    const status = searchParams.get('status') ?? undefined
    const triggerType = searchParams.get('triggerType') ?? undefined
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') ?? '25', 10)))

    const { rules, total } = await listRules(supabase, businessId, { status, triggerType, page, pageSize })

    return NextResponse.json({
      ok: true,
      data: rules,
      total,
      page,
      pageSize,
    })
  } catch (error) {
    logger.error('Automation list error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const { searchParams } = new URL(request.url)
  const businessId = searchParams.get('businessId')

  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessManagerAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const body = await request.json()
    const parsed = validateCreateAutomation(body)

    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    const rule = await createRule(admin, {
      business_id: businessId,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      trigger_type: parsed.data.triggerType as TriggerType,
      conditions: parsed.data.conditions as AutomationCondition[],
      actions: parsed.data.actions as AutomationAction[],
      schedule: parsed.data.schedule,
      created_by: auth.userId,
    })

    await writeAuditLog({
      userId: auth.userId,
      businessId,
      action: 'automation.created',
      tableName: 'automation_rules',
      recordId: rule.id,
      newData: { name: rule.name, trigger_type: rule.trigger_type },
    }, auditContextFromRequest(request))

    return NextResponse.json({ ok: true, data: { id: rule.id } }, { status: 201 })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Automation create error', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
