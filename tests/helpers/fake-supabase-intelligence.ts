/**
 * In-memory supabase fake for Phase 6 intelligence route tests.
 *
 * Supports the query surface the intelligence routes use:
 *   query:  from(t).select(cols?, opts?).eq().is().order().limit().range() -> maybeSingle()/single()/await
 *   insert: from(t).insert(payload).select().single()
 *   update: from(t).update(payload).eq().select().single()
 *   rpc:    get_product_relationships via a handler
 *
 * select() accepts both the array form (['id', { count, head }]) and the
 * two-argument form select('id', { count, head }); relationship columns are
 * ignored and tests seed rows that already carry the nested arrays the routes
 * read. update() mutates the filtered rows in place.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export type FakeRow = Record<string, any>

export interface FakeIntelligenceDb {
  [table: string]: FakeRow[]
}

export type RpcHandler = (name: string, args: Record<string, unknown>) => {
  data: unknown
  error: { code?: string; message: string } | null
}

type Filter = { key: string; value: unknown; op: 'eq' | 'is' }

function matches(row: FakeRow, filters: Filter[]): boolean {
  return filters.every((filter) => {
    if (filter.op === 'is' && filter.value === null) return row[filter.key] == null
    return row[filter.key] === filter.value
  })
}

export function createFakeIntelligenceClient(
  db: FakeIntelligenceDb,
  rpcHandler?: RpcHandler,
): SupabaseClient {
  let counter = 1

  class Chain {
    private mode: 'query' | 'insert' | 'update' = 'query'
    private filters: Filter[] = []
    private sortKey: string | null = null
    private sortAscending = true
    private limitCount: number | null = null
    private rangeBounds: { from: number; to: number } | null = null
    private head = false
    private columns: string[] | null = null
    private insertPayload: Record<string, unknown> = {}
    private updatePayload: Record<string, unknown> = {}

    constructor(private readonly table: string) {}

    select(columns?: string | [string, { count?: string; head?: boolean }], options?: { count?: string; head?: boolean }) {
      if (Array.isArray(columns)) {
        this.head = columns[1]?.head === true
        this.columns = null
      } else if (typeof columns === 'string') {
        this.columns =
          columns.trim() === '*' ? null : columns.split(',').map((col) => col.trim().split(':')[0]).filter(Boolean)
        if (options?.head === true) this.head = true
      }
      return this
    }

    eq(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'eq' })
      return this
    }

    is(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'is' })
      return this
    }

    order(key: string, options?: { ascending?: boolean }) {
      this.sortKey = key
      this.sortAscending = options?.ascending ?? true
      return this
    }

    limit(count: number) {
      this.limitCount = count
      return this
    }

    range(from: number, to: number) {
      this.rangeBounds = { from, to }
      return this
    }

    insert(payload: Record<string, unknown>) {
      const chain = new Chain(this.table)
      chain.mode = 'insert'
      chain.insertPayload = payload
      return chain
    }

    update(payload: Record<string, unknown>) {
      const chain = new Chain(this.table)
      chain.mode = 'update'
      chain.updatePayload = payload
      return chain
    }

    private rows(): FakeRow[] {
      if (!db[this.table]) db[this.table] = []
      return db[this.table]
    }

    private resolveQuery(): FakeRow[] {
      let rows = this.rows().filter((row) => matches(row, this.filters))
      if (this.sortKey) {
        const key = this.sortKey
        rows = [...rows].sort((a, b) => {
          const av = a[key]
          const bv = b[key]
          if (av == null) return 1
          if (bv == null) return -1
          if (this.sortAscending) return av < bv ? -1 : av > bv ? 1 : 0
          return av > bv ? -1 : av < bv ? 1 : 0
        })
      }
      if (this.limitCount != null) rows = rows.slice(0, this.limitCount)
      if (this.rangeBounds) rows = rows.slice(this.rangeBounds.from, this.rangeBounds.to + 1)
      return rows
    }

    private applyInsert(): { data: FakeRow | null; error: null } {
      const now = new Date().toISOString()
      const row: FakeRow = {
        ...this.insertPayload,
        id: this.insertPayload.id ?? `row-${counter++}`,
        created_at: this.insertPayload.created_at ?? now,
        updated_at: this.insertPayload.updated_at ?? now,
      }
      this.rows().push(row)
      return { data: row, error: null }
    }

    private applyUpdate(): { data: FakeRow[]; error: null } {
      const now = new Date().toISOString()
      const rows = this.resolveQuery()
      const updated: FakeRow[] = []
      for (const row of rows) {
        Object.assign(row, this.updatePayload, { updated_at: now })
        updated.push(row)
      }
      return { data: updated, error: null }
    }

    private project(row: FakeRow): FakeRow {
      if (!this.columns) return { ...row }
      const out: FakeRow = {}
      for (const column of this.columns) {
        if (column in row) out[column] = row[column]
      }
      return out
    }

    async maybeSingle(): Promise<{ data: FakeRow | null; error: null }> {
      if (this.mode === 'insert') return this.applyInsert()
      if (this.mode === 'update') {
        const [row] = this.applyUpdate().data
        return { data: row ? this.project(row) : null, error: null }
      }
      const row = this.resolveQuery()[0]
      return { data: row ? this.project(row) : null, error: null }
    }

    async single(): Promise<{ data: FakeRow | null; error: null }> {
      if (this.mode === 'insert') return this.applyInsert()
      if (this.mode === 'update') {
        const [row] = this.applyUpdate().data
        return { data: row ? this.project(row) : null, error: null }
      }
      const row = this.resolveQuery()[0]
      return { data: row ? this.project(row) : null, error: null }
    }

    then(
      onFulfilled?: ((value: { data: unknown; count?: number; error: unknown }) => unknown) | null,
      onRejected?: ((reason: unknown) => unknown) | null,
    ): Promise<unknown> {
      if (this.mode === 'insert') {
        return Promise.resolve(this.applyInsert()).then(onFulfilled, onRejected)
      }
      if (this.mode === 'update') {
        const { data } = this.applyUpdate()
        return Promise.resolve({ data: data.map((row) => this.project(row)), error: null }).then(onFulfilled, onRejected)
      }
      const rows = this.resolveQuery()
      if (this.head) {
        return Promise.resolve({ data: null, count: rows.length, error: null }).then(onFulfilled, onRejected)
      }
      return Promise.resolve({ data: rows.map((row) => this.project(row)), error: null }).then(onFulfilled, onRejected)
    }
  }

  const client = {
    from: (table: string) => new Chain(table),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (rpcHandler) return rpcHandler(name, args)
      return { data: { ok: true }, error: null }
    },
    store: db,
  }

  return client as unknown as SupabaseClient
}

export function freshIntelligenceDb(): FakeIntelligenceDb {
  return {
    products: [],
    product_variants: [],
    product_attributes: [],
    product_media: [],
    customers: [],
    orders: [],
    order_items: [],
    inventory: [],
    audit_logs: [],
    categories: [],
  }
}

export function productRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'p-1',
    business_id: 'b-1',
    name: 'Jollof Rice',
    sku: 'JLR-001',
    price: 3500,
    currency: 'NGN',
    category_id: 'cat-1',
    status: 'active',
    availability: 'available',
    cost_price: 2000,
    ...overrides,
  }
}

export function variantRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'v-1',
    business_id: 'b-1',
    product_id: 'p-1',
    sku: 'JLR-L',
    name: 'Large',
    price: 4500,
    cost_price: 2500,
    options: { size: 'Large' },
    status: 'active',
    ...overrides,
  }
}

export function customerRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'c-1',
    business_id: 'b-1',
    name: 'Ada Obi',
    phone: '+2348000000000',
    email: 'ada@example.com',
    status: 'active',
    ...overrides,
  }
}

export function orderRow(overrides: Record<string, unknown> = {}): FakeRow {
  return {
    id: 'o-1',
    business_id: 'b-1',
    customer_id: 'c-1',
    order_number: 'QTN-ORD-1',
    status: 'completed',
    payment_status: 'paid',
    subtotal: 5000,
    discount: 0,
    total: 5000,
    currency: 'NGN',
    created_at: '2026-07-01T10:00:00.000Z',
    updated_at: '2026-07-01T10:00:00.000Z',
    items: [{ product_id: 'p-1', product_name: 'Jollof Rice', unit_price: 3500, quantity: 1, subtotal: 3500 }],
    ...overrides,
  }
}
