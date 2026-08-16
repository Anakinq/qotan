import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess } from '@/lib/auth/route-protection'
import { logger } from '@/lib/logger'

import type { ConnectorDefinition } from '@/lib/connectors'

function mapDefinitionRow(row: Record<string, unknown>): ConnectorDefinition {
  const rawEntities = Array.isArray(row.supported_entities) ? (row.supported_entities as unknown[]) : []
  return {
    providerType: row.provider_type as string,
    displayName: row.display_name as string,
    description: (row.description as string | null) ?? null,
    authKind: row.auth_kind as ConnectorDefinition['authKind'],
    supportedEntities: rawEntities as ConnectorDefinition['supportedEntities'],
    isActive: Boolean(row.is_active),
  }
}

/**
 * Connector catalog — the known connector types. Read-only, member-scoped
 * (the table itself is readable by any authenticated session).
 */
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
    const { data, error } = await supabase
      .from('connector_definitions')
      .select('*')
      .order('provider_type', { ascending: true })

    if (error) {
      logger.error('Connector definitions list failed', { businessId, error: error.message })
      throw error
    }

    return NextResponse.json({
      ok: true,
      data: ((data as Record<string, unknown>[] | null) ?? []).map(mapDefinitionRow),
    })
  } catch (error) {
    logger.error('List connector definitions error', { error: error instanceof Error ? error.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch connector definitions' }, { status: 500 })
  }
}
