import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess } from '@/lib/auth/route-protection'
import { mapJobRow, mapRecordRow } from '@/lib/connectors'
import { logger } from '@/lib/logger'

/** Sync job detail + per-record outcomes for a connection (member-readable). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ connectionId: string; jobId: string }> },
) {
  try {
    const { connectionId, jobId } = await params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: jobRow, error: jobError } = await supabase
      .from('connector_sync_jobs')
      .select('*')
      .eq('business_id', businessId)
      .eq('connection_id', connectionId)
      .eq('id', jobId)
      .maybeSingle()

    if (jobError) {
      logger.error('Connector sync job lookup failed', { businessId, connectionId, jobId, error: jobError.message })
      throw jobError
    }

    if (!jobRow) {
      return NextResponse.json({ error: 'Connector sync job not found' }, { status: 404 })
    }

    const { data: recordRows, error: recordsError } = await supabase
      .from('connector_sync_records')
      .select('*')
      .eq('business_id', businessId)
      .eq('sync_job_id', jobId)
      .order('created_at', { ascending: true })

    if (recordsError) {
      logger.error('Connector sync records lookup failed', { businessId, jobId, error: recordsError.message })
      throw recordsError
    }

    return NextResponse.json({
      ok: true,
      data: {
        job: mapJobRow(jobRow as Record<string, unknown>),
        records: ((recordRows as Record<string, unknown>[] | null) ?? []).map((row) => mapRecordRow(row)),
      },
    })
  } catch (error) {
    logger.error('Get connector sync job error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch connector sync job' }, { status: 500 })
  }
}
