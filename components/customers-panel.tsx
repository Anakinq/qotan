'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Mail, MapPin, Pencil, Phone, Plus, Search, ShoppingBag, Sparkles, Users } from 'lucide-react'

interface Customer {
  id: string
  name: string
  phone: string | null
  email: string | null
  address: string | null
  notes: string | null
  status: 'active' | 'inactive'
  created_at: string
  updated_at: string
}

interface OrderSummary {
  id: string
  order_number: string
  status: string
  payment_status: string
  total: number
  currency: string
  created_at: string
}

interface CustomerIntelligence {
  metrics: {
    orderCount: number
    totalSpend: number
    averageOrderValue: number | null
    firstPurchaseAt: string | null
    lastPurchaseAt: string | null
    daysSinceLastPurchase: number | null
    preferredProducts: { productName: string; quantity: number }[]
  }
  segments: string[]
  primary: string | null
}

interface CustomerRecommendation {
  productId: string
  productName: string
  price: number | null
  currency: string
  kind: 'cross_sell' | 'upsell' | 'alternative' | 'frequently_bought'
  reason: string
}

const SEGMENT_LABEL: Record<string, string> = {
  high_value: 'High value',
  at_risk: 'At risk',
  frequent: 'Frequent buyer',
  new: 'New customer',
  active: 'Active',
  inactive: 'Inactive',
}

