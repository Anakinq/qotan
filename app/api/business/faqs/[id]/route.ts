import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { faqUpdateSchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

interface RouteContext {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = faqUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid FAQ payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const input = parsed.data
    const updates: Record<string, unknown> = {}
    if (input.question !== undefined) updates.question = input.question
    if (input.answer !== undefined) updates.answer = input.answer
    if (input.category !== undefined) updates.category = input.category
    if (input.isActive !== undefined) updates.is_active = input.isActive
    if (input.position !== undefined) updates.position = input.position

    const supabase = await createServerSupabaseClient()

    const { data: faq, error } = await supabase
      .from('business_faqs')
      .update(updates)
      .eq('id', id)
      .eq('business_id', businessId)
      .select('*')
      .single()

    if (error || !faq) {
      logger.error('FAQ update failed', { businessId, faqId: id, error: error?.message })
      return NextResponse.json({ error: 'Unable to update FAQ' }, { status: 500 })
    }

    if (input.isActive === false || input.isActive === true) {
      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: input.isActive ? 'knowledge.faqs.activated' : 'knowledge.faqs.archived',
          tableName: 'business_faqs',
          recordId: faq.id,
          newData: { question: faq.question, is_active: faq.is_active },
        },
        auditContextFromRequest(request),
      )
    }

    return NextResponse.json({ ok: true, message: 'FAQ updated', data: faq })
  } catch (err) {
    logger.error('Update FAQ error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update FAQ' }, { status: 500 })
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Only owners and admins can delete FAQs' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()

    const { data: before } = await supabase
      .from('business_faqs')
      .select('id, question')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!before) {
      return NextResponse.json({ error: 'FAQ not found' }, { status: 404 })
    }

    const { error } = await supabase
      .from('business_faqs')
      .delete()
      .eq('id', id)
      .eq('business_id', businessId)

    if (error) {
      logger.error('FAQ delete failed', { businessId, faqId: id, error: error.message })
      return NextResponse.json({ error: 'Unable to delete FAQ' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.faqs.deleted',
        tableName: 'business_faqs',
        recordId: id,
        oldData: { question: before.question },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'FAQ deleted' })
  } catch (err) {
    logger.error('Delete FAQ error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete FAQ' }, { status: 500 })
  }
}
