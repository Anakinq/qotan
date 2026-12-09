/**
 * In-memory fake of the Supabase surface the channel layer touches, matching
 * migration 009's schema (channel_connections / channel_identities /
 * channel_messages + ai_conversations + customers + integration_audit_logs +
 * the vault RPCs). Enforces the same UNIQUE indexes (23505) the real database
 * enforces, so race and idempotency tests are meaningful.
 */

export interface FakeRow {
  [key: string]: unknown
  id: string
}

export interface FakeChannelStore {
  businesses: FakeRow[]
  channelConnections: FakeRow[]
  channelIdentities: FakeRow[]
  channelMessages: FakeRow[]
  conversations: FakeRow[]
  customers: FakeRow[]
  auditLogs: FakeRow[]
  ownerChatLinks: FakeRow[]
  /** secretId -> secret */
  secrets: Map<string, string>
  now: () => string
  /** table -> error.message. When set, SELECTs on that table fail. */
  queryErrors: Record<string, string>
}

export interface FakeChannelClient {
  store: FakeChannelStore
  from(table: string): FakeFrom
  rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { code: string; message: string } | null }>
}

export interface FakeFrom {
  select(columns: string): FakeChain
  insert(rows: FakeRow | FakeRow[]): FakeChain
  update(patch: FakeRow): FakeChain
  delete(): FakeChain
}

export interface FakeChain {
  eq(field: string, value: unknown): FakeChain
  order(field: string, options?: { ascending?: boolean }): FakeChain
  select(columns: string): FakeChain
  maybeSingle(): Promise<{ data: FakeRow | null; error: { code: string; message: string } | null }>
  single(): Promise<{ data: FakeRow | null; error: { code: string; message: string } | null }>
}

interface UniqueIndex {
  table: string
  columns: string[]
  /** When provided, only rows satisfying the predicate participate. */
  predicate?: (row: FakeRow) => boolean
}

const UNIQUE_INDEXES: UniqueIndex[] = [
  { table: 'channel_connections', columns: ['business_id', 'channel'] },
  { table: 'channel_identities', columns: ['business_id', 'channel_connection_id', 'external_user_id'] },
  {
    table: 'channel_messages',
    columns: ['business_id', 'channel_connection_id', 'external_message_id'],
    predicate: (row) => row.external_message_id !== '',
  },
  {
    table: 'ai_conversations',
    columns: ['business_id', 'channel', 'external_id'],
    predicate: (row) => row.external_id !== null && row.external_id !== undefined && row.external_id !== '',
  },
  {
    table: 'customers',
    columns: ['business_id', 'phone'],
    predicate: (row) => row.phone !== null && row.phone !== undefined && row.phone !== '',
  },
  {
    table: 'customers',
    columns: ['business_id', 'email'],
    predicate: (row) => row.email !== null && row.email !== undefined && row.email !== '',
  },
]

function uuid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function uniqueKey(row: FakeRow, index: UniqueIndex): string {
  return index.columns.map((column) => String(row[column] ?? '')).join('\u0001')
}

