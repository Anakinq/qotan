import { describe, expect, it } from 'vitest'

import { sweepAutomationQueue } from './queue'
import { sweepScheduledRules } from './scheduler'

// ---------------------------------------------------------------------------
// Fake Supabase — deferred-update model
// ---------------------------------------------------------------------------

interface FakeTable {
  [key: string]: unknown[]
}

class InsertChain {
  constructor(private readonly row: Record<string, unknown>) {}
  select(_cols?: string) { return this }
  single() { return { data: this.row, error: null } }
  maybeSingle() { return { data: this.row, error: null } }
  then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve({ data: this.row, error: null }).then(onfulfilled, onrejected)
  }
}

type ChainMode = 'select' | 'update' | 'insert'

class FakeChain {
  private patch: Record<string, unknown> | null = null

  constructor(
    private readonly db: FakeTable,
    private readonly table: string,
    private readonly filters: Array<{ col: string; op: string; val: unknown }> = [],
    private readonly ltFilters: Array<{ col: string; val: unknown }> = [],
    private readonly orderBy: { col: string; asc: boolean } | null = null,
    private readonly limitCount: number | null = null,
    private readonly mode: ChainMode = 'select',
    private readonly patchData: Record<string, unknown> | null = null,
  ) {}

  then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this._execute().then(onfulfilled, onrejected)
  }

  eq(col: string, val: unknown) {
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'eq', val }], this.ltFilters, this.orderBy, this.limitCount, this.mode, this.patchData)
  }

  is(col: string, val: unknown) {
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'is', val }], this.ltFilters, this.orderBy, this.limitCount, this.mode, this.patchData)
  }

  not(col: string, _op: string, _val: unknown) {
    // Simplified: .not(col, 'is', null) means col is not null
    return new FakeChain(this.db, this.table, [...this.filters, { col, op: 'not_is_null', val: null }], this.ltFilters, this.orderBy, this.limitCount, this.mode, this.patchData)
  }

  lt(col: string, val: unknown) {
    return new FakeChain(this.db, this.table, this.filters, [...this.ltFilters, { col, val }], this.orderBy, this.limitCount, this.mode, this.patchData)
  }

  lte(col: string, val: unknown) {
    // Treat lte as lt with a slightly larger comparison
    return new FakeChain(this.db, this.table, this.filters, [...this.ltFilters, { col, val: String(val) + '\uffff' }], this.orderBy, this.limitCount, this.mode, this.patchData)
  }

  select(_cols?: string) {
    return new FakeChain(this.db, this.table, this.filters, this.ltFilters, this.orderBy, this.limitCount, this.mode, this.patchData)
  }

  order(col: string, opts: { ascending: boolean }) {
    return new FakeChain(this.db, this.table, this.filters, this.ltFilters, { col, asc: opts.ascending }, this.limitCount, this.mode, this.patchData)
  }

  limit(n: number) {
    return new FakeChain(this.db, this.table, this.filters, this.ltFilters, this.orderBy, n, this.mode, this.patchData)
  }

  single() {
    return this._execute().then((result) => {
      if (result.error) return result
      const rows = result.data as unknown[]
      return { data: rows[0] ?? null, error: null }
    })
  }

  maybeSingle() { return this.single() }

  insert(row: unknown) {
    const table = this.db[this.table] ?? []
    this.db[this.table] = table
    const record = { id: `id-${Math.random().toString(36).slice(2, 8)}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...row as Record<string, unknown> }
    table.push(record)
    return new InsertChain(record)
  }

  update(patch: Record<string, unknown>) {
    return new FakeChain(this.db, this.table, this.filters, this.ltFilters, this.orderBy, this.limitCount, 'update', patch)
  }

  private _execute(): Promise<{ data: unknown; error: null }> {
    const rows = (this.db[this.table] ?? []) as Record<string, unknown>[]

    // 1. Filter rows matching ALL accumulated eq + lt + not_is_null filters
    const matched = rows.filter((r) => {
      for (const f of this.filters) {
        if (f.op === 'eq' && r[f.col] !== f.val) return false
        if (f.op === 'is' && r[f.col] !== f.val) return false
        if (f.op === 'not_is_null' && (r[f.col] === null || r[f.col] === undefined)) return false
      }
      for (const f of this.ltFilters) {
        if (String(r[f.col] ?? '') >= String(f.val)) return false
      }
      return true
    })

    if (this.mode === 'update' && this.patchData) {
      // 2a. Apply patch to all matched rows
      for (const r of matched) {
        Object.assign(r, this.patchData, { updated_at: new Date().toISOString() })
      }
    }

    let result = matched

    // 3. Order
    if (this.orderBy) {
      const { col, asc } = this.orderBy
      result = [...result].sort((a, b) => {
        const av = String(a[col] ?? '')
        const bv = String(b[col] ?? '')
        return asc ? av.localeCompare(bv) : bv.localeCompare(av)
      })
    }

    // 4. Limit
    if (this.limitCount !== null) result = result.slice(0, this.limitCount)

    return Promise.resolve({ data: result, error: null })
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
// Queue tests
// ---------------------------------------------------------------------------

describe('sweepAutomationQueue', () => {
  it('returns zero when no queued runs exist', async () => {
    const db: FakeTable = { automation_runs: [], automation_rules: [] }
    const result = await sweepAutomationQueue(createFakeSupabase(db), 10)
    expect(result.processed).toBe(0)
    expect(result.succeeded).toBe(0)
  })

  it('processes a queued run with a notify_staff action', async () => {
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-1',
        business_id: 'b1',
        name: 'Staff notify',
        actions: [{ type: 'notify_staff', params: { title: 'Hello', message: 'World' } }],
        status: 'active',
        trigger_type: 'order.created',
      }],
      automation_runs: [{
        id: 'run-1',
        business_id: 'b1',
        rule_id: 'rule-1',
        trigger_type: 'order.created',
        trigger_event_id: 'e1',
        entity_type: 'order',
        entity_id: 'e1',
        status: 'queued',
        action_results: [],
        attempt_count: 0,
        claimed_at: null,
        idempotency_key: 'key-1',
        execution_depth: 0,
        source: 'event',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }],
      automation_notifications: [],
    }
    const result = await sweepAutomationQueue(createFakeSupabase(db), 10)
    expect(result.processed).toBe(1)
    expect(result.succeeded).toBe(1)
    expect(db.automation_notifications).toHaveLength(1)
  })

  it('marks run failed when rule not found', async () => {
    const db: FakeTable = {
      automation_rules: [],
      automation_runs: [{
        id: 'run-1',
        business_id: 'b1',
        rule_id: 'missing-rule',
        trigger_type: 'order.created',
        trigger_event_id: 'e1',
        entity_type: 'order',
        entity_id: 'e1',
        status: 'queued',
        action_results: [],
        attempt_count: 0,
        claimed_at: null,
        idempotency_key: 'key-1',
        execution_depth: 0,
        source: 'event',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }],
    }
    const result = await sweepAutomationQueue(createFakeSupabase(db), 10)
    expect(result.processed).toBe(1)
    expect(result.failed).toBe(1)
    const run = db.automation_runs[0] as Record<string, unknown>
    expect(run.status).toBe('failed')
  })

  it('does not claim queued work for a tombstoned workspace', async () => {
    const db: FakeTable = {
      businesses: [{ id: 'b1', deleted_at: '2026-01-01T00:00:00.000Z' }],
      automation_rules: [{
        id: 'rule-1',
        business_id: 'b1',
        name: 'Staff notify',
        actions: [{ type: 'notify_staff', params: { title: 'Hello', message: 'World' } }],
      }],
      automation_runs: [{
        id: 'run-1',
        business_id: 'b1',
        rule_id: 'rule-1',
        trigger_type: 'order.created',
        trigger_event_id: 'e1',
        status: 'queued',
        attempt_count: 0,
        claimed_at: null,
        idempotency_key: 'key-1',
      }],
    }

    const result = await sweepAutomationQueue(createFakeSupabase(db), 10)

    expect(result.processed).toBe(0)
    expect((db.automation_runs[0] as Record<string, unknown>).status).toBe('queued')
  })
})

// ---------------------------------------------------------------------------
// Scheduler tests
// ---------------------------------------------------------------------------

describe('sweepScheduledRules', () => {
  it('returns zero when no scheduled rules are due', async () => {
    const db: FakeTable = { automation_rules: [] }
    const result = await sweepScheduledRules(createFakeSupabase(db))
    expect(result.dispatched).toBe(0)
  })

  it('dispatches a due scheduled rule', async () => {
    const past = new Date(Date.now() - 60000).toISOString()
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-s1',
        business_id: 'b1',
        name: 'Daily report',
        trigger_type: 'scheduled_time_reached',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'Report', message: 'Daily report ready' } }],
        status: 'active',
        schedule: { time_of_day: '09:00', timezone: 'UTC' },
        next_run_at: past,
        run_count: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }],
      automation_runs: [],
      automation_notifications: [],
    }
    const result = await sweepScheduledRules(createFakeSupabase(db))
    expect(result.dispatched).toBe(1)
    expect(result.rules[0].status).toBe('dispatched')
    expect(db.automation_notifications).toHaveLength(1)
  })

  it('skips rules with no schedule', async () => {
    const past = new Date(Date.now() - 60000).toISOString()
    const db: FakeTable = {
      automation_rules: [{
        id: 'rule-s2',
        business_id: 'b1',
        name: 'No schedule',
        trigger_type: 'scheduled_time_reached',
        conditions: [],
        actions: [{ type: 'notify_staff', params: { title: 'X', message: 'Y' } }],
        status: 'active',
        schedule: null,
        next_run_at: past,
        run_count: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }],
      automation_runs: [],
    }
    const result = await sweepScheduledRules(createFakeSupabase(db))
    expect(result.dispatched).toBe(0)
    expect(result.rules[0].status).toBe('skipped')
  })

  it('does not dispatch scheduled rules for a tombstoned workspace', async () => {
    const past = new Date(Date.now() - 60000).toISOString()
    const db: FakeTable = {
      businesses: [{ id: 'b1', deleted_at: '2026-01-01T00:00:00.000Z' }],
      automation_rules: [{
        id: 'rule-s1',
        business_id: 'b1',
        name: 'Daily report',
        trigger_type: 'scheduled_time_reached',
        actions: [],
        status: 'active',
        schedule: { time_of_day: '09:00', timezone: 'UTC' },
        next_run_at: past,
      }],
      automation_runs: [],
    }

    const result = await sweepScheduledRules(createFakeSupabase(db))

    expect(result.dispatched).toBe(0)
    expect(result.rules[0]).toMatchObject({ status: 'skipped', error: 'Business workspace is unavailable.' })
    expect((db.automation_rules[0] as Record<string, unknown>).next_run_at).toBe(past)
  })
})
