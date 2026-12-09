/**
 * In-memory supabase fake for action-engine tests.
 *
 * Supports the small subset the engine uses:
 *   query:  from(t).select().eq().in().order().limit() -> maybeSingle()/single()/await
 *   insert: from(t).insert(payload).select().single()
 *   update: from(t).update(patch).eq()....select().single()
 *   rpc:    create_order / set_order_status / set_order_notes via a handler
 */

import type { SupabaseClient } from '@supabase/supabase-js'

/** Loosely-typed row so tests can seed literal objects without excess-property friction. */
export type FakeRow = Record<string, any>

export interface FakeDatabase {
  action_requests: FakeRow[]
  [table: string]: FakeRow[]
}

export type RpcHandler = (name: string, args: Record<string, unknown>) => { data: unknown; error: unknown }

type InsertObserver = (table: string, payload: Record<string, unknown>) => void

/**
 * Optional insert interceptor for simulating DB-level failures (e.g. unique
 * constraint violations). Returning non-null short-circuits the insert: the row
 * is NOT stored and the returned {data, error} is handed back to the caller.
 */
export type InsertInterceptor = (
  table: string,
  payload: Record<string, unknown>,
) => { data?: unknown; error?: { code?: string; message: string } } | null

type Filter = { key: string; value: unknown; op: 'eq' | 'in' | 'is' | 'lt' | 'gt' | 'gte' | 'lte' | 'ilike' }

function matches(row: FakeRow, filters: Filter[]): boolean {
  return filters.every((filter) => {
    if (filter.op === 'in') {
      const values = filter.value as unknown[]
      return values.includes(row[filter.key])
    }
    if (filter.op === 'is') return filter.value === null ? row[filter.key] == null : row[filter.key] === filter.value
    if (filter.op === 'lt') return (row[filter.key] as string | number) < (filter.value as string | number)
    if (filter.op === 'gt') return (row[filter.key] as string | number) > (filter.value as string | number)
    if (filter.op === 'gte') return (row[filter.key] as string | number) >= (filter.value as string | number)
    if (filter.op === 'lte') return (row[filter.key] as string | number) <= (filter.value as string | number)
    if (filter.op === 'ilike') {
      const pattern = String(filter.value).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')
      return new RegExp(`^${pattern}$`, 'i').test(String(row[filter.key] ?? ''))
    }
    return row[filter.key] === filter.value
  })
}

