/**
 * In-memory fake of the Supabase surface the connector layer touches, matching
 * migration 015's schema (connector_definitions / connector_connections /
 * connector_sync_jobs / connector_sync_records + the canonical Phase 2 tables
 * and the connector RPCs). Enforces the same partial UNIQUE indexes the real
 * database enforces, so idempotency and retry tests are meaningful.
 */

export interface FakeRow {
  [key: string]: unknown
  id: string
}

export interface FakeConnectorStore {
  connectorDefinitions: FakeRow[]
  connectorConnections: FakeRow[]
  connectorSyncJobs: FakeRow[]
  connectorSyncRecords: FakeRow[]
  categories: FakeRow[]
  products: FakeRow[]
  productVariants: FakeRow[]
  productAttributes: FakeRow[]
  productMedia: FakeRow[]
  customers: FakeRow[]
  inventory: FakeRow[]
  orders: FakeRow[]
  orderItems: FakeRow[]
  auditLogs: FakeRow[]
  /** secretId -> envelope text */
  secrets: Map<string, string>
  now: () => string
  /** table -> error.message. When set, SELECTs on that table fail. */
  queryErrors: Record<string, string>
  orderCounter: number
}

export interface FakeConnectorClient {
  store: FakeConnectorStore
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
  in(field: string, values: unknown[]): FakeChain
  order(field: string, options?: { ascending?: boolean }): FakeChain
  limit(count: number): FakeChain
  range(from: number, to: number): FakeChain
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
  { table: 'categories', columns: ['business_id', 'name'] },
  { table: 'products', columns: ['business_id', 'sku'], predicate: (row) => typeof row.sku === 'string' && row.sku !== '' },
  { table: 'product_variants', columns: ['business_id', 'sku'], predicate: (row) => typeof row.sku === 'string' && row.sku !== '' },
  { table: 'customers', columns: ['business_id', 'phone'], predicate: (row) => row.phone !== null && row.phone !== undefined && row.phone !== '' },
  { table: 'customers', columns: ['business_id', 'email'], predicate: (row) => row.email !== null && row.email !== undefined && row.email !== '' },
  { table: 'inventory', columns: ['product_id'] },
]

function uuid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function uniqueKey(row: FakeRow, index: UniqueIndex): string {
  return index.columns.map((column) => String(row[column] ?? '')).join('\u0001')
}

