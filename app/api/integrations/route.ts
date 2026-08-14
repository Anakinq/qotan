import { NextResponse } from 'next/server'

import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { getSupabaseAdmin, writeVaultSecret } from '@/lib/integrations/credentials'
import { logger } from '@/lib/logger'
import type { IntegrationProvider } from '@/lib/types/database'

function isProvider(value: unknown): value is IntegrationProvider {
  return value === 'whatsapp' || value === 'paystack'
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const businessId = searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const { data, error } = await getSupabaseAdmin()
      .from('integration_connections')
      .select('provider,status,external_id,phone_number,last_error,connected_at,updated_at')
      .eq('business_id', businessId)

    if (error) {
      logger.error('Failed to load integrations', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to load integrations' }, { status: 500 })
    }

    return NextResponse.json({ connections: data })
  } catch (err) {
    logger.error('Get integrations error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to load integrations' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as {
      provider?: unknown
      businessId?: unknown
      credentials?: Record<string, string>
      externalId?: string
      phoneNumber?: string
    }

    if (typeof body.businessId !== 'string' || !isProvider(body.provider) || !body.credentials) {
      return NextResponse.json({ error: 'businessId, provider, and credentials are required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(body.businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      logger.warn('Unauthorized integration connect attempt', { userId: auth.userId, businessId: body.businessId, role: auth.role })
      return NextResponse.json({ error: 'Only owners and admins can manage integrations' }, { status: 403 })
    }

    const businessId = body.businessId
    const credentialPayload = body.provider === 'whatsapp'
      ? { accessToken: body.credentials.token }
      : { secretKey: body.credentials.secretKey }

    if (!Object.values(credentialPayload).every((value) => typeof value === 'string' && value.length > 0)) {
      return NextResponse.json({ error: 'A credential is required' }, { status: 400 })
    }

    const secretId = await writeVaultSecret(`qotan-${businessId}-${body.provider}`, JSON.stringify(credentialPayload))
    const admin = getSupabaseAdmin()
    const businessSecretColumn = body.provider === 'whatsapp' ? 'whatsapp_token_secret_id' : 'paystack_secret_key_secret_id'

    const { error: businessError } = await admin.from('businesses').update({ [businessSecretColumn]: secretId }).eq('id', businessId)
    if (businessError) throw businessError

    const { error } = await admin.from('integration_connections').upsert({
      business_id: businessId,
      provider: body.provider,
      external_id: body.externalId ?? null,
      phone_number: body.phoneNumber ?? null,
      status: 'connected',
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'business_id,provider' })
    if (error) throw error

    await admin.from('integration_audit_logs').insert({
      business_id: businessId,
      provider: body.provider,
      action: 'credentials_connected',
      actor: auth.userId,
    })

    logger.info('Integration credentials stored', { userId: auth.userId, businessId, provider: body.provider })

    return NextResponse.json({ ok: true, status: 'connected' })
  } catch (err) {
    logger.error('Save integration error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to save integration securely' }, { status: 500 })
  }
}