export function createFakeChannelClient(now = () => new Date().toISOString()): { client: FakeChannelClient; store: FakeChannelStore } {
  const store: FakeChannelStore = {
    businesses: [],
    channelConnections: [],
    channelIdentities: [],
    channelMessages: [],
    conversations: [],
    customers: [],
    auditLogs: [],
    ownerChatLinks: [],
    secrets: new Map(),
    now,
    queryErrors: {},
  }

  function tableRows(table: string): FakeRow[] {
    switch (table) {
      case 'businesses':
        return store.businesses
      case 'channel_connections':
        return store.channelConnections
      case 'channel_identities':
        return store.channelIdentities
      case 'channel_messages':
        return store.channelMessages
      case 'ai_conversations':
        return store.conversations
      case 'customers':
        return store.customers
      case 'integration_audit_logs':
        return store.auditLogs
      case 'owner_chat_links':
        return store.ownerChatLinks
      default:
        throw new Error(`Fake client has no table "${table}".`)
    }
  }

  function findConflict(table: string, candidate: FakeRow, excludedId: string | null): boolean {
    const rows = tableRows(table)
    const indexes = UNIQUE_INDEXES.filter((index) => index.table === table)
    for (const index of indexes) {
      if (index.predicate && !index.predicate(candidate)) continue
      const key = uniqueKey(candidate, index)
      for (const row of rows) {
        if (row.id === excludedId) continue
        if (index.predicate && !index.predicate(row)) continue
        if (uniqueKey(row, index) === key) {
          return true
        }
      }
    }
    return false
  }

  function project(row: FakeRow, columns: string): FakeRow {
    const cols = columns.trim() === '*' ? Object.keys(row) : columns.split(',').map((c) => c.trim())
    const out: FakeRow = { id: row.id }
    for (const column of cols) {
      if (column in row) out[column] = row[column]
    }
    return out
  }

  class Chain implements FakeChain {
    private filters: Array<{ field: string; value: unknown; op?: 'eq' | 'is' | `not_${string}` }> = []
    private orderField: string | null = null
    private orderAscending = true
    private columns = '*'
    private operation: { kind: 'select' } | { kind: 'insert'; rows: FakeRow[] } | { kind: 'update'; patch: FakeRow } | { kind: 'delete' } = {
      kind: 'select',
    }

    constructor(private table: string) {}

    select(columns: string) {
      this.columns = columns
      return this
    }

    eq(field: string, value: unknown) {
      this.filters.push({ field, value })
      return this
    }

    is(field: string, value: unknown) {
      this.filters.push({ field, value, op: 'is' })
      return this
    }

    not(field: string, op: string, value: unknown) {
      this.filters.push({ field, value, op: `not_${op}` })
      return this
    }

    order(field: string, options: { ascending?: boolean } = {}) {
      this.orderField = field
      this.orderAscending = options.ascending ?? true
      return this
    }

    insert(rows: FakeRow | FakeRow[]) {
      this.operation = { kind: 'insert', rows: Array.isArray(rows) ? rows : [rows] }
      return this
    }

    update(patch: FakeRow) {
      this.operation = { kind: 'update', patch }
      return this
    }

    delete() {
      this.operation = { kind: 'delete' }
      return this
    }

    private matches(row: FakeRow): boolean {
      return this.filters.every((filter) => {
        if (filter.op === 'is') {
          return row[filter.field] === filter.value
        }
        if (filter.op?.startsWith('not_')) {
          const op = filter.op.slice(4)
          if (op === 'eq') return row[filter.field] !== filter.value
          if (op === 'is') return row[filter.field] !== filter.value
          return row[filter.field] !== filter.value
        }
        return row[filter.field] === filter.value
      })
    }

    private async execute(): Promise<{ rows: FakeRow[]; error: { code: string; message: string } | null }> {
      const rows = tableRows(this.table)

      if (this.operation.kind === 'insert') {
        const inserted: FakeRow[] = []
        for (const raw of this.operation.rows) {
          const row: FakeRow = { ...raw, id: (raw.id as string | undefined) ?? uuid() }
          if (rows.some((existing) => existing.id === row.id)) {
            return { rows: [], error: { code: '23505', message: 'Duplicate primary key.' } }
          }
          if (findConflict(this.table, row, null)) {
            return { rows: [], error: { code: '23505', message: 'Unique index violation.' } }
          }
          rows.push(row)
          inserted.push(row)
        }
        return { rows: inserted, error: null }
      }

      if (this.operation.kind === 'update') {
        const updated: FakeRow[] = []
        const matches = rows.filter((row) => this.matches(row))
        for (const row of matches) {
          const candidate = { ...row, ...this.operation.patch }
          if (findConflict(this.table, candidate, row.id)) {
            return { rows: [], error: { code: '23505', message: 'Unique index violation.' } }
          }
        }
        for (const row of matches) {
          const next = { ...row, ...this.operation.patch, id: row.id }
          const index = rows.indexOf(row)
          rows[index] = next
          updated.push(next)
        }
        return { rows: updated, error: null }
      }

      if (this.operation.kind === 'delete') {
        const deleted: FakeRow[] = []
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (this.matches(rows[i])) {
            deleted.push(rows[i])
            rows.splice(i, 1)
          }
        }
        return { rows: deleted, error: null }
      }

      const matched = rows.filter((row) => this.matches(row))
      if (this.orderField) {
        matched.sort((a, b) => {
          const av = a[this.orderField!] as string | number | undefined
          const bv = b[this.orderField!] as string | number | undefined
          if (av === bv) return 0
          const cmp = av === undefined ? 1 : bv === undefined ? -1 : av < bv ? -1 : 1
          return this.orderAscending ? cmp : -cmp
        })
      }
      const forced = store.queryErrors[this.table]
      if (forced) {
        return { rows: [], error: { code: 'PGRST999', message: forced } }
      }
      return { rows: matched, error: null }
    }

    async maybeSingle(): Promise<{ data: FakeRow | null; error: { code: string; message: string } | null }> {
      const { rows, error } = await this.execute()
      if (error) return { data: null, error }
      const projected = this.columns === '*' ? rows.map((row) => ({ ...row })) : rows.map((row) => project(row, this.columns))
      return { data: projected[0] ?? null, error: null }
    }

    async single(): Promise<{ data: FakeRow | null; error: { code: string; message: string } | null }> {
      const { rows, error } = await this.execute()
      if (error) return { data: null, error }
      const projected = this.columns === '*' ? rows.map((row) => ({ ...row })) : rows.map((row) => project(row, this.columns))
      if (projected.length === 0) return { data: null, error: { code: 'PGRST116', message: 'No rows found.' } }
      return { data: projected[0], error: null }
    }

    /** Supabase chains are awaitable without .single(): select returns rows. */
    async then<
      TResult1 = { data: unknown; error: { code: string; message: string } | null },
      TResult2 = never,
    >(
      onfulfilled?:
        | ((value: { data: unknown; error: { code: string; message: string } | null }) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
    ): Promise<TResult1 | TResult2> {
      try {
        const { rows, error } = await this.execute()
        if (error) {
          return onfulfilled ? await onfulfilled({ data: null, error }) : (undefined as unknown as TResult1)
        }
        if (this.operation.kind === 'select') {
          const data = this.columns === '*' ? rows.map((row) => ({ ...row })) : rows.map((row) => project(row, this.columns))
          return onfulfilled ? await onfulfilled({ data, error: null }) : (undefined as unknown as TResult1)
        }
        return onfulfilled ? await onfulfilled({ data: null, error: null }) : (undefined as unknown as TResult1)
      } catch (reason) {
        if (onrejected) return onrejected(reason)
        throw reason
      }
    }
  }

  const client: FakeChannelClient = {
    store,
    from(table: string): FakeFrom {
      const chain = new Chain(table)
      return {
        select: (columns: string) => chain.select(columns),
        insert: (rows: FakeRow | FakeRow[]) => chain.insert(rows),
        update: (patch: FakeRow) => chain.update(patch),
        delete: () => chain.delete(),
      }
    },
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === 'create_secret') {
        const secretId = uuid()
        store.secrets.set(secretId, String(args.secret))
        return { data: secretId, error: null }
      }

      if (name === 'get_channel_secret') {
        const connectionId = String(args.p_connection_id)
        const connection = store.channelConnections.find((row) => row.id === connectionId)
        if (!connection) {
          return { data: null, error: null }
        }
        const secretId = connection.webhook_secret_id as string | null | undefined
        if (!secretId) return { data: null, error: null }
        return { data: store.secrets.get(secretId) ?? null, error: null }
      }

      if (name === 'get_channel_meta_app_secret') {
        const connectionId = String(args.p_connection_id)
        const connection = store.channelConnections.find((row) => row.id === connectionId)
        if (!connection) {
          return { data: null, error: null }
        }
        const secretId = connection.meta_app_secret_id as string | null | undefined
        if (!secretId) return { data: null, error: null }
        return { data: store.secrets.get(secretId) ?? null, error: null }
      }

      if (name === 'get_channel_outbound_secret') {
        const connectionId = String(args.p_connection_id)
        const connection = store.channelConnections.find((row) => row.id === connectionId)
        if (!connection) {
          return { data: null, error: null }
        }
        const secretId = connection.outbound_secret_id as string | null | undefined
        if (!secretId) return { data: null, error: null }
        return { data: store.secrets.get(secretId) ?? null, error: null }
      }

      return { data: null, error: { code: 'PGRST202', message: `Unknown rpc "${name}".` } }
    },
  }

  return { client, store }
}

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