export function createFakeConnectorClient(
  now = () => new Date().toISOString(),
): { client: FakeConnectorClient; store: FakeConnectorStore } {
  const store: FakeConnectorStore = {
    connectorDefinitions: [],
    connectorConnections: [],
    connectorSyncJobs: [],
    connectorSyncRecords: [],
  categories: [],
  products: [],
  productVariants: [],
  productAttributes: [],
  productMedia: [],
  customers: [],
    inventory: [],
    orders: [],
    orderItems: [],
    auditLogs: [],
    secrets: new Map(),
    now,
    queryErrors: {},
    orderCounter: 0,
  }

  function tableRows(table: string): FakeRow[] {
    switch (table) {
      case 'connector_definitions':
        return store.connectorDefinitions
      case 'connector_connections':
        return store.connectorConnections
      case 'connector_sync_jobs':
        return store.connectorSyncJobs
      case 'connector_sync_records':
        return store.connectorSyncRecords
      case 'categories':
        return store.categories
      case 'products':
        return store.products
      case 'product_variants':
        return store.productVariants
      case 'product_attributes':
        return store.productAttributes
      case 'product_media':
        return store.productMedia
      case 'customers':
        return store.customers
      case 'inventory':
        return store.inventory
      case 'orders':
        return store.orders
      case 'order_items':
        return store.orderItems
      case 'integration_audit_logs':
        return store.auditLogs
      default:
        throw new Error(`Fake connector client has no table "${table}".`)
    }
  }

  function connectionAvailable(businessId: unknown, connectionId: unknown): boolean {
    return store.connectorConnections.some(
      (row) => row.id === connectionId && row.business_id === businessId && row.enabled === true && row.status === 'connected',
    )
  }

  function findConflict(table: string, candidate: FakeRow, excludedId: string | null): string | null {
    const rows = tableRows(table)
    const indexes = UNIQUE_INDEXES.filter((index) => index.table === table)
    for (const index of indexes) {
      if (index.predicate && !index.predicate(candidate)) continue
      const key = uniqueKey(candidate, index)
      for (const row of rows) {
        if (row.id === excludedId) continue
        if (index.predicate && !index.predicate(row)) continue
        if (uniqueKey(row, index) === key) {
          return `${table}.${index.columns.join('_')}`
        }
      }
    }
    return null
  }

  function upsertProductRow(businessId: string, connectionId: string, payload: Record<string, unknown>, costPrice: number | null) {
    if (!connectionAvailable(businessId, connectionId)) {
      return { ok: false as const, error: 'connection_not_available', code: 'CONNECTOR_CONNECTION_UNAVAILABLE' }
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return { ok: false as const, error: 'invalid_payload', code: 'CONNECTOR_INVALID_PAYLOAD' }
    }
    const name = String(payload.name ?? '').trim()
    if (name === '' || name.length > 200) {
      return { ok: false as const, error: 'invalid_name', code: 'CONNECTOR_INVALID_NAME' }
    }
    const price = Number(payload.price)
    if (!Number.isFinite(price) || price < 0) {
      return { ok: false as const, error: 'invalid_price', code: 'CONNECTOR_INVALID_PRICE' }
    }
    if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) {
      return { ok: false as const, error: 'invalid_cost', code: 'CONNECTOR_INVALID_COST' }
    }
    const sku = payload.sku === null || payload.sku === undefined ? null : String(payload.sku).trim() || null
    if (sku && sku.length > 100) {
      return { ok: false as const, error: 'invalid_sku', code: 'CONNECTOR_INVALID_SKU' }
    }

    if (sku && store.productVariants.some((row) => row.business_id === businessId && row.sku === sku)) {
      return { ok: false as const, error: 'sku_conflict', code: 'CONNECTOR_SKU_CONFLICT' }
    }

    let categoryId: string | null = null
    const category = payload.category === null || payload.category === undefined ? null : String(payload.category).trim() || null
    if (category) {
      let existing = store.categories.find((row) => row.business_id === businessId && row.name === category)
      if (!existing) {
        const row: FakeRow = { id: uuid(), business_id: businessId, name: category }
        store.categories.push(row)
        existing = row
      }
      categoryId = existing.id
    }

    const existing = sku ? store.products.find((row) => row.business_id === businessId && row.sku === sku) : undefined
    if (existing) {
      existing.name = name
      existing.price = price
      if (costPrice !== null) existing.cost_price = costPrice
      existing.category_id = categoryId
      existing.images = payload.images ?? []
      existing.status = 'active'
      existing.availability = 'available'
      existing.updated_at = store.now()
      return { ok: true as const, id: existing.id as string, created: false, updated: true }
    }

    const row: FakeRow = {
      id: uuid(),
      business_id: businessId,
      category_id: categoryId,
      name,
      description: payload.description ?? null,
      sku: sku ?? null,
      price,
      currency: String(payload.currency ?? 'NGN'),
      images: Array.isArray(payload.images) ? payload.images : [],
      status: 'active',
      availability: 'available',
      created_at: store.now(),
      updated_at: store.now(),
    }
    if (costPrice !== null) row.cost_price = costPrice
    const conflict = findConflict('products', row, null)
    if (conflict) {
      return { ok: false as const, error: 'duplicate', code: 'CONNECTOR_DUPLICATE_PRODUCT' }
    }
    store.products.push(row)
    return { ok: true as const, id: row.id as string, created: true, updated: false }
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
    private filters: Array<{ field: string; value: unknown; op: 'eq' | 'in' }> = []
    private orderField: string | null = null
    private orderAscending = true
    private limitCount: number | null = null
    private rangeBounds: { from: number; to: number } | null = null
    private columns = '*'
    private operation:
      | { kind: 'select' }
      | { kind: 'insert'; rows: FakeRow[] }
      | { kind: 'update'; patch: FakeRow }
      | { kind: 'delete' } = { kind: 'select' }

    constructor(private table: string) {}

    select(columns: string) {
      this.columns = columns
      return this
    }

    eq(field: string, value: unknown) {
      this.filters.push({ field, value, op: 'eq' })
      return this
    }

    in(field: string, values: unknown[]) {
      this.filters.push({ field, value: values, op: 'in' })
      return this
    }

    order(field: string, options: { ascending?: boolean } = {}) {
      this.orderField = field
      this.orderAscending = options.ascending ?? true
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
        if (filter.op === 'in') {
          const values = filter.value as unknown[]
          return values.includes(row[filter.field])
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
          const conflict = findConflict(this.table, row, null)
          if (conflict) {
            return { rows: [], error: { code: '23505', message: `Unique index violation on ${conflict}.` } }
          }
          rows.push(row)
          inserted.push(row)
        }
        return { rows: inserted, error: null }
      }

      if (this.operation.kind === 'update') {
        const matched = rows.filter((row) => this.matches(row))
        const updated: FakeRow[] = []
        for (const row of matched) {
          const candidate = { ...row, ...this.operation.patch }
          if (findConflict(this.table, candidate, row.id)) {
            return { rows: [], error: { code: '23505', message: 'Unique index violation.' } }
          }
        }
        for (const row of matched) {
          const next = { ...row, ...this.operation.patch, id: row.id, updated_at: store.now() }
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

      let matched = rows.filter((row) => this.matches(row))
      if (this.orderField) {
        matched = [...matched].sort((a, b) => {
          const av = a[this.orderField!] as string | number | undefined
          const bv = b[this.orderField!] as string | number | undefined
          if (av === bv) return 0
          const cmp = av === undefined ? 1 : bv === undefined ? -1 : av < bv ? -1 : 1
          return this.orderAscending ? cmp : -cmp
        })
      }
      if (this.limitCount != null) matched = matched.slice(0, this.limitCount)
      if (this.rangeBounds != null) matched = matched.slice(this.rangeBounds.from, this.rangeBounds.to + 1)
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

  const client: FakeConnectorClient = {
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
    async rpc(name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { code: string; message: string } | null }> {
      const businessId = args.p_business_id as string
      const connectionId = args.p_connection_id as string

      if (name === 'create_secret') {
        const secretId = uuid()
        store.secrets.set(secretId, String(args.secret))
        return { data: secretId, error: null }
      }

      if (name === 'get_connector_secret') {
        const connection = store.connectorConnections.find((row) => row.id === connectionId)
        if (!connection) return { data: null, error: null }
        const secretId = connection.auth_secret_id as string | null | undefined
        if (!secretId) return { data: null, error: null }
        return { data: store.secrets.get(secretId) ?? null, error: null }
      }

      if (name === 'connector_upsert_product') {
        return { data: upsertProductRow(businessId, connectionId, args.p_payload as Record<string, unknown>, null), error: null }
      }

      if (name === 'connector_upsert_product_v2') {
        const payload = args.p_payload as Record<string, unknown>
        const cost =
          payload.cost === null || payload.cost === undefined ? null : Number(payload.cost)
        const result = upsertProductRow(businessId, connectionId, payload, cost)
        if (!result.ok) return { data: result, error: null }

        const product = store.products.find((row) => row.id === result.id) as FakeRow
        const variantSkus = new Set<string>()
        const variants = Array.isArray(payload.variants) ? payload.variants : []
        for (const raw of variants) {
          const variant = raw as Record<string, unknown>
          const variantSku = variant.sku === null || variant.sku === undefined ? null : String(variant.sku).trim() || null
          if (variantSku && (variantSku.length > 100 || store.products.some((row) => row.business_id === businessId && row.sku === variantSku))) {
            return { data: { ok: false, error: 'variant_sku_conflict', code: 'CONNECTOR_VARIANT_SKU_CONFLICT' }, error: null }
          }
          if (variantSku) {
            if (variantSkus.has(variantSku)) {
              return { data: { ok: false, error: 'variant_sku_conflict', code: 'CONNECTOR_VARIANT_SKU_CONFLICT' }, error: null }
            }
            variantSkus.add(variantSku)
          }
          const variantName = String(variant.name ?? '').trim()
          const variantPrice = Number(variant.price ?? payload.price)
          const variantCost = variant.cost === null || variant.cost === undefined ? null : Number(variant.cost)
          if (variantName === '' || variantName.length > 200 || !Number.isFinite(variantPrice) || variantPrice < 0) {
            return { data: { ok: false, error: 'invalid_variant', code: 'CONNECTOR_INVALID_VARIANT' }, error: null }
          }
          const variantRow: FakeRow = {
            id: uuid(),
            business_id: businessId,
            product_id: product.id,
            name: variantName,
            sku: variantSku ?? null,
            price: variantPrice,
            currency: String(variant.currency ?? product.currency ?? 'NGN'),
            options: variant.options ?? {},
            status: 'active',
            created_at: store.now(),
            updated_at: store.now(),
          }
          if (variantCost !== null) variantRow.cost_price = variantCost
          const variantConflict = findConflict('product_variants', variantRow, null)
          if (variantConflict) {
            return { data: { ok: false, error: 'variant_sku_conflict', code: 'CONNECTOR_VARIANT_SKU_CONFLICT' }, error: null }
          }
          store.productVariants.push(variantRow)
          store.inventory.push({
            id: uuid(),
            business_id: businessId,
            product_id: product.id,
            variant_id: variantRow.id,
            quantity: 0,
            low_stock_threshold: 5,
            created_at: store.now(),
            updated_at: store.now(),
          })
        }

        if (typeof payload.attributes === 'object' && payload.attributes !== null && !Array.isArray(payload.attributes)) {
          for (const [attrName, attrValue] of Object.entries(payload.attributes as Record<string, unknown>)) {
            if (typeof attrName === 'string' && attrName.trim() !== '') {
              store.productAttributes.push({
                id: uuid(),
                business_id: businessId,
                product_id: product.id,
                name: String(attrName).slice(0, 100),
                value: attrValue === null || attrValue === undefined ? '' : String(attrValue).slice(0, 500),
                created_at: store.now(),
                updated_at: store.now(),
              })
            }
          }
        }

        if (Array.isArray(payload.media)) {
          for (const raw of payload.media) {
            const media = raw as Record<string, unknown>
            const mediaUrl = String(media.url ?? '').trim()
            if (mediaUrl !== '') {
              store.productMedia.push({
                id: uuid(),
                business_id: businessId,
                product_id: product.id,
                media_type: String(media.media_type ?? media.kind ?? 'image'),
                url: mediaUrl,
                is_primary: media.is_primary === true,
                created_at: store.now(),
                updated_at: store.now(),
              })
            }
          }
        }

        return { data: { ok: true, id: product.id, created: result.created, updated: result.updated }, error: null }
      }

      if (name === 'connector_upsert_customer') {
        if (!connectionAvailable(businessId, connectionId)) {
          return { data: { ok: false, error: 'connection_not_available', code: 'CONNECTOR_CONNECTION_UNAVAILABLE' }, error: null }
        }
        const payload = args.p_payload as Record<string, unknown>
        const name = String(payload.name ?? '').trim()
        if (name === '' || name.length > 200) {
          return { data: { ok: false, error: 'invalid_name', code: 'CONNECTOR_INVALID_NAME' }, error: null }
        }
        const phone = payload.phone === null || payload.phone === undefined ? null : String(payload.phone).trim() || null
        const email = payload.email === null || payload.email === undefined ? null : String(payload.email).trim() || null

        let existing = phone
          ? store.customers.find((row) => row.business_id === businessId && row.phone === phone)
          : undefined
        if (!existing && email) {
          existing = store.customers.find((row) => row.business_id === businessId && row.email === email)
        }
        if (existing) {
          existing.name = name
          if (phone) existing.phone = phone
          if (email) existing.email = email
          existing.address = payload.address ?? existing.address
          existing.notes = payload.notes ?? existing.notes
          existing.status = 'active'
          existing.updated_at = store.now()
          return { data: { ok: true, id: existing.id, created: false, updated: true }, error: null }
        }

        const row: FakeRow = {
          id: uuid(),
          business_id: businessId,
          name,
          phone: phone ?? null,
          email: email ?? null,
          address: payload.address ?? null,
          notes: payload.notes ?? null,
          status: 'active',
          created_at: store.now(),
          updated_at: store.now(),
        }
        const conflict = findConflict('customers', row, null)
        if (conflict) {
          return { data: { ok: false, error: 'conflict', code: 'CONNECTOR_CUSTOMER_CONFLICT' }, error: null }
        }
        store.customers.push(row)
        return { data: { ok: true, id: row.id, created: true, updated: false }, error: null }
      }

      if (name === 'connector_upsert_inventory') {
        if (!connectionAvailable(businessId, connectionId)) {
          return { data: { ok: false, error: 'connection_not_available', code: 'CONNECTOR_CONNECTION_UNAVAILABLE' }, error: null }
        }
        const quantity = Number(args.p_quantity)
        const threshold = Number(args.p_low_stock_threshold)
        if (!Number.isInteger(quantity) || quantity < 0) {
          return { data: { ok: false, error: 'invalid_quantity', code: 'CONNECTOR_INVALID_QUANTITY' }, error: null }
        }
        if (!Number.isInteger(threshold) || threshold < 0) {
          return { data: { ok: false, error: 'invalid_threshold', code: 'CONNECTOR_INVALID_THRESHOLD' }, error: null }
        }
        const product = store.products.find((row) => row.id === args.p_product_id && row.business_id === businessId)
        if (!product) {
          return { data: { ok: false, error: 'product_not_found', code: 'CONNECTOR_PRODUCT_NOT_FOUND' }, error: null }
        }
        let inventory = store.inventory.find((row) => row.product_id === args.p_product_id)
        if (inventory) {
          inventory.quantity = quantity
          inventory.low_stock_threshold = threshold
          inventory.updated_at = store.now()
        } else {
          inventory = {
            id: uuid(),
            business_id: businessId,
            product_id: args.p_product_id as string,
            quantity,
            low_stock_threshold: threshold,
            created_at: store.now(),
            updated_at: store.now(),
          }
          store.inventory.push(inventory)
        }
        return { data: { ok: true, id: inventory.id, product_id: inventory.product_id, quantity }, error: null }
      }

      if (name === 'connector_import_order') {
        if (!connectionAvailable(businessId, connectionId)) {
          return { data: { ok: false, error: 'connection_not_available', code: 'CONNECTOR_CONNECTION_UNAVAILABLE' }, error: null }
        }
        const payload = args.p_payload as Record<string, unknown>
        const items = Array.isArray(payload.items) ? payload.items : []
        if (items.length === 0 || items.length > 50) {
          return { data: { ok: false, error: 'items_required', code: 'CONNECTOR_INVALID_ITEMS' }, error: null }
        }

        if (payload.customer_id) {
          const customer = store.customers.find((row) => row.id === payload.customer_id && row.business_id === businessId)
          if (!customer) {
            return { data: { ok: false, error: 'customer_not_found', code: 'CONNECTOR_CUSTOMER_NOT_FOUND' }, error: null }
          }
        }

        const discount = Number(payload.discount ?? 0)
        if (!Number.isFinite(discount) || discount < 0) {
          return { data: { ok: false, error: 'invalid_discount', code: 'CONNECTOR_INVALID_DISCOUNT' }, error: null }
        }

        let subtotal = 0
        const lineItems: { product: FakeRow; quantity: number }[] = []
        for (const raw of items) {
          const productId = (raw as Record<string, unknown>).product_id as string
          const quantity = Number((raw as Record<string, unknown>).quantity)
          if (!productId || !Number.isInteger(quantity) || quantity < 1) {
            return { data: { ok: false, error: 'invalid_item', code: 'CONNECTOR_INVALID_ITEMS' }, error: null }
          }
          const product = store.products.find((row) => row.id === productId && row.business_id === businessId)
          if (!product) {
            return { data: { ok: false, error: 'product_not_found', code: 'CONNECTOR_PRODUCT_NOT_FOUND' }, error: null }
          }
          if (product.status !== 'active' || product.availability !== 'available') {
            return { data: { ok: false, error: 'product_unavailable', code: 'CONNECTOR_PRODUCT_UNAVAILABLE' }, error: null }
          }
          subtotal += Number(product.price) * quantity
          lineItems.push({ product, quantity })
        }
        if (discount > subtotal) {
          return { data: { ok: false, error: 'discount_exceeds_subtotal', code: 'CONNECTOR_INVALID_DISCOUNT' }, error: null }
        }

        store.orderCounter += 1
        const order: FakeRow = {
          id: uuid(),
          business_id: businessId,
          customer_id: payload.customer_id ?? null,
          order_number: `QTN-ORD-${store.orderCounter}`,
          status: 'pending',
          payment_status: 'unpaid',
          subtotal,
          discount,
          total: subtotal - discount,
          currency: String(payload.currency ?? 'NGN'),
          notes: payload.notes ?? null,
          created_at: store.now(),
          updated_at: store.now(),
        }
        store.orders.push(order)
        for (const { product, quantity } of lineItems) {
          store.orderItems.push({
            id: uuid(),
            order_id: order.id,
            business_id: businessId,
            product_id: product.id,
            product_name: product.name,
            unit_price: Number(product.price),
            quantity,
            subtotal: Number(product.price) * quantity,
          })
        }
        return {
          data: { ok: true, order_id: order.id, order_number: order.order_number, subtotal, discount, total: subtotal - discount },
          error: null,
        }
      }

      return { data: null, error: { code: 'PGRST202', message: `Unknown rpc "${name}".` } }
    },
  }

  return { client, store }
}

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

export function seedDefinition(store: FakeConnectorStore, input: Partial<FakeRow> & { provider_type: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    provider_type: input.provider_type,
    display_name: input.display_name ?? input.provider_type,
    description: input.description ?? null,
    auth_kind: input.auth_kind ?? 'none',
    supported_entities: input.supported_entities ?? ['product', 'customer', 'inventory', 'order'],
    is_active: input.is_active ?? true,
    created_at: store.now(),
    updated_at: store.now(),
  }
  store.connectorDefinitions.push(row)
  return row
}

export function seedConnection(
  store: FakeConnectorStore,
  input: Partial<FakeRow> & { business_id: string; connector_type: string },
): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    connector_type: input.connector_type,
    display_name: input.display_name ?? input.connector_type,
    status: input.status ?? 'disconnected',
    enabled: input.enabled ?? true,
    config_metadata: input.config_metadata ?? {},
    auth_secret_id: input.auth_secret_id ?? null,
    last_sync_at: input.last_sync_at ?? null,
    last_sync_status: input.last_sync_status ?? null,
    last_error: input.last_error ?? null,
    last_error_at: input.last_error_at ?? null,
    created_at: store.now(),
    updated_at: store.now(),
  }
  store.connectorConnections.push(row)
  return row
}

