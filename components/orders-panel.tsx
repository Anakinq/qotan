'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Plus, Search, ShoppingBag, Trash2 } from 'lucide-react'

interface OrderRow {
  id: string
  order_number: string
  status: string
  payment_status: string
  subtotal: number
  discount: number
  total: number
  currency: string
  notes: string | null
  created_at: string
  updated_at: string
  customer: { name: string; phone: string | null; email: string | null } | null
}

interface OrderItem {
  id: string
  product_name: string
  unit_price: number
  quantity: number
  subtotal: number
}

interface PaymentRow {
  id: string
  amount: number
  currency: string
  status: string
  provider: string | null
  provider_reference: string | null
  paid_at: string | null
  created_at: string
}

interface CustomerOption {
  id: string
  name: string
  phone: string | null
}

interface ProductOption {
  id: string
  name: string
  price: number
  currency: string
  availability: string
  status: string
  sku: string | null
  inventory: { quantity: number } | null
}

const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'ready', 'completed', 'cancelled'] as const
const PAYMENT_STATUSES = ['unpaid', 'pending', 'paid', 'failed', 'refunded'] as const

const ORDER_BADGE: Record<string, string> = {
  pending: 'bg-[#fdf3e1] text-[#b9892e]',
  confirmed: 'bg-[#eeefff] text-[#4f4bc9]',
  processing: 'bg-[#e7f2fe] text-[#3a7cc4]',
  ready: 'bg-[#ecf8f3] text-[#4e9e83]',
  completed: 'bg-[#ecf8f3] text-[#4e9e83]',
  cancelled: 'bg-[#f6ebf3] text-[#b4558a]',
}

const PAYMENT_BADGE: Record<string, string> = {
  unpaid: 'bg-[#f1f1f5] text-[#656671]',
  pending: 'bg-[#fdf3e1] text-[#b9892e]',
  paid: 'bg-[#ecf8f3] text-[#4e9e83]',
  failed: 'bg-[#f6ebf3] text-[#b4558a]',
  refunded: 'bg-[#e7f2fe] text-[#3a7cc4]',
}

const ORDER_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'ready', 'completed', 'cancelled'],
  processing: ['ready', 'completed', 'cancelled'],
  ready: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
}

const PAYMENT_TRANSITIONS: Record<string, string[]> = {
  unpaid: ['pending', 'paid', 'failed'],
  pending: ['paid', 'failed', 'unpaid'],
  paid: ['refunded'],
  failed: ['pending', 'unpaid', 'paid'],
  refunded: [],
}

