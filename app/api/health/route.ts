import { NextResponse } from 'next/server'

import { getServerSupabaseConfig } from '@/lib/env'
import { withCorrelation } from '@/lib/correlation'
import { createClient } from '@supabase/supabase-js'

/**
 * Lightweight health check. Pings Supabase with a trivial query and returns
 * degraded/unhealthy when the database is unreachable. Credentials are never
 * exposed in the response.
 */
export const GET = withCorrelation(async () => {
  let dbOk = false

  try {
    const { url, serviceRoleKey } = getServerSupabaseConfig()
    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { error } = await admin.from('businesses').select('id').limit(1).maybeSingle()
    dbOk = !error
  } catch {
    dbOk = false
  }

  const status = dbOk ? 'healthy' : 'unhealthy'

  return NextResponse.json(
    {
      ok: dbOk,
      status,
      app: 'qotan',
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV ?? 'development',
      multiTenantReady: true,
    },
    { status: dbOk ? 200 : 503 },
  )
})
