import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess, requireBusinessManagerAccess } from '@/lib/auth/route-protection'
import { mapJobRow, runConnectorSync } from '@/lib/connectors'
import { AppError } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { connectorJobListQuerySchema, connectorSyncSchema } from '@/lib/validation/schemas'

/** Sync history for one connection (member-readable, paginated). */
export async function GET(request: Request, { params }: { params: Promise<{ connectionId: string }> }) {
  try {
    const { connectionId } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const parsed = connectorJobListQuerySchema.safeParse(
      Object.fromEntries(new URL(request.url).searchParams),
    )

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid query', details: parsed.error.flatten() }, { status: 400 })
    }

    const { page, pageSize } = parsed.data
    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    const supabase = await createServerSupabaseClient()
    const { data, error } = await supabase
      .from('connector_sync_jobs')
      .select('*')
      .eq('business_id', businessId)
      .eq('connection_id', connectionId)
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) {
      logger.error('Connector sync job list failed', { businessId, connectionId, error: error.message })
      throw error
    }

    return NextResponse.json({
      ok: true,
      data: ((data as Record<string, unknown>[] | null) ?? []).map((row) => mapJobRow(row)),
    })
  } catch (error) {
    logger.error('List connector sync jobs error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch connector sync jobs' }, { status: 500 })
  }
}

/**
 * Manager-only: run a sync (preview or import) for a connection. The payload
 * is treated as untrusted input and is never persisted beyond sanitized
 * record outcomes.
 */
export async function POST(request: Request, { params }: { params: Promise<{ connectionId: string }> }) {
  try {
    const { connectionId } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessManagerAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const body = await request.json()
    const parsed = connectorSyncSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid sync payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    const result = await runConnectorSync({
      admin,
      businessId,
      connectionId,
      source: parsed.data.source,
      direction: parsed.data.direction,
      preview: parsed.data.preview,
      actor: auth.userId,
    })

    return NextResponse.json({ ok: true, message: 'Connector sync completed', data: result }, { status: 201 })
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.statusCode })
    }
    logger.error('Run connector sync error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to run connector sync' }, { status: 500 })
  }
}
