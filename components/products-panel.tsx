'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Box, Eye, FolderPlus, Package, Pencil, Plus, Search, Trash2 } from 'lucide-react'

import type { BusinessRole } from '@/lib/types/database'

interface ProductRow {
  id: string
  name: string
  description: string | null
  sku: string | null
  price: number
  currency: string
  status: string
  availability: string
  category_id: string | null
  category_name: string | null
  created_at: string
  updated_at: string
  inventory: { quantity: number; low_stock_threshold: number; status: 'in_stock' | 'low_stock' | 'out_of_stock' } | null
}

interface Category {
  id: string
  name: string
  description: string | null
  status: string
}

interface Movement {
  id: string
  type: string
  quantity_change: number
  quantity_after: number
  reason: string | null
  created_at: string
}

const STOCK_BADGE: Record<string, { label: string; className: string }> = {
  in_stock: { label: 'In stock', className: 'bg-success/12 text-success' },
  low_stock: { label: 'Low stock', className: 'bg-warning/12 text-warning' },
  out_of_stock: { label: 'Out of stock', className: 'bg-chart-3/12 text-chart-3' },
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  active: { label: 'Active', className: 'bg-success/12 text-success' },
  inactive: { label: 'Inactive', className: 'bg-muted text-foreground/75' },
  archived: { label: 'Archived', className: 'bg-chart-3/12 text-chart-3' },
}