export function OrdersPanel({ businessId }: { businessId: string }) {
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [paymentFilter, setPaymentFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [viewing, setViewing] = useState<OrderRow | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ businessId, page: '1', pageSize: '100' })
      if (search) params.set('search', search)
      if (statusFilter) params.set('status', statusFilter)
      if (paymentFilter) params.set('paymentStatus', paymentFilter)

      const response = await fetch(`/api/orders?${params.toString()}`)
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to load orders')
        return
      }
      setOrders(data.data ?? [])
    } catch {
      setError('Unable to load orders')
    } finally {
      setLoading(false)
    }
  }, [businessId, search, statusFilter, paymentFilter])

  useEffect(() => {
    const t = window.setTimeout(load, search === '' ? 0 : 300)
    return () => window.clearTimeout(t)
  }, [load, search])

  const totals = useMemo(() => {
    const total = orders.filter((o) => !['cancelled', 'completed'].includes(o.status)).reduce((sum, o) => sum + Number(o.total), 0)
    const completed = orders.filter((o) => o.status === 'completed').reduce((sum, o) => sum + Number(o.total), 0)
    return { openValue: total, completedValue: completed }
  }, [orders])

  return (
    <section>
      <div className="mb-6 flex items-end justify-between">
        <div>
          <h2 className="text-[25px] font-semibold tracking-[-.04em]">Orders</h2>
          <p className="mt-1 text-[13px] text-[#898a96]">
            {orders.length} order{orders.length === 1 ? '' : 's'} · open value {totals.openValue.toLocaleString()} {orders[0]?.currency ?? 'NGN'}.
          </p>
        </div>
        <button
          onClick={() => setCreating(true)}
          className="flex items-center gap-1.5 rounded-lg bg-[#5956d6] px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Plus className="size-3.5" />
          New order
        </button>
      </div>

      {error && <div className="mb-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{error}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#9b9ca6]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order number or customer…"
            className="w-full rounded-lg border border-[#e5e5eb] py-2.5 pl-9 pr-3 text-xs outline-none focus:border-[#5956d6]"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]"
        >
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((status) => (
            <option key={status} value={status} className="capitalize">
              {status}
            </option>
          ))}
        </select>
        <select
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value)}
          className="rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]"
        >
          <option value="">All payments</option>
          {PAYMENT_STATUSES.map((status) => (
            <option key={status} value={status} className="capitalize">
              {status}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#e8e8ee] bg-white">
        {loading ? (
          <p className="p-6 text-xs text-[#999aa5]">Loading orders…</p>
        ) : orders.length === 0 ? (
          <div className="p-10 text-center">
            <div className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-[#f1f1f5]">
              <ShoppingBag className="size-4 text-[#9a9ba7]" />
            </div>
            <h3 className="text-sm font-semibold">No orders yet</h3>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-[#898a96]">Create your first order to track sales and fulfillment.</p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#eeeef2] text-[10px] uppercase tracking-[.12em] text-[#9a9ba7]">
                <th className="px-4 py-3 font-semibold">Order</th>
                <th className="px-4 py-3 font-semibold">Customer</th>
                <th className="px-4 py-3 font-semibold">Total</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Payment</th>
                <th className="px-4 py-3 font-semibold">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f4f4f8]">
              {orders.map((order) => (
                <tr key={order.id} className="cursor-pointer hover:bg-[#fafaff]" onClick={() => setViewing(order)}>
                  <td className="px-4 py-3 font-semibold text-[#202127]">{order.order_number}</td>
                  <td className="px-4 py-3 text-[#656671]">{order.customer?.name ?? 'Walk-in'}</td>
                  <td className="px-4 py-3 font-medium">
                    {order.currency} {Number(order.total).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${ORDER_BADGE[order.status] ?? 'bg-[#f1f1f5] text-[#656671]'}`}>
                      {order.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${PAYMENT_BADGE[order.payment_status] ?? 'bg-[#f1f1f5] text-[#656671]'}`}>
                      {order.payment_status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[#656671]">{new Date(order.created_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating && <CreateOrderModal businessId={businessId} onClose={() => setCreating(false)} onSaved={load} />}
      {viewing && <OrderDetail businessId={businessId} order={viewing} onClose={() => setViewing(null)} onSaved={load} />}
    </section>
  )
}

function CreateOrderModal({ businessId, onClose, onSaved }: { businessId: string; onClose: () => void; onSaved: () => void }) {
  const [customers, setCustomers] = useState<CustomerOption[]>([])
  const [products, setProducts] = useState<ProductOption[]>([])
  const [customerId, setCustomerId] = useState('')
  const [items, setItems] = useState<{ productId: string; quantity: string }[]>([{ productId: '', quantity: '1' }])
  const [discount, setDiscount] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([
      fetch(`/api/customers?businessId=${encodeURIComponent(businessId)}&page=1&pageSize=100`).then((r) => r.json()),
      fetch(`/api/products?businessId=${encodeURIComponent(businessId)}&page=1&pageSize=100`).then((r) => r.json()),
    ]).then(([customerData, productData]) => {
      if (customerData.ok) setCustomers((customerData.data ?? []).filter((c: CustomerOption) => c.id))
      if (productData.ok)
        setProducts(
          (productData.data ?? []).filter(
            (p: ProductOption) => p.status === 'active' && p.availability === 'available',
          ),
        )
    })
  }, [businessId])

  const currency = items[0] && products.find((p) => p.id === items[0].productId)?.currency ? products.find((p) => p.id === items[0].productId)?.currency ?? 'NGN' : 'NGN'

  const subtotal = useMemo(
    () =>
      items.reduce((sum, item) => {
        const product = products.find((p) => p.id === item.productId)
        const quantity = Number(item.quantity) || 0
        return sum + (product ? Number(product.price) * quantity : 0)
      }, 0),
    [items, products],
  )
  const discountValue = Number(discount) || 0
  const total = Math.max(subtotal - discountValue, 0)

  function updateItem(index: number, patch: Partial<(typeof items)[number]>) {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  async function createOrder() {
    if (!customerId) {
      setError('Choose a customer')
      return
    }
    const lineItems = items
      .filter((item) => item.productId)
      .map((item) => ({ productId: item.productId, quantity: Number(item.quantity) || 1 }))
    if (lineItems.length === 0) {
      setError('Add at least one product')
      return
    }
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(`/api/orders?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          customerId,
          items: lineItems,
          discount: discountValue || undefined,
          notes: notes.trim() || undefined,
          currency,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to create order')
        return
      }
      onSaved()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const inputClass = 'w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]'

  return (
    <Modal title="New order" onClose={onClose}>
      <div className="grid gap-4">
        <label className="text-xs font-medium text-[#656671]">
          Customer *
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={`mt-2 ${inputClass}`}>
            <option value="">Choose a customer…</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
                {customer.phone ? ` · ${customer.phone}` : ''}
              </option>
            ))}
          </select>
        </label>

        <div>
          <p className="mb-2 text-xs font-medium text-[#656671]">Items *</p>
          <div className="flex flex-col gap-2">
            {items.map((item, index) => {
              const product = products.find((p) => p.id === item.productId)
              const inStock = product?.inventory ? product.inventory.quantity : 0
              return (
                <div key={index} className="flex items-center gap-2">
                  <select
                    value={item.productId}
                    onChange={(e) => updateItem(index, { productId: e.target.value, quantity: '1' })}
                    className={`flex-1 ${inputClass}`}
                  >
                    <option value="">Choose a product…</option>
                    {products.map((productOption) => (
                      <option key={productOption.id} value={productOption.id} disabled={productOption.inventory !== null && productOption.inventory.quantity <= 0}>
                        {productOption.name} — {productOption.currency} {Number(productOption.price).toLocaleString()}
                        {productOption.inventory !== null ? ` (${productOption.inventory.quantity} in stock)` : ''}
                      </option>
                    ))}
                  </select>
                  <input
                    value={item.quantity}
                    onChange={(e) => updateItem(index, { quantity: e.target.value })}
                    type="number"
                    min="1"
                    max={inStock > 0 ? inStock : undefined}
                    className={`w-20 ${inputClass}`}
                  />
                  {items.length > 1 && (
                    <button onClick={() => setItems((current) => current.filter((_, i) => i !== index))} className="rounded-md p-1.5 text-[#9b9ca6] hover:text-[#b4553f]">
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <button
            onClick={() => setItems((current) => [...current, { productId: '', quantity: '1' }])}
            className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#5956d6]"
          >
            <Plus className="size-3.5" />
            Add another item
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <label className="text-xs font-medium text-[#656671]">
            Discount ({currency})
            <input value={discount} onChange={(e) => setDiscount(e.target.value)} type="number" min="0" step="0.01" className={`mt-2 ${inputClass}`} />
          </label>
          <div className="flex flex-col justify-end">
            <p className="text-xs font-medium text-[#656671]">Total</p>
            <p className="mt-2 rounded-lg border border-[#eeefff] bg-[#fafaff] px-3 py-2.5 text-sm font-semibold">
              {currency} {total.toLocaleString()}
            </p>
          </div>
        </div>

        <label className="text-xs font-medium text-[#656671]">
          Notes
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={`mt-2 resize-none ${inputClass}`} />
        </label>

        {error && <div className="rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{error}</div>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-[#e5e5eb] px-4 py-2 text-xs font-semibold text-[#656671]">
            Cancel
          </button>
          <button
            onClick={createOrder}
            disabled={busy || !customerId}
            className="rounded-lg bg-[#5956d6] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
          >
            {busy ? 'Creating…' : `Create order · ${currency} ${total.toLocaleString()}`}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function OrderDetail({ businessId, order, onClose, onSaved }: { businessId: string; order: OrderRow; onClose: () => void; onSaved: () => void }) {
  const [detail, setDetail] = useState<{ items: OrderItem[]; payments: PaymentRow[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState(order.notes ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/orders/${order.id}?businessId=${encodeURIComponent(businessId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) {
          if (data.ok) setDetail({ items: data.data.items ?? [], payments: data.data.payments ?? [] })
          else setError(data.error ?? 'Unable to load order')
        }
      })
      .catch(() => {
        if (!cancelled) setError('Unable to load order')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [businessId, order.id])

  async function transition(update: { status?: string; paymentStatus?: string }) {
    setError(null)
    setBusy(true)
    try {
      const response = await fetch(`/api/orders/${order.id}?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...update, notes: notes.trim() || undefined }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to update order')
        return
      }
      onSaved()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const nextStatuses = ORDER_TRANSITIONS[order.status] ?? []
  const nextPayments = PAYMENT_TRANSITIONS[order.payment_status] ?? []

  return (
    <Modal title={order.order_number} onClose={onClose}>
      <div className="grid gap-5">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize ${ORDER_BADGE[order.status] ?? 'bg-[#f1f1f5] text-[#656671]'}`}>
            {order.status}
          </span>
          <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold capitalize ${PAYMENT_BADGE[order.payment_status] ?? 'bg-[#f1f1f5] text-[#656671]'}`}>
            payment: {order.payment_status}
          </span>
        </div>

        {error && <div className="rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{error}</div>}

        <div className="grid grid-cols-2 gap-3 text-xs text-[#656671]">
          <div>
            <p className="text-[10px] uppercase tracking-[.12em] text-[#9a9ba7]">Customer</p>
            <p className="mt-1 font-medium text-[#202127]">{order.customer?.name ?? 'Walk-in'}</p>
            {order.customer?.phone && <p className="text-[11px]">{order.customer.phone}</p>}
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-[.12em] text-[#9a9ba7]">Created</p>
            <p className="mt-1 font-medium text-[#202127]">{new Date(order.created_at).toLocaleString()}</p>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-[#656671]">Items</p>
          {loading ? (
            <p className="text-xs text-[#999aa5]">Loading items…</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {(detail?.items ?? []).map((item) => (
                <div key={item.id} className="flex items-center justify-between rounded-lg border border-[#f1f1f5] px-3 py-2">
                  <div>
                    <p className="text-xs font-semibold">{item.product_name}</p>
                    <p className="text-[10px] text-[#9b9ca6]">
                      {item.quantity} × {order.currency} {Number(item.unit_price).toLocaleString()}
                    </p>
                  </div>
                  <p className="text-xs font-medium">
                    {order.currency} {Number(item.subtotal).toLocaleString()}
                  </p>
                </div>
              ))}
              <div className="mt-1 space-y-1 border-t border-[#f1f1f5] pt-2 text-right text-xs">
                <p className="text-[#656671]">
                  Subtotal <span className="ml-2 font-medium">{order.currency} {Number(order.subtotal).toLocaleString()}</span>
                </p>
                {Number(order.discount) > 0 && (
                  <p className="text-[#b4553f]">
                    Discount <span className="ml-2 font-medium">−{order.currency} {Number(order.discount).toLocaleString()}</span>
                  </p>
                )}
                <p className="font-semibold text-[#202127]">
                  Total <span className="ml-2">{order.currency} {Number(order.total).toLocaleString()}</span>
                </p>
              </div>
            </div>
          )}
        </div>

        {nextStatuses.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium text-[#656671]">Update status</p>
            <div className="flex flex-wrap gap-2">
              {nextStatuses.map((status) => (
                <button
                  key={status}
                  onClick={() => transition({ status })}
                  disabled={busy}
                  className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold capitalize disabled:opacity-60 ${
                    status === 'cancelled' ? 'border border-[#f3d4cd] text-[#b4553f] hover:bg-[#fff3f0]' : 'bg-[#eeefff] text-[#4f4bc9] hover:bg-[#e2e3ff]'
                  }`}
                >
                  {status === 'confirmed' ? 'Confirm' : status === 'ready' ? 'Mark ready' : status === 'completed' ? 'Complete' : status}
                </button>
              ))}
            </div>
          </div>
        )}

        {nextPayments.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium text-[#656671]">Payment status</p>
            <div className="flex flex-wrap gap-2">
              {nextPayments.map((paymentStatus) => (
                <button
                  key={paymentStatus}
                  onClick={() => transition({ paymentStatus })}
                  disabled={busy}
                  className="rounded-lg border border-[#e5e5eb] px-3 py-1.5 text-[11px] font-semibold capitalize text-[#656671] hover:bg-[#f7f7fa] disabled:opacity-60"
                >
                  {paymentStatus}
                </button>
              ))}
            </div>
          </div>
        )}

        {(detail?.payments?.length ?? 0) > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium text-[#656671]">Payments recorded</p>
            <div className="flex flex-col gap-1.5">
              {detail?.payments.map((payment) => (
                <div key={payment.id} className="flex items-center justify-between rounded-lg border border-[#f1f1f5] px-3 py-2 text-xs">
                  <span>
                    {payment.currency} {Number(payment.amount).toLocaleString()} · {payment.status}
                  </span>
                  <span className="text-[10px] text-[#9b9ca6]">{new Date(payment.created_at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <label className="text-xs font-medium text-[#656671]">
          Notes
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="mt-2 w-full resize-none rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]"
          />
        </label>

        <div className="flex justify-end">
          <button
            onClick={() => transition({})}
            disabled={busy}
            className="rounded-lg border border-[#e5e5eb] px-4 py-2 text-xs font-semibold text-[#656671] disabled:opacity-60"
          >
            Save notes
          </button>
        </div>
      </div>
    </Modal>
  )
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button onClick={onClose} className="text-[#9b9ca6] hover:text-[#202127]">✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
