/**
 * Connector API route tests (Phase 5). The auth layer is mocked; every
 * connector service runs real against the in-memory fake of migration 015's
 * schema, so these tests cover auth gating, validation, wiring AND the real
 * service behavior through the HTTP surface.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { dbRef } = vi.hoisted(() => ({
  dbRef: { client: null as null | ReturnType<typeof createFakeConnectorClient>['client'] },
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createAdminSupabaseClient: () => dbRef.client,
  createServerSupabaseClient: () => dbRef.client,
}))
vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: 'owner' }),
  requireBusinessManagerAccess: async () => ({ userId: 'user-1', userEmail: 'owner@qotan.example', role: 'owner' }),
  isProtectedContext: () => true,
}))

import { GET as definitionsGET } from '@/app/api/business/connectors/definitions/route'
import { GET as connectorsGET, POST as connectorsPOST } from '@/app/api/business/connectors/route'
import { PATCH as connectionPATCH, DELETE as connectionDELETE } from '@/app/api/business/connectors/[connectionId]/route'
import { POST as secretsPOST } from '@/app/api/business/connectors/[connectionId]/secrets/route'
import { POST as connectPOST } from '@/app/api/business/connectors/[connectionId]/connect/route'
import { POST as disconnectPOST } from '@/app/api/business/connectors/[connectionId]/disconnect/route'
import { GET as syncGET, POST as syncPOST } from '@/app/api/business/connectors/[connectionId]/sync/route'
import { GET as jobGET } from '@/app/api/business/connectors/[connectionId]/sync/[jobId]/route'
import { createFakeConnectorClient, seedConnection, seedDefinition, seedSyncJob } from '@/tests/helpers/fake-supabase-connectors'

const BUSINESS = 'b-1'
const BASE = 'https://qotan.example.com/api/business/connectors'

function url(path: string, query: Record<string, string> = {}): string {
  const search = new URLSearchParams({ businessId: BUSINESS, ...query }).toString()
  return `${BASE}${path}?${search}`
}

beforeEach(() => {
  dbRef.client = createFakeConnectorClient().client
})

function store() {
  return dbRef.client!.store
}

describe('GET /api/business/connectors/definitions', () => {
  it('returns the connector catalog', async () => {
    seedDefinition(store(), { provider_type: 'csv', display_name: 'CSV Reference', auth_kind: 'none', supported_entities: ['product', 'customer'] })

    const response = await definitionsGET(new Request(url('/definitions')))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.data).toContainEqual(
      expect.objectContaining({ providerType: 'csv', displayName: 'CSV Reference', authKind: 'none', supportedEntities: ['product', 'customer'] }),
    )
  })

  it('requires businessId', async () => {
    const response = await definitionsGET(new Request(`${BASE}/definitions`))
    expect(response.status).toBe(400)
  })
})

describe('GET/POST /api/business/connectors', () => {
  it('lists a business connector connections', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', display_name: 'First', id: 'conn-1' })
    seedConnection(store(), { business_id: 'b-other', connector_type: 'csv', display_name: 'Other', id: 'conn-other' })

    const response = await connectorsGET(new Request(url('')))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((row: { id: string }) => row.id)).toEqual(['conn-1'])
  })

  it('creates a connector connection with a validated body', async () => {
    const response = await connectorsPOST(
      new Request(url(''), { method: 'POST', body: JSON.stringify({ connectorType: 'csv', displayName: 'My Store' }) }),
    )
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.data).toMatchObject({ connectorType: 'csv', displayName: 'My Store', status: 'configuring' })
    expect(store().connectorConnections).toHaveLength(1)
  })

  it('rejects an invalid connector type', async () => {
    const response = await connectorsPOST(
      new Request(url(''), { method: 'POST', body: JSON.stringify({ connectorType: 'nope' }) }),
    )
    expect(response.status).toBe(400)
    expect(store().connectorConnections).toHaveLength(0)
  })
})

describe('PATCH/DELETE /api/business/connectors/[connectionId]', () => {
  it('renames a connection', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    const response = await connectionPATCH(new Request(url('/conn-1', {}), { method: 'PATCH', body: JSON.stringify({ displayName: 'Renamed' }) }), {
      params: Promise.resolve({ connectionId: 'conn-1' }),
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.displayName).toBe('Renamed')
  })

  it('deletes a connection', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    const response = await connectionDELETE(new Request(url('/conn-1', {})), { params: Promise.resolve({ connectionId: 'conn-1' }) })
    expect(response.status).toBe(200)
    expect(store().connectorConnections).toHaveLength(0)
  })

  it('blocks deletion while a job is running', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })
    seedSyncJob(store(), { business_id: BUSINESS, connection_id: 'conn-1', status: 'running', id: 'j-1' })

    const response = await connectionDELETE(new Request(url('/conn-1', {})), { params: Promise.resolve({ connectionId: 'conn-1' }) })
    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.code).toBe('CONNECTOR_DELETE_ACTIVE_JOBS')
  })
})

describe('POST /api/business/connectors/[connectionId]/secrets', () => {
  it('stores credentials and never echoes them', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    const response = await secretsPOST(
      new Request(url('/conn-1/secrets'), { method: 'POST', body: JSON.stringify({ apiKey: 'sk-live-xyz', username: null }) }),
      { params: Promise.resolve({ connectionId: 'conn-1' }) },
    )
    expect(response.status).toBe(200)
    expect(store().connectorConnections[0].auth_secret_id).not.toBeNull()
    const envelope = [...store().secrets.values()][0]
    expect(JSON.parse(envelope)).toEqual({ apiKey: 'sk-live-xyz' })
    expect(JSON.stringify(store().auditLogs)).not.toContain('sk-live-xyz')
  })

  it('rejects an empty credentials payload', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })

    const response = await secretsPOST(new Request(url('/conn-1/secrets'), { method: 'POST', body: JSON.stringify({}) }), {
      params: Promise.resolve({ connectionId: 'conn-1' }),
    })
    expect(response.status).toBe(400)
  })
})

describe('POST connect / disconnect', () => {
  it('connects a configuring connection', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', status: 'configuring' })

    const response = await connectPOST(new Request(url('/conn-1/connect')), { params: Promise.resolve({ connectionId: 'conn-1' }) })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.status).toBe('connected')
  })

  it('disconnects a connected connection', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', status: 'connected' })

    const response = await disconnectPOST(new Request(url('/conn-1/disconnect')), { params: Promise.resolve({ connectionId: 'conn-1' }) })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.status).toBe('disconnected')
  })

  it('rejects an illegal transition', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', status: 'connected' })

    const response = await connectPOST(new Request(url('/conn-1/connect')), { params: Promise.resolve({ connectionId: 'conn-1' }) })
    expect(response.status).toBe(400)
  })
})

describe('sync routes', () => {
  it('lists sync jobs paginated', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })
    seedSyncJob(store(), { business_id: BUSINESS, connection_id: 'conn-1', id: 'j-1', status: 'completed', records_discovered: 2, created_at: '2026-08-01T00:00:00Z' })
    seedSyncJob(store(), { business_id: BUSINESS, connection_id: 'conn-1', id: 'j-2', status: 'completed', records_discovered: 3, created_at: '2026-08-02T00:00:00Z' })

    const response = await syncGET(new Request(url('/conn-1/sync', { page: '1', pageSize: '10' })), {
      params: Promise.resolve({ connectionId: 'conn-1' }),
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data).toHaveLength(2)
    expect(body.data[0]).toMatchObject({ id: 'j-2', recordsDiscovered: 3 })
  })

  it('rejects an invalid page', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1' })
    const response = await syncGET(new Request(url('/conn-1/sync', { page: '0' })), {
      params: Promise.resolve({ connectionId: 'conn-1' }),
    })
    expect(response.status).toBe(400)
  })

  it('runs a preview sync through the HTTP surface', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', status: 'connected' })

    const response = await syncPOST(
      new Request(url('/conn-1/sync'), {
        method: 'POST',
        body: JSON.stringify({
          preview: true,
          source: { format: 'json', text: JSON.stringify([{ entity: 'product', externalRef: 'P1', name: 'Rice', sku: 'R-1', price: 100 }]) },
        }),
      }),
      { params: Promise.resolve({ connectionId: 'conn-1' }) },
    )
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.data.job.preview).toBe(true)
    expect(body.data.job.recordsAccepted).toBe(1)
    expect(store().products).toHaveLength(0)
  })

  it('rejects an oversized sync payload', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', status: 'connected' })

    const response = await syncPOST(
      new Request(url('/conn-1/sync'), { method: 'POST', body: JSON.stringify({ preview: false, source: { format: 'json', text: 'x'.repeat(256 * 1024 + 1) } }) }),
      { params: Promise.resolve({ connectionId: 'conn-1' }) },
    )
    expect(response.status).toBe(400)
  })

  it('returns job detail with records, and 404 for unknown jobs', async () => {
    seedConnection(store(), { business_id: BUSINESS, connector_type: 'csv', id: 'conn-1', status: 'connected' })

    const created = await syncPOST(
      new Request(url('/conn-1/sync'), {
        method: 'POST',
        body: JSON.stringify({
          source: { format: 'json', text: JSON.stringify([{ entity: 'product', externalRef: 'P1', name: 'Rice', sku: 'R-1', price: 100 }]) },
        }),
      }),
      { params: Promise.resolve({ connectionId: 'conn-1' }) },
    )
    expect(created.status).toBe(201)
    const createdBody = await created.json()
    const jobId = createdBody.data.job.id

    const detail = await jobGET(new Request(url(`/conn-1/sync/${jobId}`)), {
      params: Promise.resolve({ connectionId: 'conn-1', jobId }),
    })
    expect(detail.status).toBe(200)
    const detailBody = await detail.json()
    expect(detailBody.data.job).toMatchObject({ id: jobId, status: 'completed' })
    expect(detailBody.data.records).toHaveLength(1)
    expect(detailBody.data.records[0]).toMatchObject({ status: 'accepted', canonicalTargetId: expect.any(String) })
    expect(JSON.stringify(detailBody.data)).not.toContain('P1')

    const missing = await jobGET(new Request(url('/conn-1/sync/nope')), {
      params: Promise.resolve({ connectionId: 'conn-1', jobId: 'nope' }),
    })
    expect(missing.status).toBe(404)
  })
})