export function seedConnection(
  store: FakeChannelStore,
  input: Partial<FakeRow> & { business_id: string; channel: string },
): FakeRow {
  if (!store.businesses.some((business) => business.id === input.business_id)) {
    store.businesses.push({ id: input.business_id, deleted_at: null })
  }

  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    channel: input.channel,
    display_name: input.display_name ?? input.channel,
    external_account_id: input.external_account_id ?? null,
    status: input.status ?? 'disconnected',
    enabled: input.enabled ?? true,
    config_metadata: input.config_metadata ?? {},
    webhook_secret_id: input.webhook_secret_id ?? null,
    meta_app_secret_id: input.meta_app_secret_id ?? null,
    outbound_secret_id: input.outbound_secret_id ?? null,
    inbound_enabled: input.inbound_enabled ?? true,
    outbound_enabled: input.outbound_enabled ?? true,
    health_status: input.health_status ?? 'unknown',
    last_health_check_at: input.last_health_check_at ?? null,
    last_error: input.last_error ?? null,
    last_error_at: input.last_error_at ?? null,
    last_webhook_at: input.last_webhook_at ?? null,
    last_outbound_at: input.last_outbound_at ?? null,
    connected_at: input.connected_at ?? null,
    created_at: input.created_at ?? store.now(),
    updated_at: input.updated_at ?? store.now(),
  }
  store.channelConnections.push(row)
  return row
}

