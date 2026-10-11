'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen, Download, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react'

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  ready: { label: 'Ready', className: 'bg-success/12 text-success' },
  processing: { label: 'Processing', className: 'bg-warning/12 text-warning' },
  uploaded: { label: 'Uploaded', className: 'bg-muted text-foreground/75' },
  failed: { label: 'Failed', className: 'bg-chart-3/12 text-chart-3' },
}

const POLICY_TYPES = ['return', 'refund', 'cancellation', 'delivery', 'payment', 'privacy', 'customer_service', 'other'] as const

const TABS = [
  { id: 'info', label: 'Business info' },
  { id: 'hours', label: 'Hours' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'payment', label: 'Payment' },
  { id: 'faqs', label: 'FAQs' },
  { id: 'policies', label: 'Policies' },
  { id: 'documents', label: 'Documents' },
  { id: 'search', label: 'Search' },
]

async function jsonFetch(url: string, init?: Parameters<typeof fetch>[1]) {
  const response = await fetch(url, init)
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, status: response.status, data }
}

export function KnowledgePanel({ businessId }: { businessId: string }) {
  const [tab, setTab] = useState('info')

  return (
    <section>
      <div className="mb-6 flex flex-wrap items-center gap-1 border-b border-border">
        {TABS.map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`-mb-px border-b-2 px-3 py-2.5 text-xs font-semibold ${
              tab === item.id ? 'border-ring text-primary' : 'border-transparent text-foreground/75 hover:text-foreground'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'info' && <ProfileTab businessId={businessId} />}
      {tab === 'hours' && <HoursTab businessId={businessId} />}
      {tab === 'delivery' && <DeliveryTab businessId={businessId} />}
      {tab === 'payment' && <PaymentTab businessId={businessId} />}
      {tab === 'faqs' && <FaqsTab businessId={businessId} />}
      {tab === 'policies' && <PoliciesTab businessId={businessId} />}
      {tab === 'documents' && <DocumentsTab businessId={businessId} />}
      {tab === 'search' && <SearchTab businessId={businessId} />}
    </section>
  )
}

function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null
  return <div className="mb-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{message}</div>
}

function SuccessBanner({ message }: { message: string | null }) {
  if (!message) return null
  return <div className="mb-4 rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-xs text-success">{message}</div>
}

const inputClass = 'mt-2 w-full rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring'

// ---------------------------------------------------------------------------
// Business info
// ---------------------------------------------------------------------------

function ProfileTab({ businessId }: { businessId: string }) {
  const [form, setForm] = useState({
    phone: '',
    email: '',
    website: '',
    address: '',
    city: '',
    state: '',
    country: '',
    timezone: '',
    currency: '',
    industry: '',
    supportEmail: '',
    supportPhone: '',
  })
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    jsonFetch(`/api/business/profile?businessId=${encodeURIComponent(businessId)}`).then((res) => {
      if (cancelled) return
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to load business profile')
        return
      }
      const profile = res.data.profile ?? {}
      setForm((prev) => ({
        ...prev,
        phone: profile.phone ?? '',
        email: profile.email ?? '',
        website: profile.website ?? '',
        address: profile.address ?? '',
        city: profile.city ?? '',
        state: profile.state ?? '',
        country: profile.country ?? '',
        timezone: profile.timezone ?? '',
        currency: profile.currency ?? '',
        industry: profile.industry ?? '',
        supportEmail: profile.support_email ?? '',
        supportPhone: profile.support_phone ?? '',
      }))
      setLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [businessId])

  async function handleSubmit() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/profile?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(form.phone ? { phone: form.phone } : { phone: null }),
          ...(form.email ? { email: form.email } : { email: null }),
          ...(form.website ? { website: form.website } : { website: null }),
          ...(form.address ? { address: form.address } : { address: null }),
          ...(form.city ? { city: form.city } : { city: null }),
          ...(form.state ? { state: form.state } : { state: null }),
          ...(form.country ? { country: form.country } : { country: null }),
          ...(form.timezone ? { timezone: form.timezone } : { timezone: null }),
          ...(form.currency ? { currency: form.currency } : { currency: null }),
          ...(form.industry ? { industry: form.industry } : { industry: null }),
          ...(form.supportEmail ? { supportEmail: form.supportEmail } : { supportEmail: null }),
          ...(form.supportPhone ? { supportPhone: form.supportPhone } : { supportPhone: null }),
        }),
      })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to save profile')
        return
      }
      setMessage('Business profile saved')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-3xl rounded-xl border border-border bg-card p-5">
      <ErrorBanner message={error} />
      <SuccessBanner message={message} />
      {!loaded && !error ? (
        <p className="text-xs text-muted-foreground/80">Loading…</p>
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-medium text-foreground/75">
              Phone
              <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Email
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
            </label>
          </div>
          <label className="text-xs font-medium text-foreground/75">
            Website
            <input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://…" className={inputClass} />
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="text-xs font-medium text-foreground/75">
              Address
              <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              City
              <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              State / Region
              <input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className={inputClass} />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="text-xs font-medium text-foreground/75">
              Country
              <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value.toUpperCase() })} maxLength={2} placeholder="NG" className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Timezone
              <input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} placeholder="Africa/Lagos" className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Currency
              <input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} maxLength={3} placeholder="NGN" className={inputClass} />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-medium text-foreground/75">
              Industry
              <input value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Support email
              <input type="email" value={form.supportEmail} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} className={inputClass} />
            </label>
          </div>
          <div className="flex justify-end">
            <button onClick={handleSubmit} disabled={busy} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
              {busy ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Hours
// ---------------------------------------------------------------------------

interface HourRow {
  id: string
  day_of_week: number
  open_time: string
  close_time: string
  is_closed: boolean
  label: string | null
}

function HoursTab({ businessId }: { businessId: string }) {
  const [hours, setHours] = useState<HourRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newDay, setNewDay] = useState(1)
  const [newOpen, setNewOpen] = useState('09:00')
  const [newClose, setNewClose] = useState('17:00')
  const [newLabel, setNewLabel] = useState('')

  const load = useCallback(async () => {
    setError(null)
    const res = await jsonFetch(`/api/business/hours?businessId=${encodeURIComponent(businessId)}`)
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to load hours')
      return
    }
    setHours(res.data.data ?? [])
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function addPeriod() {
    setError(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/hours?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dayOfWeek: newDay, openTime: newOpen, closeTime: newClose, label: newLabel || undefined }),
      })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to add hours')
        return
      }
      setNewLabel('')
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function removePeriod(id: string) {
    if (!window.confirm('Remove this opening period?')) return
    const res = await jsonFetch(`/api/business/hours/${id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to remove hours')
      return
    }
    await load()
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <div className="rounded-xl border border-border bg-card p-5">
        <ErrorBanner message={error} />
        <h3 className="text-sm font-semibold">Weekly schedule</h3>
        <p className="mt-1 text-xs text-muted-foreground/80">Multiple periods per day are supported.</p>
        <div className="mt-4 flex flex-col gap-2">
          {Array.from({ length: 7 }, (_, i) => i + 1).map((day) => {
            const rows = hours.filter((h) => h.day_of_week === day)
            return (
              <div key={day} className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5">
                <span className="w-24 shrink-0 pt-0.5 text-xs font-semibold text-foreground">{DAY_NAMES[day - 1]}</span>
                <div className="flex flex-1 flex-wrap gap-1.5">
                  {rows.length === 0 && <span className="text-xs text-muted-foreground/80">No hours set</span>}
                  {rows.map((row) => (
                    <span key={row.id} className="inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-[11px] font-medium text-foreground/75">
                      {row.is_closed ? 'Closed' : `${row.open_time}–${row.close_time}`}
                      {row.label && <span className="text-muted-foreground/80">· {row.label}</span>}
                      <button onClick={() => removePeriod(row.id)} title="Remove period" className="text-muted-foreground/80 hover:text-destructive">
                        <Trash2 className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="h-fit rounded-xl border border-border bg-card p-5">
        <h3 className="text-sm font-semibold">Add opening period</h3>
        <div className="mt-4 grid gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Day
            <select value={newDay} onChange={(e) => setNewDay(Number(e.target.value))} className={inputClass}>
              {DAY_NAMES.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="text-xs font-medium text-foreground/75">
              Opens
              <input type="time" value={newOpen} onChange={(e) => setNewOpen(e.target.value)} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Closes
              <input type="time" value={newClose} onChange={(e) => setNewClose(e.target.value)} className={inputClass} />
            </label>
          </div>
          <label className="text-xs font-medium text-foreground/75">
            Label <span className="font-normal text-muted-foreground/80">(optional)</span>
            <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="e.g. Lunch break" className={inputClass} />
          </label>
          <button onClick={addPeriod} disabled={busy} className="flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
            <Plus className="size-3.5" />
            {busy ? 'Adding…' : 'Add period'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

interface ZoneRow {
  id: string
  name: string
  fee: number
  free_delivery_threshold: number | null
  estimated_minutes: number | null
  is_active: boolean
}

function DeliveryTab({ businessId }: { businessId: string }) {
  const [config, setConfig] = useState({
    deliveryAvailable: true,
    deliveryFee: '',
    freeDeliveryThreshold: '',
    estimatedMinutes: '',
    notes: '',
  })
  const [zones, setZones] = useState<ZoneRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [zoneName, setZoneName] = useState('')
  const [zoneFee, setZoneFee] = useState('')

  const load = useCallback(async () => {
    setError(null)
    const res = await jsonFetch(`/api/business/delivery?businessId=${encodeURIComponent(businessId)}`)
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to load delivery configuration')
      return
    }
    const delivery = res.data.delivery
    setConfig((prev) => ({
      ...prev,
      deliveryAvailable: delivery ? delivery.delivery_available : true,
      deliveryFee: delivery?.delivery_fee != null ? String(delivery.delivery_fee) : '',
      freeDeliveryThreshold: delivery?.free_delivery_threshold != null ? String(delivery.free_delivery_threshold) : '',
      estimatedMinutes: delivery?.estimated_minutes != null ? String(delivery.estimated_minutes) : '',
      notes: delivery?.notes ?? '',
    }))
    setZones(res.data.zones ?? [])
    setLoaded(true)
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function saveConfig() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/delivery?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deliveryAvailable: config.deliveryAvailable,
          ...(config.deliveryFee ? { deliveryFee: Number(config.deliveryFee) } : {}),
          ...(config.freeDeliveryThreshold ? { freeDeliveryThreshold: Number(config.freeDeliveryThreshold) } : { freeDeliveryThreshold: null }),
          ...(config.estimatedMinutes ? { estimatedMinutes: Number(config.estimatedMinutes) } : { estimatedMinutes: null }),
          ...(config.notes ? { notes: config.notes } : { notes: null }),
        }),
      })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to save delivery configuration')
        return
      }
      setMessage('Delivery configuration saved')
    } finally {
      setBusy(false)
    }
  }

  async function addZone() {
    if (!zoneName.trim() || !zoneFee) return
    setError(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/delivery/zones?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: zoneName.trim(), fee: Number(zoneFee) }),
      })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to add delivery zone')
        return
      }
      setZoneName('')
      setZoneFee('')
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function removeZone(id: string) {
    if (!window.confirm('Delete this delivery zone?')) return
    const res = await jsonFetch(`/api/business/delivery/zones/${id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to delete zone')
      return
    }
    await load()
  }

  async function toggleZone(zone: ZoneRow) {
    const res = await jsonFetch(`/api/business/delivery/zones/${zone.id}?businessId=${encodeURIComponent(businessId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: !zone.is_active }),
    })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to update zone')
      return
    }
    await load()
  }

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <div className="rounded-xl border border-border bg-card p-5">
        <ErrorBanner message={error} />
        <SuccessBanner message={message} />
        <h3 className="text-sm font-semibold">Delivery configuration</h3>
        <p className="mt-1 text-xs text-muted-foreground/80">Defaults used when a customer is outside a named zone.</p>
        {!loaded && !error ? (
          <p className="mt-4 text-xs text-muted-foreground/80">Loading…</p>
        ) : (
          <div className="mt-4 grid gap-4">
            <label className="flex items-center gap-2 text-xs font-medium text-foreground/75">
              <input
                type="checkbox"
                checked={config.deliveryAvailable}
                onChange={(e) => setConfig({ ...config, deliveryAvailable: e.target.checked })}
                className="size-4 rounded border-input accent-primary"
              />
              Delivery available
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="text-xs font-medium text-foreground/75">
                Delivery fee
                <input value={config.deliveryFee} onChange={(e) => setConfig({ ...config, deliveryFee: e.target.value })} type="number" min="0" step="0.01" className={inputClass} />
              </label>
              <label className="text-xs font-medium text-foreground/75">
                Free delivery over
                <input value={config.freeDeliveryThreshold} onChange={(e) => setConfig({ ...config, freeDeliveryThreshold: e.target.value })} type="number" min="0" step="0.01" className={inputClass} />
              </label>
            </div>
            <label className="text-xs font-medium text-foreground/75">
              Estimated delivery (minutes)
              <input value={config.estimatedMinutes} onChange={(e) => setConfig({ ...config, estimatedMinutes: e.target.value })} type="number" min="1" className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Notes
              <textarea value={config.notes} onChange={(e) => setConfig({ ...config, notes: e.target.value })} rows={3} className={`resize-none ${inputClass}`} />
            </label>
            <button onClick={saveConfig} disabled={busy} className="w-fit rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
              {busy ? 'Saving…' : 'Save configuration'}
            </button>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-border bg-card p-5">
        <h3 className="text-sm font-semibold">Delivery zones</h3>
        <p className="mt-1 text-xs text-muted-foreground/80">Named zones override the default fee.</p>
        <div className="mt-4 flex flex-col gap-2">
          {zones.length === 0 && <p className="text-xs text-muted-foreground/80">No zones yet.</p>}
          {zones.map((zone) => (
            <div key={zone.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-foreground">{zone.name}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground/80">
                  Fee {zone.fee} · {zone.estimated_minutes ? `${zone.estimated_minutes} min` : 'no ETA'}
                  {zone.free_delivery_threshold != null && ` · free over ${zone.free_delivery_threshold}`}
                </p>
              </div>
              <button
                onClick={() => toggleZone(zone)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${zone.is_active ? 'bg-success/12 text-success' : 'bg-muted text-muted-foreground/80'}`}
              >
                {zone.is_active ? 'Active' : 'Inactive'}
              </button>
              <button onClick={() => removeZone(zone.id)} title="Delete zone" className="rounded-md p-1.5 text-foreground/75 hover:bg-destructive/10 hover:text-destructive">
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-end gap-2">
          <label className="flex-1 text-xs font-medium text-foreground/75">
            Zone name
            <input value={zoneName} onChange={(e) => setZoneName(e.target.value)} placeholder="e.g. Surulere" className={inputClass} />
          </label>
          <label className="w-24 text-xs font-medium text-foreground/75">
            Fee
            <input value={zoneFee} onChange={(e) => setZoneFee(e.target.value)} type="number" min="0" step="0.01" className={inputClass} />
          </label>
          <button onClick={addZone} disabled={busy || !zoneName.trim() || !zoneFee} className="rounded-lg bg-primary px-3.5 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
            Add
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Payment
// ---------------------------------------------------------------------------

function PaymentTab({ businessId }: { businessId: string }) {
  const [form, setForm] = useState({
    acceptedMethods: '',
    bankName: '',
    accountName: '',
    accountNumber: '',
    paymentInstructions: '',
  })
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    jsonFetch(`/api/business/payment?businessId=${encodeURIComponent(businessId)}`).then((res) => {
      if (cancelled) return
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to load payment information')
        return
      }
      const info = res.data
      setForm((prev) => ({
        ...prev,
        acceptedMethods: (info?.accepted_methods ?? []).join(', '),
        bankName: info?.bank_name ?? '',
        accountName: info?.account_name ?? '',
        accountNumber: info?.account_number ?? '',
        paymentInstructions: info?.payment_instructions ?? '',
      }))
      setLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [businessId])

  async function handleSubmit() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/payment?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          acceptedMethods: form.acceptedMethods.split(',').map((s) => s.trim()).filter(Boolean),
          ...(form.bankName ? { bankName: form.bankName } : { bankName: null }),
          ...(form.accountName ? { accountName: form.accountName } : { accountName: null }),
          ...(form.accountNumber ? { accountNumber: form.accountNumber } : { accountNumber: null }),
          ...(form.paymentInstructions ? { paymentInstructions: form.paymentInstructions } : { paymentInstructions: null }),
        }),
      })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to save payment information')
        return
      }
      setMessage('Payment information saved')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid max-w-3xl gap-4">
    <div className="rounded-xl border border-border bg-card p-5">
      <ErrorBanner message={error} />
      <SuccessBanner message={message} />
      <h3 className="text-sm font-semibold">How customers pay you</h3>
      <p className="mt-1 text-xs text-muted-foreground/80">
        Used by the AI assistant to explain payment methods. Never store API keys or passwords here — use Integrations.
      </p>
      {!loaded && !error ? (
        <p className="mt-4 text-xs text-muted-foreground/80">Loading…</p>
      ) : (
        <div className="mt-4 grid gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Accepted methods <span className="font-normal text-muted-foreground/80">(comma separated)</span>
            <input value={form.acceptedMethods} onChange={(e) => setForm({ ...form, acceptedMethods: e.target.value })} placeholder="Bank transfer, Cash on delivery, Card" className={inputClass} />
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="text-xs font-medium text-foreground/75">
              Bank name
              <input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Account name
              <input value={form.accountName} onChange={(e) => setForm({ ...form, accountName: e.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-medium text-foreground/75">
              Account number
              <input value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} inputMode="numeric" className={inputClass} />
            </label>
          </div>
          <label className="text-xs font-medium text-foreground/75">
            Payment instructions
            <textarea value={form.paymentInstructions} onChange={(e) => setForm({ ...form, paymentInstructions: e.target.value })} rows={4} className={`resize-none ${inputClass}`} />
          </label>
          <div className="flex justify-end">
            <button onClick={handleSubmit} disabled={busy} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
              {busy ? 'Saving…' : 'Save payment information'}
            </button>
          </div>
        </div>
      )}
    </div>
    <PaystackCard businessId={businessId} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Paystack (online payments)
// ---------------------------------------------------------------------------

function PaystackCard({ businessId }: { businessId: string }) {
  const [configured, setConfigured] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [secretKey, setSecretKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    jsonFetch(`/api/business/paystack?businessId=${encodeURIComponent(businessId)}`).then((res) => {
      if (cancelled) return
      if (res.ok) setConfigured(Boolean(res.data?.data?.configured))
      setLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [businessId])

  async function handleSave() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/paystack?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secretKey: secretKey.trim() }),
      })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to save Paystack secret key')
        return
      }
      setConfigured(true)
      setSecretKey('')
      setMessage('Paystack connected — customers can now pay with a payment link')
    } finally {
      setBusy(false)
    }
  }

  async function handleDisconnect() {
    setError(null)
    setMessage(null)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/paystack?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to disconnect Paystack')
        return
      }
      setConfigured(false)
      setMessage('Paystack disconnected')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <ErrorBanner message={error} />
      <SuccessBanner message={message} />
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Online payments (Paystack)</h3>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${configured ? 'bg-success/12 text-success' : 'bg-muted text-foreground/75'}`}>
          {configured ? 'Connected' : 'Not connected'}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground/80">
        Store your Paystack secret key so the AI can create secure payment links for orders. The key is kept in Supabase Vault and never shown again.
      </p>
      {!loaded ? (
        <p className="mt-4 text-xs text-muted-foreground/80">Loading…</p>
      ) : (
        <div className="mt-4 grid gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Secret key
            <input
              type="password"
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder="sk_live_… or sk_test_…"
              autoComplete="off"
              className={inputClass}
            />
          </label>
          <div className="flex justify-end gap-2">
            {configured && (
              <button onClick={handleDisconnect} disabled={busy} className="rounded-lg border border-border px-4 py-2.5 text-xs font-semibold text-foreground/75 disabled:opacity-60">
                Disconnect
              </button>
            )}
            <button onClick={handleSave} disabled={busy || secretKey.trim().length < 8} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
              {busy ? 'Saving…' : configured ? 'Replace key' : 'Connect Paystack'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// FAQs
// ---------------------------------------------------------------------------

interface FaqRow {
  id: string
  question: string
  answer: string
  category: string | null
  position: number
  is_active: boolean
}

function FaqsTab({ businessId }: { businessId: string }) {
  const [faqs, setFaqs] = useState<FaqRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<FaqRow | 'new' | null>(null)

  const load = useCallback(async () => {
    setError(null)
    const res = await jsonFetch(`/api/business/faqs?businessId=${encodeURIComponent(businessId)}&page=1&pageSize=100`)
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to load FAQs')
      return
    }
    setFaqs(res.data.data ?? [])
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function toggleActive(faq: FaqRow) {
    const res = await jsonFetch(`/api/business/faqs/${faq.id}?businessId=${encodeURIComponent(businessId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: !faq.is_active }),
    })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to update FAQ')
      return
    }
    await load()
  }

  async function removeFaq(faq: FaqRow) {
    if (!window.confirm(`Delete "${faq.question}"?`)) return
    const res = await jsonFetch(`/api/business/faqs/${faq.id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to delete FAQ')
      return
    }
    await load()
  }

  return (
    <div>
      <ErrorBanner message={error} />
      <div className="mb-4 flex justify-end">
        <button onClick={() => setEditing('new')} className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-white">
          <Plus className="size-3.5" />
          Add FAQ
        </button>
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {faqs.length === 0 ? (
          <p className="p-6 text-xs text-muted-foreground/80">No FAQs yet. Add common questions your customers ask.</p>
        ) : (
          <div className="divide-y divide-border">
            {faqs.map((faq) => (
              <div key={faq.id} className="flex items-start gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-foreground">{faq.question}</p>
                    {faq.category && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground/75">{faq.category}</span>}
                    <button
                      onClick={() => toggleActive(faq)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${faq.is_active ? 'bg-success/12 text-success' : 'bg-muted text-muted-foreground/80'}`}
                    >
                      {faq.is_active ? 'Active' : 'Inactive'}
                    </button>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">{faq.answer}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button onClick={() => setEditing(faq)} title="Edit FAQ" className="rounded-md p-1.5 text-foreground/75 hover:bg-primary/12 hover:text-primary">
                    <Pencil className="size-3.5" />
                  </button>
                  <button onClick={() => removeFaq(faq)} title="Delete FAQ" className="rounded-md p-1.5 text-foreground/75 hover:bg-destructive/10 hover:text-destructive">
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {editing && (
        <FaqModal businessId={businessId} faq={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={load} />
      )}
    </div>
  )
}

function FaqModal({
  businessId,
  faq,
  onClose,
  onSaved,
}: {
  businessId: string
  faq: FaqRow | null
  onClose: () => void
  onSaved: () => void
}) {
  const [question, setQuestion] = useState(faq?.question ?? '')
  const [answer, setAnswer] = useState(faq?.answer ?? '')
  const [category, setCategory] = useState(faq?.category ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit() {
    setError(null)
    setBusy(true)
    try {
      const body = { question: question.trim(), answer: answer.trim(), category: category.trim() || undefined }
      const res = await jsonFetch(
        faq ? `/api/business/faqs/${faq.id}?businessId=${encodeURIComponent(businessId)}` : `/api/business/faqs?businessId=${encodeURIComponent(businessId)}`,
        {
          method: faq ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      )
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to save FAQ')
        return
      }
      onSaved()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={faq ? 'Edit FAQ' : 'Add FAQ'} onClose={onClose}>
      <div className="grid gap-4">
        <label className="text-xs font-medium text-foreground/75">
          Question *
          <input value={question} onChange={(e) => setQuestion(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs font-medium text-foreground/75">
          Answer *
          <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={5} className={`resize-none ${inputClass}`} />
        </label>
        <label className="text-xs font-medium text-foreground/75">
          Category <span className="font-normal text-muted-foreground/80">(optional)</span>
          <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Shipping" className={inputClass} />
        </label>
        {error && <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-input px-4 py-2 text-xs font-semibold text-foreground/75">
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={busy || !question.trim() || !answer.trim()} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">
            {busy ? 'Saving…' : 'Save FAQ'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Policies
// ---------------------------------------------------------------------------

interface PolicyRow {
  id: string
  type: string
  title: string
  content: string
  version: string
  is_active: boolean
  created_at: string
}

function PoliciesTab({ businessId }: { businessId: string }) {
  const [policies, setPolicies] = useState<PolicyRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<PolicyRow | 'new' | null>(null)

  const load = useCallback(async () => {
    setError(null)
    const res = await jsonFetch(`/api/business/policies?businessId=${encodeURIComponent(businessId)}&page=1&pageSize=100`)
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to load policies')
      return
    }
    setPolicies(res.data.data ?? [])
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function toggleActive(policy: PolicyRow) {
    const res = await jsonFetch(`/api/business/policies/${policy.id}?businessId=${encodeURIComponent(businessId)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: !policy.is_active }),
    })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to update policy')
      return
    }
    await load()
  }

  async function removePolicy(policy: PolicyRow) {
    if (!window.confirm(`Delete the "${policy.type}" policy "${policy.title}"?`)) return
    const res = await jsonFetch(`/api/business/policies/${policy.id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to delete policy')
      return
    }
    await load()
  }

  return (
    <div>
      <ErrorBanner message={error} />
      <div className="mb-4 flex justify-end">
        <button onClick={() => setEditing('new')} className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-white">
          <Plus className="size-3.5" />
          Add policy
        </button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {policies.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-6 text-xs text-muted-foreground/80">
            No policies yet. Add refund, return, delivery, and other policies your customers ask about.
          </div>
        )}
        {policies.map((policy) => (
          <div key={policy.id} className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold capitalize text-primary">{policy.type}</span>
                  <button
                    onClick={() => toggleActive(policy)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${policy.is_active ? 'bg-success/12 text-success' : 'bg-muted text-muted-foreground/80'}`}
                  >
                    {policy.is_active ? 'Active' : 'Inactive'}
                  </button>
                </div>
                <p className="mt-2 text-xs font-semibold text-foreground">{policy.title}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground/80">v{policy.version}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button onClick={() => setEditing(policy)} title="Edit policy" className="rounded-md p-1.5 text-foreground/75 hover:bg-primary/12 hover:text-primary">
                  <Pencil className="size-3.5" />
                </button>
                <button onClick={() => removePolicy(policy)} title="Delete policy" className="rounded-md p-1.5 text-foreground/75 hover:bg-destructive/10 hover:text-destructive">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
            <p className="mt-3 line-clamp-3 text-[11px] leading-5 text-muted-foreground">{policy.content}</p>
          </div>
        ))}
      </div>
      {editing && (
        <PolicyModal businessId={businessId} policy={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={load} />
      )}
    </div>
  )
}

function PolicyModal({
  businessId,
  policy,
  onClose,
  onSaved,
}: {
  businessId: string
  policy: PolicyRow | null
  onClose: () => void
  onSaved: () => void
}) {
  const [type, setType] = useState(policy?.type ?? 'refund')
  const [title, setTitle] = useState(policy?.title ?? '')
  const [content, setContent] = useState(policy?.content ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit() {
    setError(null)
    setBusy(true)
    try {
      const body = { type, title: title.trim(), content: content.trim() }
      const res = await jsonFetch(
        policy ? `/api/business/policies/${policy.id}?businessId=${encodeURIComponent(businessId)}` : `/api/business/policies?businessId=${encodeURIComponent(businessId)}`,
        {
          method: policy ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      )
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to save policy')
        return
      }
      onSaved()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={policy ? 'Edit policy' : 'Add policy'} onClose={onClose}>
      <div className="grid gap-4">
        <label className="text-xs font-medium text-foreground/75">
          Type
          <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
            {POLICY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium text-foreground/75">
          Title *
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs font-medium text-foreground/75">
          Content *
          <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={8} className={`resize-none ${inputClass}`} />
        </label>
        <p className="text-[10px] leading-4 text-muted-foreground/80">
          Only one policy per type can be active. Creating or activating a policy automatically deactivates the previous one for this type.
        </p>
        {error && <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-input px-4 py-2 text-xs font-semibold text-foreground/75">
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={busy || !title.trim() || !content.trim()} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">
            {busy ? 'Saving…' : 'Save policy'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

interface DocumentRow {
  id: string
  file_name: string
  mime_type: string
  size_bytes: number
  status: string
  chunk_count: number
  status_message: string | null
  created_at: string
}

function DocumentsTab({ businessId }: { businessId: string }) {
  const [documents, setDocuments] = useState<DocumentRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setError(null)
    const res = await jsonFetch(`/api/business/documents?businessId=${encodeURIComponent(businessId)}&page=1&pageSize=100`)
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to load documents')
      return
    }
    setDocuments(res.data.data ?? [])
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function upload() {
    if (!file) return
    setError(null)
    setBusy(true)
    try {
      const body = new FormData()
      body.append('file', file)
      if (title.trim()) body.append('title', title.trim())
      const response = await fetch(`/api/business/documents?businessId=${encodeURIComponent(businessId)}`, { method: 'POST', body })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error ?? 'Unable to upload document')
        return
      }
      setFile(null)
      setTitle('')
      if (fileInputRef.current) fileInputRef.current.value = ''
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function download(doc: DocumentRow) {
    const res = await jsonFetch(`/api/business/documents/${doc.id}?businessId=${encodeURIComponent(businessId)}`)
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to generate download link')
      return
    }
    window.open(res.data.downloadUrl, '_blank')
  }

  async function removeDocument(doc: DocumentRow) {
    if (!window.confirm(`Delete "${doc.file_name}"? Its text index is removed and the file is purged.`)) return
    const res = await jsonFetch(`/api/business/documents/${doc.id}?businessId=${encodeURIComponent(businessId)}`, { method: 'DELETE' })
    if (!res.ok) {
      setError(res.data.error ?? 'Unable to delete document')
      return
    }
    await load()
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <div className="rounded-xl border border-border bg-card p-5">
        <ErrorBanner message={error} />
        <h3 className="text-sm font-semibold">Uploaded documents</h3>
        <p className="mt-1 text-xs text-muted-foreground/80">TXT, CSV, Markdown, HTML, JSON, PDF, DOC, DOCX up to 10 MB.</p>
        <div className="mt-4 flex flex-col gap-2">
          {documents.length === 0 && <p className="text-xs text-muted-foreground/80">No documents yet. Upload manuals, price lists, or FAQs to make them searchable.</p>}
          {documents.map((doc) => (
            <div key={doc.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
              <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted">
                <BookOpen className="size-3.5 text-muted-foreground/80" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-foreground">{doc.file_name}</p>
                <p className="mt-0.5 text-[10px] text-muted-foreground/80">
                  {(doc.size_bytes / 1024).toFixed(0)} KB · {doc.chunk_count} chunks
                  {doc.status_message && ` · ${doc.status_message}`}
                </p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE[doc.status]?.className ?? 'bg-muted text-foreground/75'}`}>
                {STATUS_BADGE[doc.status]?.label ?? doc.status}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {doc.status === 'ready' && (
                  <button onClick={() => download(doc)} title="Download" className="rounded-md p-1.5 text-foreground/75 hover:bg-primary/12 hover:text-primary">
                    <Download className="size-3.5" />
                  </button>
                )}
                <button onClick={() => removeDocument(doc)} title="Delete document" className="rounded-md p-1.5 text-foreground/75 hover:bg-destructive/10 hover:text-destructive">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="h-fit rounded-xl border border-border bg-card p-5">
        <h3 className="text-sm font-semibold">Upload a document</h3>
        <div className="mt-4 grid gap-4">
          <label className="text-xs font-medium text-foreground/75">
            Title <span className="font-normal text-muted-foreground/80">(optional)</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Size guide" className={inputClass} />
          </label>
          <label className="text-xs font-medium text-foreground/75">
            File
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.csv,.md,.html,.htm,.xml,.json,.pdf,.doc,.docx,text/plain,text/csv,text/markdown,text/html,text/xml,application/json,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="mt-2 block w-full text-xs text-foreground/75 file:mr-3 file:rounded-lg file:border-0 file:bg-primary/12 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary"
            />
          </label>
          {file && <p className="text-[10px] text-muted-foreground/80">{file.name} · {(file.size / 1024).toFixed(0)} KB</p>}
          <button
            onClick={upload}
            disabled={busy || !file}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 py-2.5 text-xs font-semibold text-white disabled:opacity-60"
          >
            <Upload className="size-3.5" />
            {busy ? 'Uploading…' : 'Upload and index'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Knowledge search
// ---------------------------------------------------------------------------

interface SearchResult {
  sourceType: 'faq' | 'policy' | 'document'
  id: string
  sourceTitle: string
  snippet: string
  relevance?: unknown
}

function SearchTab({ businessId }: { businessId: string }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [searched, setSearched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function runSearch() {
    const q = query.trim()
    if (!q) return
    setError(null)
    setSearched(false)
    setBusy(true)
    try {
      const res = await jsonFetch(`/api/business/knowledge/search?businessId=${encodeURIComponent(businessId)}&query=${encodeURIComponent(q)}&limit=20`)
      if (!res.ok) {
        setError(res.data.error ?? 'Unable to search knowledge base')
        return
      }
      setResults(res.data.data ?? [])
      setSearched(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="flex max-w-2xl items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/80" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && runSearch()}
            placeholder="e.g. What is your refund policy?"
            className="w-full rounded-lg border border-input py-2.5 pl-9 pr-3 text-xs outline-none focus:border-ring"
          />
        </div>
        <button onClick={runSearch} disabled={busy || !query.trim()} className="rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-60">
          {busy ? 'Searching…' : 'Search'}
        </button>
      </div>
      <p className="mt-2 text-[10px] text-muted-foreground/80">
        Searches active FAQs, active policies, and indexed documents for this business only.
      </p>

      <ErrorBanner message={error} />

      <div className="mt-6 max-w-2xl flex flex-col gap-3">
        {searched && results.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-6 text-center">
            <p className="text-xs font-semibold text-foreground">No matches</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Try different wording or add more FAQs, policies, and documents.</p>
          </div>
        )}
        {results.map((result) => (
          <div key={`${result.sourceType}-${result.id}`} className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold capitalize text-primary">{result.sourceType}</span>
              <p className="text-xs font-semibold text-foreground">{result.sourceTitle}</p>
            </div>
            <p className="mt-2 text-xs leading-5 text-foreground/75">{result.snippet}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared modal
// ---------------------------------------------------------------------------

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