export function CustomersPanel({ businessId }: { businessId: string }) {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [editing, setEditing] = useState<Customer | 'new' | null>(null)
  const [viewing, setViewing] = useState<Customer | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ businessId, page: '1', pageSize: '100' })
      if (search) params.set('search', search)
      if (statusFilter) params.set('status', statusFilter)

      const response = await fetch(`/api/customers?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to load customers')
        return
      }
      setCustomers(data.data ?? [])
    } catch {
      setError('Unable to load customers')
    } finally {
      setLoading(false)
    }
  }, [businessId, search, statusFilter])

  useEffect(() => {
    const t = window.setTimeout(load, search === '' ? 0 : 300)
    return () => window.clearTimeout(t)
  }, [load, search])

  async function deactivate(customer: Customer) {
    if (!window.confirm(`Deactivate "${customer.name}"? Order history stays intact.`)) return
    const response = await fetch(`/api/customers/${customer.id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    const data = await response.json()
    if (!response.ok) {
      setError(data.error ?? 'Unable to deactivate customer')
      return
    }
    setViewing(null)
    await load()
  }

  return (
    <section>
      <div className="mb-6 flex items-center justify-between gap-3">
        <p className="q-label">
          {customers.length} on file
        </p>
        <button
          onClick={() => setEditing('new')}
          className="flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-white"
        >
          <Plus className="size-3.5" />
          Add customer
        </button>
      </div>

      {error && <div className="mb-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/80" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, phone, or email…"
            className="w-full rounded-lg border border-input py-2.5 pl-9 pr-3 text-xs outline-none focus:border-ring"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {loading ? (
          <p className="p-6 text-xs text-muted-foreground/80">Loading customers…</p>
        ) : customers.length === 0 ? (
          <div className="p-10 text-center">
            <div className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-muted">
              <Users className="size-4 text-muted-foreground/80" />
            </div>
            <h3 className="text-sm font-semibold">No customers yet</h3>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">Add customers so orders can be tracked against a profile.</p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-[.12em] text-muted-foreground/80">
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Contact</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Added</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {customers.map((customer) => (
                <tr key={customer.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setViewing(customer)}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="grid size-8 place-items-center rounded-full bg-primary/12 text-[11px] font-bold text-primary">
                        {customer.name
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((part) => part[0])
                          .join('')
                          .toUpperCase()}
                      </div>
                      <span className="font-semibold text-foreground">{customer.name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-foreground/75">
                    <p>{customer.phone ?? '—'}</p>
                    <p className="text-[11px] text-muted-foreground/80">{customer.email ?? ''}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        customer.status === 'active' ? 'bg-success/12 text-success' : 'bg-muted text-muted-foreground/80'
                      }`}
                    >
                      {customer.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-foreground/75">{new Date(customer.created_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => setEditing(customer)}
                      title="Edit customer"
                      aria-label="Edit customer"
                      className="grid size-9 place-items-center rounded-md text-foreground/75 hover:bg-primary/12 hover:text-primary"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && <CustomerForm businessId={businessId} customer={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={load} />}
      {viewing && <CustomerDetail businessId={businessId} customer={viewing} onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null) }} onDeactivate={deactivate} />}
    </section>
  )
}

function CustomerForm({
  businessId,
  customer,
  onClose,
  onSaved,
}: {
  businessId: string
  customer: Customer | null
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(customer?.name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [email, setEmail] = useState(customer?.email ?? '')
  const [address, setAddress] = useState(customer?.address ?? '')
  const [notes, setNotes] = useState(customer?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit() {
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(
        customer ? `/api/customers/${customer.id}?businessId=${encodeURIComponent(businessId)}` : `/api/customers?businessId=${encodeURIComponent(businessId)}`,
        {
          method: customer ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            phone: phone.trim() || undefined,
            email: email.trim() || undefined,
            address: address.trim() || undefined,
            notes: notes.trim() || undefined,
          }),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to save customer')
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
    <Modal title={customer ? 'Edit customer' : 'Add customer'} onClose={onClose}>
      <div className="grid gap-4">
        <label className="text-xs font-medium text-foreground/75">
          Name *
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Phone
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="e.g. +234 800 000 0000" className={inputClass} />
          </label>
          <label className="text-xs font-medium text-foreground/75">
            Email
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" className={inputClass} />
          </label>
        </div>
        <label className="text-xs font-medium text-foreground/75">
          Address
          <input value={address} onChange={(e) => setAddress(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs font-medium text-foreground/75">
          Notes
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={`resize-none ${inputClass}`} />
        </label>
        {error && <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-input px-4 py-2 text-xs font-semibold text-foreground/75">
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={busy || !name.trim()} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">
            {busy ? 'Saving…' : 'Save customer'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function CustomerDetail({
  businessId,
  customer,
  onClose,
  onEdit,
  onDeactivate,
}: {
  businessId: string
  customer: Customer
  onClose: () => void
  onEdit: () => void
  onDeactivate: (customer: Customer) => void
}) {
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [intelligence, setIntelligence] = useState<CustomerIntelligence | null>(null)
  const [recommendations, setRecommendations] = useState<CustomerRecommendation[]>([])

  useEffect(() => {
    let cancelled = false
    const encodedBusiness = encodeURIComponent(businessId)
    const base = `/api/customers/${customer.id}?businessId=${encodedBusiness}`
    fetch(base)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data.ok) setOrders(data.data.orders ?? [])
      })
      .catch(() => {})
    fetch(`/api/customers/${customer.id}/intelligence?businessId=${encodedBusiness}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data.ok) setIntelligence(data.data)
      })
      .catch(() => {})
    fetch(`/api/customers/${customer.id}/recommendations?businessId=${encodedBusiness}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data.ok) setRecommendations(data.data ?? [])
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [businessId, customer.id])

  return (
    <Modal title="Customer" onClose={onClose}>
      <div className="grid gap-5">
        <div className="flex items-center gap-3">
          <div className="grid size-12 place-items-center rounded-full bg-primary/12 text-sm font-bold text-primary">
            {customer.name
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join('')
              .toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{customer.name}</p>
            <p className="text-[11px] text-muted-foreground/80">Customer since {new Date(customer.created_at).toLocaleDateString()}</p>
          </div>
          <button onClick={onEdit} className="rounded-lg border border-input px-3 py-1.5 text-[11px] font-semibold text-foreground/75">
            Edit
          </button>
        </div>

        <div className="grid gap-2 text-xs text-foreground/75 sm:grid-cols-2">
          {customer.phone && (
            <p className="flex items-center gap-2">
              <Phone className="size-3.5 text-muted-foreground/80" /> {customer.phone}
            </p>
          )}
          {customer.email && (
            <p className="flex items-center gap-2 truncate">
              <Mail className="size-3.5 text-muted-foreground/80" /> {customer.email}
            </p>
          )}
          {customer.address && (
            <p className="flex items-center gap-2 sm:col-span-2">
              <MapPin className="size-3.5 text-muted-foreground/80" /> {customer.address}
            </p>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold">Intelligence</p>
            <Sparkles className="size-3.5 text-muted-foreground/80" />
          </div>
          {loading || intelligence === null ? (
            <p className="text-xs text-muted-foreground/80">Loading intelligence…</p>
          ) : (
            <div className="grid gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(intelligence.segments.length > 0
                  ? [...intelligence.segments].sort((a, b) => (a === intelligence.primary ? -1 : b === intelligence.primary ? 1 : 0))
                  : []
                ).map((segment) => (
                  <span
                    key={segment}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      segment === intelligence.primary
                        ? 'bg-primary/12 text-primary'
                        : 'bg-muted text-foreground/75'
                    }`}
                  >
                    {SEGMENT_LABEL[segment] ?? segment}
                    {segment === intelligence.primary ? ' · priority' : ''}
                  </span>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-muted/50 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">Orders</p>
                  <p className="mt-0.5 text-sm font-semibold">{intelligence.metrics.orderCount}</p>
                </div>
                <div className="rounded-lg bg-muted/50 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">Spend</p>
                  <p className="mt-0.5 text-sm font-semibold">{Number(intelligence.metrics.totalSpend).toLocaleString()}</p>
                </div>
                <div className="rounded-lg bg-muted/50 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-[.12em] text-muted-foreground/80">Avg order</p>
                  <p className="mt-0.5 text-sm font-semibold">
                    {intelligence.metrics.averageOrderValue != null
                      ? Number(intelligence.metrics.averageOrderValue).toLocaleString()
                      : '—'}
                  </p>
                </div>
              </div>
              {intelligence.metrics.preferredProducts.length > 0 && (
                <p className="text-[11px] text-foreground/75">
                  Loves {intelligence.metrics.preferredProducts.slice(0, 3).map((p) => `${p.productName} (${p.quantity}×)`).join(', ')}.
                </p>
              )}
            </div>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold">Recommendations</p>
            <ShoppingBag className="size-3.5 text-muted-foreground/80" />
          </div>
          {loading ? (
            <p className="text-xs text-muted-foreground/80">Loading recommendations…</p>
          ) : recommendations.length === 0 ? (
            <p className="text-xs text-muted-foreground/80">Nothing to recommend yet — suggestions are based on real order history.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {recommendations.map((recommendation) => (
                <div key={recommendation.productId} className="rounded-lg border border-border px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold">{recommendation.productName}</span>
                    <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-semibold text-primary">
                      {recommendation.kind === 'frequently_bought' ? 'Bought again' : recommendation.kind === 'cross_sell' ? 'Cross-sell' : recommendation.kind === 'upsell' ? 'Upsell' : 'Alternative'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-muted-foreground/80">{recommendation.reason}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold">Order history</p>
            <ShoppingBag className="size-3.5 text-muted-foreground/80" />
          </div>
          {loading ? (
            <p className="text-xs text-muted-foreground/80">Loading orders…</p>
          ) : orders.length === 0 ? (
            <p className="text-xs text-muted-foreground/80">No orders for this customer yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {orders.map((order) => (
                <div key={order.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                  <div>
                    <p className="text-xs font-semibold">{order.order_number}</p>
                    <p className="text-[11px] text-muted-foreground/80">{new Date(order.created_at).toLocaleString()}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-semibold">
                      {order.currency} {Number(order.total).toLocaleString()}
                    </p>
                    <p className="text-[11px] capitalize text-muted-foreground/80">{order.status} · {order.payment_status}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {customer.status === 'active' && (
          <button
            onClick={() => onDeactivate(customer)}
            className="rounded-lg border border-destructive/35 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
          >
            Deactivate customer
          </button>
        )}
      </div>
    </Modal>
  )
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-card p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button onClick={onClose} className="text-muted-foreground/80 hover:text-foreground">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