export function seedCustomer(store: FakeChannelStore, input: Partial<FakeRow> & { business_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    name: input.name ?? 'Customer',
    phone: input.phone ?? null,
    email: input.email ?? null,
    address: input.address ?? null,
    notes: input.notes ?? null,
    status: input.status ?? 'active',
    created_at: input.created_at ?? store.now(),
    updated_at: input.updated_at ?? store.now(),
  }
  store.customers.push(row)
  return row
}

export function seedIdentity(store: FakeChannelStore, input: Partial<FakeRow> & { business_id: string; channel_connection_id: string; channel: string; external_user_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    channel_connection_id: input.channel_connection_id,
    channel: input.channel,
    external_user_id: input.external_user_id,
    external_username: input.external_username ?? null,
    display_name: input.display_name ?? null,
    customer_id: input.customer_id ?? null,
    metadata: input.metadata ?? {},
    last_seen_at: input.last_seen_at ?? store.now(),
    created_at: input.created_at ?? store.now(),
    updated_at: input.updated_at ?? store.now(),
  }
  store.channelIdentities.push(row)
  return row
}

export function seedConversation(store: FakeChannelStore, input: Partial<FakeRow> & { business_id: string; channel: string; external_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    customer_id: input.customer_id ?? null,
    external_id: input.external_id,
    channel: input.channel,
    status: input.status ?? 'open',
    title: input.title ?? `${input.channel} conversation`,
    created_at: input.created_at ?? store.now(),
    updated_at: input.updated_at ?? store.now(),
  }
  store.conversations.push(row)
  return row
}

export function seedMessage(store: FakeChannelStore, input: Partial<FakeRow> & { business_id: string; channel_connection_id: string; external_message_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    channel: input.channel ?? 'whatsapp',
    channel_connection_id: input.channel_connection_id,
    channel_identity_id: input.channel_identity_id ?? null,
    conversation_id: input.conversation_id ?? null,
    external_message_id: input.external_message_id,
    external_conversation_id: input.external_conversation_id ?? null,
    direction: input.direction ?? 'inbound',
    message_type: input.message_type ?? 'text',
    text: input.text ?? null,
    metadata: input.metadata ?? {},
    status: input.status ?? 'processed',
    error: input.error ?? null,
    processed_at: input.processed_at ?? store.now(),
    created_at: input.created_at ?? store.now(),
  }
  store.channelMessages.push(row)
  return row
}
