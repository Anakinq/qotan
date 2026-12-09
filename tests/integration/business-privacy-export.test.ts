import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireBusinessAccess: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  writeAuditLog: vi.fn(),
}))

vi.mock('@/lib/auth/route-protection', () => ({
  requireBusinessAccess: mocks.requireBusinessAccess,
  isProtectedContext: (value: unknown) =>
    Boolean(value && typeof value === 'object' && 'userId' in value && 'userEmail' in value),
}))

vi.mock('@/lib/auth/supabase-server', () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
}))

vi.mock('@/lib/audit', () => ({
  auditContextFromRequest: () => ({}),
  writeAuditLog: mocks.writeAuditLog,
}))

import { GET } from '@/app/api/businesses/[businessId]/privacy/export/route'

const BUSINESS_ID = 'business-a'

function makeClient(records: Record<string, Record<string, unknown>[]>) {
  const queries: Array<{ table: string; columns: string; filters: Record<string, unknown> }> = []

  return {
    queries,
    client: {
      from(table: string) {
        const query = { table, columns: '', filters: {} as Record<string, unknown> }
        queries.push(query)

        const builder = {
          select(columns: string) {
            query.columns = columns
            return builder
          },
          eq(column: string, value: unknown) {
            query.filters[column] = value
            return builder
          },
          range(start: number, end: number) {
            const rows = (records[table] ?? [])
              .filter((row) => Object.entries(query.filters).every(([key, value]) => row[key] === value))
              .map((row) => Object.fromEntries(
                query.columns.split(',').map((column) => column.trim()).filter((column) => column in row).map((column) => [column, row[column]]),
              ))
            return Promise.resolve({ data: rows.slice(start, end + 1), error: null })
          },
          maybeSingle() {
            const row = (records[table] ?? []).find((candidate) =>
              Object.entries(query.filters).every(([key, value]) => candidate[key] === value),
            )
            const selected = row
              ? Object.fromEntries(
                query.columns.split(',').map((column) => column.trim()).filter((column) => column in row).map((column) => [column, row[column]]),
              )
              : null
            return Promise.resolve({ data: selected, error: null })
          },
        }

        return builder
      },
    },
  }
}

function routeContext(businessId = BUSINESS_ID) {
  return { params: Promise.resolve({ businessId }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireBusinessAccess.mockResolvedValue({
    userId: 'owner-a',
    userEmail: 'owner@example.test',
    role: 'owner',
  })
})

describe('GET /api/businesses/[businessId]/privacy/export', () => {
  it('requires an authenticated business owner before reading or exporting data', async () => {
    mocks.requireBusinessAccess.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))

    const response = await GET(new Request('https://qotan.example/api/businesses/business-a/privacy/export'), routeContext())

    expect(response.status).toBe(403)
    expect(mocks.createServerSupabaseClient).not.toHaveBeenCalled()
    expect(mocks.writeAuditLog).not.toHaveBeenCalled()
  })

  it('denies non-owner members even when they belong to the requested business', async () => {
    mocks.requireBusinessAccess.mockResolvedValue({
      userId: 'staff-a',
      userEmail: 'staff@example.test',
      role: 'staff',
    })

    const response = await GET(new Request('https://qotan.example/api/businesses/business-a/privacy/export'), routeContext())

    expect(response.status).toBe(403)
    expect(mocks.createServerSupabaseClient).not.toHaveBeenCalled()
  })

  it('exports selected business data only, excludes secret fields, and audits the export', async () => {
    const fake = makeClient({
      businesses: [
        { id: BUSINESS_ID, name: 'Workspace A', slug: 'workspace-a', owner_id: 'owner-a', status: 'active', created_at: '2026-01-01', logo: 'https://storage.example/signed?token=private', access_token: 'do-not-export' },
        { id: 'business-b', name: 'Workspace B', slug: 'workspace-b', owner_id: 'owner-b', status: 'active' },
      ],
      products: [
        { id: 'product-a', business_id: BUSINESS_ID, name: 'Product A', images: ['https://storage.example/image?signature=private'] },
      ],
      customers: [
        { id: 'customer-a', business_id: BUSINESS_ID, name: 'A Customer', email: 'a@example.test', phone: '123', status: 'active', api_key: 'do-not-export' },
        { id: 'customer-b', business_id: 'business-b', name: 'Other Customer', email: 'b@example.test', phone: '456', status: 'active' },
      ],
      payments: [
        { id: 'payment-a', business_id: BUSINESS_ID, order_id: 'order-a', amount: 25, currency: 'NGN', status: 'successful', provider_reference: 'private-provider-reference' },
      ],
    })
    mocks.createServerSupabaseClient.mockResolvedValue(fake.client)

    const response = await GET(new Request('https://qotan.example/api/businesses/business-a/privacy/export'), routeContext())

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('content-disposition')).toContain('qotan-business-export-business-a.json')
    const body = await response.json()

    expect(body.business).toMatchObject({ id: BUSINESS_ID, name: 'Workspace A' })
    expect(body.data.customers).toEqual([
      expect.objectContaining({ id: 'customer-a', name: 'A Customer', email: 'a@example.test' }),
    ])
    expect(body.data.payments).toEqual([
      expect.objectContaining({ id: 'payment-a', amount: 25, status: 'successful' }),
    ])
    expect(JSON.stringify(body)).not.toContain('business-b')
    expect(JSON.stringify(body)).not.toContain('do-not-export')
    expect(JSON.stringify(body)).not.toContain('private-provider-reference')
    expect(JSON.stringify(body)).not.toContain('signed?token=private')
    expect(JSON.stringify(body)).not.toContain('signature=private')
    expect(fake.queries.filter((query) => query.table !== 'businesses').every(
      (query) => query.filters.business_id === BUSINESS_ID,
    )).toBe(true)
    expect(fake.queries.find((query) => query.table === 'businesses')?.filters.id).toBe(BUSINESS_ID)
    expect(mocks.writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'business.data_exported', businessId: BUSINESS_ID }),
      {},
    )
  })
})