export function seedSyncJob(store: FakeConnectorStore, input: Partial<FakeRow> & { business_id: string; connection_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    connection_id: input.connection_id,
    connector_type: input.connector_type ?? 'csv',
    direction: input.direction ?? 'source_to_qotan',
    status: input.status ?? 'pending',
    preview: input.preview ?? false,
    records_discovered: input.records_discovered ?? 0,
    records_accepted: input.records_accepted ?? 0,
    records_updated: input.records_updated ?? 0,
    records_rejected: input.records_rejected ?? 0,
    records_review: input.records_review ?? 0,
    error: input.error ?? null,
    metadata: input.metadata ?? {},
    claimed_at: input.claimed_at ?? null,
    attempt_count: input.attempt_count ?? 0,
    started_at: input.started_at ?? null,
    completed_at: input.completed_at ?? null,
    created_at: input.created_at ?? store.now(),
    updated_at: store.now(),
  }
  store.connectorSyncJobs.push(row)
  return row
}

export function seedSyncRecord(
  store: FakeConnectorStore,
  input: Partial<FakeRow> & { business_id: string; sync_job_id: string; connection_id: string; entity_type: string },
): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    sync_job_id: input.sync_job_id,
    connection_id: input.connection_id,
    entity_type: input.entity_type,
    external_ref: input.external_ref ?? null,
    action: input.action ?? 'create',
    status: input.status ?? 'accepted',
    validation_errors: input.validation_errors ?? [],
    conflicts: input.conflicts ?? [],
    canonical_target_id: input.canonical_target_id ?? null,
    payload: input.payload ?? {},
    created_at: store.now(),
  }
  store.connectorSyncRecords.push(row)
  return row
}

