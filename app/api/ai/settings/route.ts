import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, requireBusinessManagerAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { aiAgentSettingsUpdateSchema } from '@/lib/validation/schemas'
import { DEFAULT_AGENT_SETTINGS } from '@/lib/ai/context'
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

    const { data: settings, error } = await supabase
      .from('ai_agent_settings')
      .select('*')
      .eq('business_id', businessId)
      .maybeSingle()

    if (error) {
      logger.error('AI settings fetch failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch AI settings' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      data: settings
        ? {
            businessId,
            enabled: settings.enabled,
            agentName: settings.agent_name,
            greeting: settings.greeting,
            tone: settings.tone,
            instructions: settings.instructions,
            updatedAt: settings.updated_at,
          }
        : { businessId, ...DEFAULT_AGENT_SETTINGS, updatedAt: null },
    })
  } catch (err) {
    logger.error('Get AI settings error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch AI settings' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = aiAgentSettingsUpdateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid AI settings payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()

    const patch: Record<string, unknown> = {}
    if (parsed.data.enabled !== undefined) patch.enabled = parsed.data.enabled
    if (parsed.data.agentName !== undefined) patch.agent_name = parsed.data.agentName
    if (parsed.data.greeting !== undefined) patch.greeting = parsed.data.greeting
    if (parsed.data.tone !== undefined) patch.tone = parsed.data.tone
    if (parsed.data.instructions !== undefined) patch.instructions = parsed.data.instructions

    const existing = await supabase.from('ai_agent_settings').select('*').eq('business_id', businessId).maybeSingle()

    const row = existing.data
      ? await supabase.from('ai_agent_settings').update(patch).eq('business_id', businessId).select('*').single()
      : await supabase
          .from('ai_agent_settings')
          .insert({
            business_id: businessId,
            enabled: parsed.data.enabled ?? DEFAULT_AGENT_SETTINGS.enabled,
            agent_name: parsed.data.agentName ?? DEFAULT_AGENT_SETTINGS.agentName,
            greeting: parsed.data.greeting ?? DEFAULT_AGENT_SETTINGS.greeting,
            tone: parsed.data.tone ?? DEFAULT_AGENT_SETTINGS.tone,
            instructions: parsed.data.instructions ?? DEFAULT_AGENT_SETTINGS.instructions,
          })
          .select('*')
          .single()

    if (row.error || !row.data) {
      logger.error('AI settings update failed', { businessId, error: row.error?.message })
      return NextResponse.json({ error: 'Unable to update AI settings' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'ai.settings.updated',
        tableName: 'ai_agent_settings',
        recordId: row.data.id,
        oldData: existing.data ? { enabled: existing.data.enabled, agentName: existing.data.agent_name, tone: existing.data.tone } : null,
        newData: { enabled: row.data.enabled, agentName: row.data.agent_name, tone: row.data.tone },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({
      ok: true,
      message: 'AI settings updated',
      data: {
        businessId,
        enabled: row.data.enabled,
        agentName: row.data.agent_name,
        greeting: row.data.greeting,
        tone: row.data.tone,
        instructions: row.data.instructions,
        updatedAt: row.data.updated_at,
      },
    })
  } catch (err) {
    logger.error('Update AI settings error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to update AI settings' }, { status: 500 })
  }
}