export function createFakeSupabase(
  db: FakeDatabase,
  rpcHandler?: RpcHandler,
  onInsert?: InsertObserver,
  insertInterceptor?: InsertInterceptor,
): SupabaseClient {
  let idCounter = 1

  class Chain {
    private mode: 'query' | 'insert' | 'update' = 'query'
    private insertPayload: Record<string, unknown> = {}
    private updatePatch: Record<string, unknown> = {}
    private filters: Filter[] = []
    private orGroups: Filter[][] = []
    private sortKey: string | null = null
    private sortAscending = true
    private limitCount: number | null = null

    constructor(private readonly table: string) {}

    select() {
      return this
    }

    eq(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'eq' })
      return this
    }

    ilike(key: string, value: string) {
      this.filters.push({ key, value, op: 'ilike' })
      return this
    }

    is(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'is' })
      return this
    }

    lt(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'lt' })
      return this
    }

    gt(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'gt' })
      return this
    }

    gte(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'gte' })
      return this
    }

    lte(key: string, value: unknown) {
      this.filters.push({ key, value, op: 'lte' })
      return this
    }

    in(key: string, value: unknown[]) {
      this.filters.push({ key, value, op: 'in' })
      return this
    }

    or(clause: string) {
      const parsed = clause.split(',').flatMap((entry): Filter[] => {
        const match = /^(.*?)\.(eq|in|is|lt|gt|gte|lte)\.(.*)$/.exec(entry.trim())
        if (!match) return []
        const [, key, op, rawValue] = match
        const value = op === 'is' && rawValue === 'null' ? null : rawValue
        return [{ key, op: op as Filter['op'], value }]
      })
      if (parsed.length) this.orGroups.push(parsed)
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

    insert(payload: Record<string, unknown>) {
      const chain = new Chain(this.table)
      chain.mode = 'insert'
      chain.insertPayload = payload
      return chain
    }

    update(patch: Record<string, unknown>) {
      const chain = new Chain(this.table)
      chain.mode = 'update'
      chain.updatePatch = patch
      return chain
    }

    private tableRows(): FakeRow[] {
      return db[this.table] ?? []
    }

    private resolveQuery(): FakeRow[] {
      let rows = this.tableRows().filter((row) => matches(row, this.filters)
        && this.orGroups.every((group) => group.some((filter) => matches(row, [filter]))))
      if (this.sortKey) {
        const key = this.sortKey
        rows = [...rows].sort((a, b) => {
          const av = a[key]
          const bv = b[key]
          if (av == null) return 1
          if (bv == null) return -1
          const cmp = av < bv ? -1 : av > bv ? 1 : 0
          return this.sortAscending ? cmp : -cmp
        })
      }
      if (this.limitCount != null) rows = rows.slice(0, this.limitCount)
      return rows
    }

    private applyInsert(): { data: FakeRow | null; error: { message: string } | null } {
      const intercepted = insertInterceptor?.(this.table, this.insertPayload)
      if (intercepted) {
        return { data: (intercepted.data as FakeRow | null | undefined) ?? null, error: intercepted.error ?? null }
      }
      const now = new Date().toISOString()
      const row: FakeRow = {
        ...this.insertPayload,
        id: this.insertPayload.id ?? `ar-${idCounter++}`,
        status: this.insertPayload.status ?? 'proposed',
        result: this.insertPayload.result ?? null,
        error: this.insertPayload.error ?? null,
        created_at: this.insertPayload.created_at ?? now,
        updated_at: now,
      }
      this.tableRows().push(row)
      onInsert?.(this.table, row)
      return { data: row, error: null }
    }

    private applyUpdate(): { data: FakeRow | null; error: { message: string } | null } {
      const rows = this.tableRows()
      const index = rows.findIndex((row) => matches(row, this.filters))
      if (index === -1) return { data: null, error: null }
      rows[index] = { ...rows[index], ...this.updatePatch, updated_at: new Date().toISOString() }
      return { data: rows[index], error: null }
    }

    async maybeSingle(): Promise<{ data: FakeRow | null; error: { message: string } | null }> {
      if (this.mode === 'insert') return this.applyInsert()
      if (this.mode === 'update') return this.applyUpdate()
      return { data: this.resolveQuery()[0] ?? null, error: null }
    }

    async single(): Promise<{ data: FakeRow | null; error: { message: string } | null }> {
      if (this.mode === 'insert') return this.applyInsert()
      if (this.mode === 'update') return this.applyUpdate()
      return { data: this.resolveQuery()[0] ?? null, error: null }
    }

    then(
      onFulfilled?: ((value: { data: FakeRow[] | FakeRow | null; error: { message: string } | null }) => unknown) | null,
      onRejected?: ((reason: unknown) => unknown) | null,
    ): Promise<unknown> {
      if (this.mode === 'query') {
        const rows = this.resolveQuery()
        return Promise.resolve({ data: rows, error: null, count: rows.length }).then(onFulfilled, onRejected)
      }
      if (this.mode === 'update') {
        return Promise.resolve(this.applyUpdate()).then(onFulfilled, onRejected)
      }
      if (this.mode === 'insert') {
        return Promise.resolve(this.applyInsert()).then(onFulfilled, onRejected)
      }
      return Promise.resolve({ data: null, error: null }).then(onFulfilled, onRejected)
    }
  }

  return {
    from: (table: string) => new Chain(table),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (rpcHandler) return rpcHandler(name, args)
      return { data: { ok: true }, error: null }
    },
  } as unknown as SupabaseClient
}

export function freshDb(): FakeDatabase {
  return { products: [], orders: [], action_requests: [] }
}

export function productRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'p-1',
    business_id: 'b-1',
    name: 'Spicy Suya',
    sku: 'SUYA-01',
    price: 2500,
    currency: 'NGN',
    status: 'active',
    availability: 'available',
    ...overrides,
  }
}

export function orderRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'o-1',
    business_id: 'b-1',
    customer_id: 'c-1',
    order_number: 'QTN-20260701-00001',
    status: 'pending',
    payment_status: 'unpaid',
    total: 5000,
    currency: 'NGN',
    ...overrides,
  }
}