export function seedProduct(store: FakeConnectorStore, input: Partial<FakeRow> & { business_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    category_id: input.category_id ?? null,
    name: input.name ?? 'Product',
    description: input.description ?? null,
    sku: input.sku ?? null,
    price: input.price ?? 0,
    currency: input.currency ?? 'NGN',
    images: input.images ?? [],
    status: input.status ?? 'active',
    availability: input.availability ?? 'available',
    created_at: store.now(),
    updated_at: store.now(),
  }
  store.products.push(row)
  return row
}

export function seedCustomer(store: FakeConnectorStore, input: Partial<FakeRow> & { business_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    name: input.name ?? 'Customer',
    phone: input.phone ?? null,
    email: input.email ?? null,
    address: input.address ?? null,
    notes: input.notes ?? null,
    status: input.status ?? 'active',
    created_at: store.now(),
    updated_at: store.now(),
  }
  store.customers.push(row)
  return row
}

export function seedInventory(store: FakeConnectorStore, input: Partial<FakeRow> & { business_id: string; product_id: string }): FakeRow {
  const row: FakeRow = {
    id: input.id ?? uuid(),
    business_id: input.business_id,
    product_id: input.product_id,
    quantity: input.quantity ?? 0,
    low_stock_threshold: input.low_stock_threshold ?? 5,
    created_at: store.now(),
    updated_at: store.now(),
  }
  store.inventory.push(row)
  return row
}