export function ProductsPanel({ businessId, role }: { businessId: string; role: BusinessRole }) {
  const [products, setProducts] = useState<ProductRow[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [editing, setEditing] = useState<ProductRow | 'new' | null>(null)
  const [stockTarget, setStockTarget] = useState<ProductRow | null>(null)
  const [viewing, setViewing] = useState<ProductRow | null>(null)
  const [showCategories, setShowCategories] = useState(false)

  const isManager = role === 'owner' || role === 'admin'

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ businessId, page: '1', pageSize: '100' })
      if (search) params.set('search', search)
      if (categoryFilter) params.set('categoryId', categoryFilter)
      if (statusFilter) params.set('status', statusFilter)

      const [productRes, categoryRes] = await Promise.all([
        fetch(`/api/products?${params.toString()}`),
        fetch(`/api/categories?businessId=${encodeURIComponent(businessId)}`),
      ])
      const productData = await productRes.json()
      const categoryData = await categoryRes.json()

      if (!productRes.ok) {
        setError(productData.error ?? 'Unable to load products')
        return
      }
      setProducts(productData.data ?? [])
      if (categoryRes.ok) setCategories(categoryData.data ?? [])
    } catch {
      setError('Unable to load products')
    } finally {
      setLoading(false)
    }
  }, [businessId, search, categoryFilter, statusFilter])

  useEffect(() => {
    const t = window.setTimeout(load, search === '' ? 0 : 300)
    return () => window.clearTimeout(t)
  }, [load, search])

  async function archiveProduct(product: ProductRow) {
    if (!window.confirm(`Archive "${product.name}"? It will be hidden from new orders.`)) return
    const response = await fetch(`/api/products/${product.id}?businessId=${encodeURIComponent(businessId)}`, {
      method: 'DELETE',
    })
    const data = await response.json()
    if (!response.ok) {
      setError(data.error ?? 'Unable to archive product')
      return
    }
    await load()
  }

  const lowStockCount = useMemo(() => products.filter((p) => p.inventory && p.inventory.status !== 'in_stock').length, [products])

  return (
    <section>
      <div className="mb-6 flex items-center justify-between gap-3">
        <p className="q-label">
          {products.length} in catalog{lowStockCount > 0 && ` · ${lowStockCount} need attention`}
        </p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCategories(!showCategories)}
            className="min-h-10 rounded-lg border border-input px-3.5 text-xs font-semibold text-foreground/75 hover:bg-muted/60"
          >
            Categories
          </button>
          <button
            onClick={() => setEditing('new')}
            className="flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-white"
          >
            <Plus className="size-3.5" />
            Add product
          </button>
        </div>
      </div>

      {error && <div className="mb-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}

      {showCategories && <CategoryManager businessId={businessId} categories={categories} onChanged={() => load()} />}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/80" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or SKU…"
            className="w-full rounded-lg border border-input py-2.5 pl-9 pr-3 text-xs outline-none focus:border-ring"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring"
        >
          <option value="">All categories</option>
          {categories
            .filter((c) => c.status === 'active')
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {loading ? (
          <p className="p-6 text-xs text-muted-foreground/80">Loading products…</p>
        ) : products.length === 0 ? (
          <div className="p-10 text-center">
            <div className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-muted">
              <Box className="size-4 text-muted-foreground/80" />
            </div>
            <h3 className="text-sm font-semibold">No products yet</h3>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">Add your first product to start building your catalog.</p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">
                <th className="px-4 py-3 font-semibold">Product</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Price</th>
                <th className="px-4 py-3 font-semibold">Stock</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {products.map((product) => (
                <tr key={product.id} className="hover:bg-muted/50">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-foreground">{product.name}</p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground/80">{product.sku ?? '—'}</p>
                  </td>
                  <td className="px-4 py-3 text-foreground/75">{product.category_name ?? 'Uncategorized'}</td>
                  <td className="px-4 py-3 font-medium">
                    {product.currency} {Number(product.price).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    {product.inventory ? (
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STOCK_BADGE[product.inventory.status]?.className ?? 'bg-muted text-foreground/75'}`}>
                        {product.inventory.quantity}
                        <span className="opacity-70">{STOCK_BADGE[product.inventory.status]?.label}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground/80">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[product.status]?.className ?? 'bg-muted text-foreground/75'}`}>
                      {STATUS_BADGE[product.status]?.label ?? product.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => setViewing(product)}
                        aria-label="Product intelligence"
                        title="Product intelligence"
                        className="grid size-9 place-items-center rounded-md text-foreground/75 hover:bg-primary/12 hover:text-primary"
                      >
                        <Eye className="size-3.5" />
                      </button>
                      <button
                        onClick={() => setStockTarget(product)}
                        aria-label="Manage stock"
                        title="Manage stock"
                        className="grid size-9 place-items-center rounded-md text-foreground/75 hover:bg-primary/12 hover:text-primary"
                      >
                        <Package className="size-3.5" />
                      </button>
                      <button
                        onClick={() => setEditing(product)}
                        aria-label="Edit product"
                        title="Edit product"
                        className="grid size-9 place-items-center rounded-md text-foreground/75 hover:bg-primary/12 hover:text-primary"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      {product.status !== 'archived' && (
                        <button
                          onClick={() => archiveProduct(product)}
                          aria-label="Archive product"
                          title="Archive product"
                          className="grid size-9 place-items-center rounded-md text-foreground/75 hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && <ProductForm businessId={businessId} product={editing === 'new' ? null : editing} categories={categories} onClose={() => setEditing(null)} onSaved={load} />}
      {stockTarget && <StockModal businessId={businessId} product={stockTarget} onClose={() => setStockTarget(null)} onSaved={load} />}
      {viewing && (
        <ProductDetail businessId={businessId} product={viewing} isManager={isManager} onClose={() => setViewing(null)} />
      )}
    </section>
  )
}

function CategoryManager({ businessId, categories, onChanged }: { businessId: string; categories: Category[]; onChanged: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function addCategory() {
    if (!name.trim()) return
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(`/api/categories?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to create category')
        return
      }
      setName('')
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  async function deactivate(category: Category) {
    if (!window.confirm(`Deactivate "${category.name}"? Products keep their category but it is hidden from the picker.`)) return
    const response = await fetch(`/api/categories/${category.id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    const data = await response.json()
    if (!response.ok) {
      setError(data.error ?? 'Unable to deactivate category')
      return
    }
    onChanged()
  }

  return (
    <div className="mb-5 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        {categories.map((category) => (
          <span
            key={category.id}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
              category.status === 'active' ? 'bg-primary/12 text-primary' : 'bg-muted text-muted-foreground/80 line-through'
            }`}
          >
            {category.name}
            <button onClick={() => deactivate(category)} title="Deactivate category" className="hover:text-destructive">
              <Trash2 className="size-3" />
            </button>
          </span>
        ))}
        {categories.length === 0 && <p className="text-xs text-muted-foreground/80">No categories yet.</p>}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addCategory()}
          placeholder="New category name…"
          className="flex-1 rounded-lg border border-input px-3 py-2 text-xs outline-none focus:border-ring"
        />
        <button onClick={addCategory} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">
          <FolderPlus className="size-3.5" />
          Add
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}

function ProductForm({
  businessId,
  product,
  categories,
  onClose,
  onSaved,
}: {
  businessId: string
  product: ProductRow | null
  categories: Category[]
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [sku, setSku] = useState(product?.sku ?? '')
  const [price, setPrice] = useState(product ? String(product.price) : '')
  const [currency, setCurrency] = useState(product?.currency ?? 'NGN')
  const [categoryId, setCategoryId] = useState(product?.category_id ?? '')
  const [availability, setAvailability] = useState(product?.availability ?? 'available')
  const [status, setStatus] = useState(product?.status ?? 'active')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit() {
    setError(null)
    setBusy(true)
    try {
      const body = {
        name: name.trim(),
        description: description.trim() || undefined,
        sku: sku.trim() || undefined,
        price: Number(price),
        currency,
        categoryId: categoryId || undefined,
        availability,
        ...(product ? { status } : {}),
      }
      const response = await fetch(
        product ? `/api/products/${product.id}?businessId=${encodeURIComponent(businessId)}` : `/api/products?businessId=${encodeURIComponent(businessId)}`,
        {
          method: product ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to save product')
        return
      }
      onSaved()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const inputClass = 'mt-2 w-full rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring'

  return (
    <Modal title={product ? 'Edit product' : 'Add product'} onClose={onClose}>
      <div className="grid gap-4">
        <label className="text-xs font-medium text-foreground/75">
          Name *
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs font-medium text-foreground/75">
          Description
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className={`resize-none ${inputClass}`} />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-xs font-medium text-foreground/75">
            SKU
            <input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="e.g. ZM-001" className={inputClass} />
          </label>
          <label className="text-xs font-medium text-foreground/75">
            Category
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}>
              <option value="">Uncategorized</option>
              {categories
                .filter((c) => c.status === 'active')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Price *
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" type="number" min="0" step="0.01" className={inputClass} />
          </label>
          <label className="text-xs font-medium text-foreground/75">
            Currency
            <input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} className={inputClass} />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Availability
            <select value={availability} onChange={(e) => setAvailability(e.target.value)} className={inputClass}>
              <option value="available">Available for orders</option>
              <option value="unavailable">Unavailable for orders</option>
            </select>
          </label>
          {product && (
            <label className="text-xs font-medium text-foreground/75">
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="archived">Archived</option>
              </select>
            </label>
          )}
        </div>
        {error && <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-input px-4 py-2 text-xs font-semibold text-foreground/75">
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={busy || !name.trim() || !price} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">
            {busy ? 'Saving…' : 'Save product'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function StockModal({
  businessId,
  product,
  onClose,
  onSaved,
}: {
  businessId: string
  product: ProductRow
  onClose: () => void
  onSaved: () => void
}) {
  const [quantity, setQuantity] = useState(product.inventory?.quantity ?? 0)
  const [threshold, setThreshold] = useState(String(product.inventory?.low_stock_threshold ?? 5))
  const [delta, setDelta] = useState('')
  const [movements, setMovements] = useState<Movement[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch(`/api/inventory/${product.id}/movements?businessId=${encodeURIComponent(businessId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.ok) setMovements(data.data ?? [])
      })
      .catch(() => {})
  }, [businessId, product.id])

  async function adjust() {
    const change = Number(delta)
    if (!change || Number.isNaN(change)) return
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(`/api/inventory/${product.id}?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delta: change, movementType: change > 0 ? 'STOCK_IN' : 'STOCK_OUT', reason: 'manual' }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to adjust stock')
        return
      }
      setQuantity(data.data.quantity ?? quantity + change)
      setDelta('')
      onSaved()
      fetch(`/api/inventory/${product.id}/movements?businessId=${encodeURIComponent(businessId)}`)
        .then((r) => r.json())
        .then((d) => {
          if (d.ok) setMovements(d.data ?? [])
        })
        .catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  async function saveThreshold() {
    const value = Number(threshold)
    if (Number.isNaN(value) || value < 0) return
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(`/api/inventory/${product.id}?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lowStockThreshold: value }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to save threshold')
        return
      }
      onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Stock · ${product.name}`} onClose={onClose}>
      <div className="grid gap-5">
        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
          <div>
            <p className="text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">On hand</p>
            <p className="mt-0.5 text-2xl font-semibold tracking-[-.04em]">{quantity}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">Low-stock alert</p>
            <p className="mt-0.5 text-sm font-medium text-foreground/75">at or below {threshold}</p>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-foreground/75">Adjust quantity</p>
          <div className="flex items-center gap-2">
            <input
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              type="number"
              inputMode="numeric"
              placeholder="Quantity change (+ or −)"
              className="flex-1 rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring"
            />
            <button
              onClick={adjust}
              disabled={busy || !delta}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2.5 text-xs font-semibold text-white disabled:opacity-60"
            >
              <ArrowDown className="size-3.5" />
              Apply
            </button>
          </div>
          <p className="mt-1.5 text-[10px] text-muted-foreground/80">Positive adds stock, negative removes it. Manual adjustments are recorded in history.</p>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-foreground/75">Low-stock threshold</p>
          <div className="flex items-center gap-2">
            <input
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              type="number"
              min="0"
              placeholder="0 = no alert"
              className="flex-1 rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring"
            />
            <button onClick={saveThreshold} disabled={busy} className="rounded-lg border border-input px-3.5 py-2.5 text-xs font-semibold text-foreground/75">
              Save
            </button>
          </div>
        </div>

        {error && <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}

        <div>
          <p className="mb-2 text-xs font-medium text-foreground/75">Recent movements</p>
          {movements.length === 0 ? (
            <p className="text-xs text-muted-foreground/80">No movements recorded yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {movements.slice(0, 6).map((movement) => (
                <div key={movement.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                  <div className="flex items-center gap-2">
                    {movement.quantity_change > 0 ? (
                      <ArrowUp className="size-3.5 text-success" />
                    ) : (
                      <ArrowDown className="size-3.5 text-destructive" />
                    )}
                    <span className="text-xs font-medium">
                      {movement.quantity_change > 0 ? '+' : ''}
                      {movement.quantity_change}
                    </span>
                    <span className="text-[10px] uppercase tracking-[.1em] text-muted-foreground/80">{movement.type}</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground/80">{new Date(movement.created_at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

interface VariantDetail {
  id: string
  sku: string | null
  name: string
  price: number | null
  effectivePrice: number
  options: Record<string, unknown> | null
  status: string
  margin: { grossMarginAmount: number | null; grossMarginPct: number | null }
  inventory: { quantity: number; status: string } | null
}

interface AttributeRow {
  id: string
  name: string
  value: string
}

interface MediaRow {
  id: string
  url: string
  media_type: string
  is_primary: boolean
}

interface RelationshipRow {
  productId: string
  productName: string
  cooccurrences: number
}

interface RecommendationRow {
  productId: string
  productName: string
  price: number | null
  currency: string
  kind: 'cross_sell' | 'upsell' | 'alternative' | 'frequently_bought'
  reason: string
}

const RECOMMENDATION_BADGE: Record<RecommendationRow['kind'], { label: string; className: string }> = {
  cross_sell: { label: 'Cross-sell', className: 'bg-primary/12 text-primary' },
  upsell: { label: 'Upsell', className: 'bg-success/12 text-success' },
  alternative: { label: 'Alternative', className: 'bg-warning/12 text-warning' },
  frequently_bought: { label: 'Bought again', className: 'bg-info/12 text-info' },
}

function ProductDetail({
  businessId,
  product,
  isManager,
  onClose,
}: {
  businessId: string
  product: ProductRow
  isManager: boolean
  onClose: () => void
}) {
  const [variants, setVariants] = useState<VariantDetail[]>([])
  const [attributes, setAttributes] = useState<AttributeRow[]>([])
  const [media, setMedia] = useState<MediaRow[]>([])
  const [relationships, setRelationships] = useState<RelationshipRow[]>([])
  const [recommendations, setRecommendations] = useState<RecommendationRow[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const encodedBusiness = encodeURIComponent(businessId)
    const [v, a, m, r, rec] = await Promise.all([
      fetch(`/api/products/${product.id}/variants?businessId=${encodedBusiness}`),
      fetch(`/api/products/${product.id}/attributes?businessId=${encodedBusiness}`),
      fetch(`/api/products/${product.id}/media?businessId=${encodedBusiness}`),
      fetch(`/api/products/${product.id}/relationships?businessId=${encodedBusiness}`),
      fetch(`/api/products/${product.id}/recommendations?businessId=${encodedBusiness}`),
    ])
    const [vd, ad, md, rd, recd] = await Promise.all([v.json(), a.json(), m.json(), r.json(), rec.json()])
    setVariants(vd.ok ? vd.data ?? [] : [])
    setAttributes(ad.ok ? ad.data ?? [] : [])
    setMedia(md.ok ? md.data ?? [] : [])
    setRelationships(rd.ok ? rd.data ?? [] : [])
    setRecommendations(recd.ok ? recd.data ?? [] : [])
    setLoading(false)
  }, [businessId, product.id])

  useEffect(() => {
    load()
  }, [load])

  return (
    <Modal title="Product intelligence" size="lg" onClose={onClose}>
      <div className="grid gap-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[15px] font-semibold">{product.name}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground/80">
              {product.sku ?? '—'} · {product.category_name ?? 'Uncategorized'}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[15px] font-semibold">
              {product.currency} {Number(product.price).toLocaleString()}
            </p>
            <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[product.status]?.className ?? 'bg-muted text-foreground/75'}`}>
              {STATUS_BADGE[product.status]?.label ?? product.status}
            </span>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-muted-foreground/80">Loading intelligence…</p>
        ) : (
          <>
            <DetailSection title="Variants" count={variants.length}>
              {variants.length === 0 ? (
                <EmptyHint text="No variants for this product." />
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">
                      <th className="py-2 pr-3 font-semibold">Variant</th>
                      <th className="py-2 pr-3 font-semibold">SKU</th>
                      <th className="py-2 pr-3 font-semibold">Price</th>
                      <th className="py-2 pr-3 font-semibold">Margin</th>
                      <th className="py-2 font-semibold">Stock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {variants.map((variant) => (
                      <tr key={variant.id}>
                        <td className="py-2 pr-3 font-medium">{variant.name}</td>
                        <td className="py-2 pr-3 text-foreground/75">{variant.sku ?? '—'}</td>
                        <td className="py-2 pr-3">
                          {variant.effectivePrice != null ? Number(variant.effectivePrice).toLocaleString() : '—'}
                        </td>
                        <td className="py-2 pr-3">
                          {variant.margin?.grossMarginPct != null ? (
                            <span className={variant.margin.grossMarginPct < 0 ? 'text-destructive' : 'text-success'}>
                              {variant.margin.grossMarginPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-muted-foreground/80">—</span>
                          )}
                        </td>
                        <td className="py-2">
                          {variant.inventory ? (
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STOCK_BADGE[variant.inventory.status as keyof typeof STOCK_BADGE]?.className ?? 'bg-muted text-foreground/75'}`}>
                              {variant.inventory.quantity}
                            </span>
                          ) : (
                            <span className="text-muted-foreground/80">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {isManager && <VariantForm businessId={businessId} productId={product.id} onSaved={load} />}
            </DetailSection>

            <DetailSection title="Attributes" count={attributes.length}>
              {attributes.length === 0 ? (
                <EmptyHint text="No attributes for this product." />
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {attributes.map((attribute) => (
                    <span key={attribute.id} className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-foreground/75">
                      {attribute.name}: {attribute.value}
                    </span>
                  ))}
                </div>
              )}
              {isManager && <AttributeForm businessId={businessId} productId={product.id} onSaved={load} />}
            </DetailSection>

            <DetailSection title="Media" count={media.length}>
              {media.length === 0 ? (
                <EmptyHint text="No media attached yet." />
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {media.map((item) => (
                    <a
                      key={item.id}
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className={`relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border ${item.is_primary ? 'border-ring' : 'border-border'}`}
                    >
                      <img src={item.url} alt="" className="h-full w-full object-cover" />
                      {item.is_primary && (
                        <span className="absolute left-1 top-1 rounded bg-primary px-1 py-0.5 text-[8px] font-semibold uppercase tracking-wide text-white">
                          Primary
                        </span>
                      )}
                    </a>
                  ))}
                </div>
              )}
              {isManager && <MediaForm businessId={businessId} productId={product.id} onSaved={load} />}
            </DetailSection>

            <DetailSection title="Frequently bought together" count={relationships.length}>
              {relationships.length === 0 ? (
                <EmptyHint text="No co-occurrence evidence yet — it appears as orders are fulfilled." />
              ) : (
                <div className="flex flex-col gap-2">
                  {relationships.map((relationship) => (
                    <div key={relationship.productId} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                      <span className="text-xs font-medium">{relationship.productName}</span>
                      <span className="text-[10px] text-muted-foreground/80">
                        {relationship.cooccurrences} {relationship.cooccurrences === 1 ? 'order' : 'orders'} together
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </DetailSection>

            <DetailSection title="Recommendations" count={recommendations.length}>
              {recommendations.length === 0 ? (
                <EmptyHint text="No recommendations yet — evidence is required before anything is suggested." />
              ) : (
                <div className="flex flex-col gap-2">
                  {recommendations.map((recommendation, index) => (
                    <div key={`${recommendation.productId}-${index}`} className="rounded-lg border border-border px-3 py-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold">{recommendation.productName}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${RECOMMENDATION_BADGE[recommendation.kind]?.className ?? 'bg-muted text-foreground/75'}`}>
                          {RECOMMENDATION_BADGE[recommendation.kind]?.label ?? recommendation.kind}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-4 text-muted-foreground/80">{recommendation.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </DetailSection>
          </>
        )}
      </div>
    </Modal>
  )
}

function DetailSection({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-foreground">{title}</h4>
        {count !== undefined && <span className="text-[10px] text-muted-foreground/80">{count}</span>}
      </div>
      {children}
    </section>
  )
}

function EmptyHint({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground/80">{text}</p>
}

function useAddForm(onSaved: () => void) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(path: string, body: Record<string, unknown>) {
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to save')
        return false
      }
      onSaved()
      return true
    } finally {
      setBusy(false)
    }
  }

  return { error, busy, submit }
}

function VariantForm({ businessId, productId, onSaved }: { businessId: string; productId: string; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [sku, setSku] = useState('')
  const [price, setPrice] = useState('')
  const [costPrice, setCostPrice] = useState('')
  const form = useAddForm(onSaved)

  async function handleAdd() {
    if (!name.trim()) return
    const ok = await form.submit(`/api/products/${productId}/variants?businessId=${encodeURIComponent(businessId)}`, {
      name: name.trim(),
      sku: sku.trim() || undefined,
      price: price ? Number(price) : undefined,
      costPrice: costPrice ? Number(costPrice) : undefined,
    })
    if (ok) {
      setName('')
      setSku('')
      setPrice('')
      setCostPrice('')
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-dashed border-input p-3">
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground/80">Add variant</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name *" className="rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
        <input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SKU" className="rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
        <input value={price} onChange={(e) => setPrice(e.target.value)} type="number" min="0" placeholder="Price" className="rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
        <input value={costPrice} onChange={(e) => setCostPrice(e.target.value)} type="number" min="0" placeholder="Cost" className="rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
      </div>
      {form.error && <p className="mt-2 text-[11px] text-destructive">{form.error}</p>}
      <button
        onClick={handleAdd}
        disabled={form.busy || !name.trim()}
        className="mt-2 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-60"
      >
        {form.busy ? 'Adding…' : 'Add variant'}
      </button>
    </div>
  )
}

function AttributeForm({ businessId, productId, onSaved }: { businessId: string; productId: string; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const form = useAddForm(onSaved)

  async function handleAdd() {
    if (!name.trim() || !value.trim()) return
    const ok = await form.submit(`/api/products/${productId}/attributes?businessId=${encodeURIComponent(businessId)}`, {
      name: name.trim(),
      value: value.trim(),
    })
    if (ok) {
      setName('')
      setValue('')
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-input p-3">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name *" className="w-32 rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value *" className="w-32 rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
      <button
        onClick={handleAdd}
        disabled={form.busy || !name.trim() || !value.trim()}
        className="rounded-lg bg-primary px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-60"
      >
        {form.busy ? 'Adding…' : 'Add attribute'}
      </button>
      {form.error && <span className="text-[11px] text-destructive">{form.error}</span>}
    </div>
  )
}

function MediaForm({ businessId, productId, onSaved }: { businessId: string; productId: string; onSaved: () => void }) {
  const [url, setUrl] = useState('')
  const [isPrimary, setIsPrimary] = useState(false)
  const form = useAddForm(onSaved)

  async function handleAdd() {
    if (!url.trim()) return
    const ok = await form.submit(`/api/products/${productId}/media?businessId=${encodeURIComponent(businessId)}`, {
      url: url.trim(),
      isPrimary,
    })
    if (ok) {
      setUrl('')
      setIsPrimary(false)
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-input p-3">
      <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… image URL" className="w-64 rounded-lg border border-input px-2.5 py-2 text-xs outline-none focus:border-ring" />
      <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground/75">
        <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} className="accent-primary" />
        Primary
      </label>
      <button
        onClick={handleAdd}
        disabled={form.busy || !url.trim()}
        className="rounded-lg bg-primary px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-60"
      >
        {form.busy ? 'Adding…' : 'Add media'}
      </button>
      {form.error && <span className="text-[11px] text-destructive">{form.error}</span>}
    </div>
  )
}

function Modal({ title, children, onClose, size = 'md' }: { title: string; children: ReactNode; onClose: () => void; size?: 'md' | 'lg' }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div
        className={`max-h-[90vh] overflow-y-auto rounded-2xl bg-card p-6 shadow-xl ${size === 'lg' ? 'w-full max-w-3xl' : 'w-full max-w-lg'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button onClick={onClose} className="text-muted-foreground/80 hover:text-foreground">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
