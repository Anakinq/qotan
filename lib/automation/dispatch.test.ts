import { describe, expect, it } from 'vitest'

import { dispatchTriggerEvent } from './dispatch'

// ---------------------------------------------------------------------------
// Minimal fake Supabase client for automation tests
// ---------------------------------------------------------------------------

interface FakeTable {
  [key: string]: unknown[]
}

/** Chain returned by insert() — supports .select().maybeSingle() */
class InsertChain {
  constructor(private readonly row: Record<string, unknown>) {}

  select(_cols?: string) {
    return this
  }

  single() {
    return { data: this.row, error: null }
  }

  maybeSingle() {
    return { data: this.row, error: null }
  }

  then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve({ data: this.row, error: null }).then(onfulfilled, onrejected)
  }
}

class FakeChain {
  constructor(
    private readonly db: FakeTable,
    private readonly table: string,
    private readonly filters: Array<{ col: string; op: string; val: unknown }> = [],
    private readonly selectCols: string | null = null,
    private readonly orderBy: { col: string; asc: boolean } | null = null,
    private readonly limitCount: number | null = null,
  ) {}

  // Make the chain thenable so `await chain` executes the query
  then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this._execute().then(onfulfilled, onrejected)
  }

  eq(col: string, val: unknown) {
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'eq', val }], this.selectCols, this.orderBy, this.limitCount)
  }

  is(col: string, val: unknown) {
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'is', val }], this.selectCols, this.orderBy, this.limitCount)
  }

  not(col: string, op: string, val: unknown) {
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'not', val }], this.selectCols, this.orderBy, this.limitCount)
  }

  lte(col: string, val: unknown) {
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'lte', val }], this.selectCols, this.orderBy, this.limitCount)
  }

  select(cols?: string) {
    return new FakeChain(this.db, this.table, this.filters, cols ?? '*', this.orderBy, this.limitCount)
  }

  order(col: string, opts: { ascending: boolean }) {
    return new FakeChain(this.db, this.table, this.filters, this.selectCols, { col, asc: opts.ascending }, this.limitCount)
  }

  limit(n: number) {
    return new FakeChain(this.db, this.table, this.filters, this.selectCols, this.orderBy, n)
  }

  single() {
    return this._execute().then((result) => {
      if (result.error) return result
      const rows = result.data as unknown[]
      return { data: rows[0] ?? null, error: null }
    })
  }

  maybeSingle() {
    return this.single()
  }

  insert(row: unknown) {
    const table = this.db[this.table] ?? []
    this.db[this.table] = table
    const record = { id: `auto-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...row as Record<string, unknown> }
    table.push(record)
    // Return a chain so the caller can do .insert({...}).select('id').maybeSingle()
    return new InsertChain(record)
  }

  update(patch: Record<string, unknown>) {
    const table = this.db[this.table] ?? []
    for (const row of table) {
      const r = row as Record<string, unknown>
      const matches = this.filters.every((f) => {
        if (f.op === 'eq') return r[f.col] === f.val
        return true
      })
      if (matches) {
        Object.assign(r, patch)
        break
      }
    }
    // Return a chain so the caller can do .update({...}).eq(...).eq(...)
    return new FakeChain(this.db, this.table, this.filters, this.selectCols, this.orderBy, this.limitCount)
  }

  rpc(_name: string, _args: Record<string, unknown>) {
    return { single: () => ({ data: null, error: { message: 'rpc not implemented', code: 'PGRST000' } }), data: null, error: null }
  }

  private async _execute() {
    let rows = (this.db[this.table] ?? []) as Record<string, unknown>[]
    for (const f of this.filters) {
      if (f.op === 'eq') rows = rows.filter((r) => r[f.col] === f.val)
      else if (f.op === 'is') rows = rows.filter((r) => r[f.col] === f.val)
      else if (f.op === 'lte') rows = rows.filter((r) => String(r[f.col] ?? '') <= String(f.val))
    }
    if (this.orderBy) {
      const { col, asc } = this.orderBy
      rows.sort((a, b) => {
        const av = String(a[col] ?? '')
        const bv = String(b[col] ?? '')
        return asc ? av.localeCompare(bv) : bv.localeCompare(av)
      })
    }
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount)
    return { data: rows, error: null }
  }
}

function createFakeSupabase(db: FakeTable) {
  if (!db.businesses) {
    const businessIds = new Set(
      Object.values(db).flatMap((rows) =>
        rows.map((row) => (row as Record<string, unknown>).business_id).filter((id): id is string => typeof id === 'string'),
      ),
    )
    db.businesses = [...businessIds].map((id) => ({ id, deleted_at: null }))
  }
  return {
    from: (table: string) => new FakeChain(db, table),
    rpc: () => ({ single: () => ({ data: null, error: { message: 'rpc not implemented', code: 'PGRST000' } }), data: null, error: null }),
  } as any
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('dispatchTriggerEvent', () => {
  it('does nothing when no active rules exist', async () => {
    const db: FakeTable = { automation_rules: [], automation_runs: [] }
    const supabase = createFakeSupabase(db)

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      entityType: 'order',
      context: { total: 100 },
    })

    expect(result.matchingRules).toBe(0)
    expect(result.runsCreated).toBe(0)
    expect(result.runs).toHaveLength(0)
  })

  it('creates and executes a run for matching active rules', async () => {
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-1',
        name: 'Notify on order',
        business_id: 'b1',
        trigger_type: 'order.created',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'New order', message: 'Order placed' } }],
        status: 'active',
      }],
      automation_runs: [],
      automation_notifications: [],
    }
    const supabase = createFakeSupabase(db)

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      entityType: 'order',
      context: { total: 100 },
    })

    expect(result.matchingRules).toBe(1)
    expect(result.runsCreated).toBe(1)
    expect(result.runsSucceeded).toBe(1)
    expect(db.automation_runs).toHaveLength(1)
    expect(db.automation_notifications).toHaveLength(1)
  })

  it('skips rules when conditions do not match', async () => {
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-1',
        name: 'VIP order',
        business_id: 'b1',
        trigger_type: 'order.created',
        conditions: [{ field: 'customer.segment', operator: 'equals', value: 'vip' }],
        actions: [{ type: 'notify_staff', params: { title: 'VIP order', message: 'VIP customer ordered' } }],
        status: 'active',
      }],
      automation_runs: [],
    }
    const supabase = createFakeSupabase(db)

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      entityType: 'order',
      context: { customer: { segment: 'regular' } },
    })

    expect(result.matchingRules).toBe(1)
    expect(result.runsCreated).toBe(0)
    expect(db.automation_runs).toHaveLength(0)
  })

  it('filters out self-triggered rules', async () => {
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-1',
        name: 'Self trigger',
        business_id: 'b1',
        trigger_type: 'order.created',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'Self', message: 'Self' } }],
        status: 'active',
      }],
      automation_runs: [],
    }
    const supabase = createFakeSupabase(db)

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      entityType: 'order',
      context: {},
      originatedRuleIds: ['rule-1'],
    })

    expect(result.matchingRules).toBe(1)
    expect(result.runsCreated).toBe(0)
  })

  it('respects execution depth limit', async () => {
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-1',
        name: 'Deep rule',
        business_id: 'b1',
        trigger_type: 'order.created',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'Deep', message: 'Deep' } }],
        status: 'active',
      }],
      automation_runs: [],
    }
    const supabase = createFakeSupabase(db)

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      entityType: 'order',
      context: {},
      executionDepth: 5,
    })

    expect(result.matchingRules).toBe(0)
    expect(result.runsCreated).toBe(0)
  })

  it('does not dispatch automation for a tombstoned workspace', async () => {
    const supabase = createFakeSupabase({
      businesses: [{ id: 'b1', deleted_at: '2026-01-01T00:00:00.000Z' }],
      automation_rules: [{
        id: 'rule-1',
        business_id: 'b1',
        name: 'Notify on order',
        trigger_type: 'order.created',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'Order', message: 'New order' } }],
        status: 'active',
      }],
      automation_runs: [],
    })

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      context: {},
    })

    expect(result.matchingRules).toBe(0)
    expect(result.runsCreated).toBe(0)
  })

  it('skips non-active rules', async () => {
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-1',
        name: 'Draft rule',
        business_id: 'b1',
        trigger_type: 'order.created',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'Draft', message: 'Draft' } }],
        status: 'draft',
      }],
      automation_runs: [],
    }
    const supabase = createFakeSupabase(db)

    const result = await dispatchTriggerEvent({
      supabase,
      businessId: 'b1',
      triggerType: 'order.created',
      entityId: 'order-1',
      entityType: 'order',
      context: {},
    })

    expect(result.matchingRules).toBe(0)
  })
})
