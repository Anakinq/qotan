'use client'

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  Bell,
  BarChart3,
  Bot,
  BookOpen,
  ChevronDown,
  CircleHelp,
  Home,
  Inbox,
  LogOut,
  Megaphone,
  Package,
  PlugZap,
  Settings,
  ShoppingBag,
  Users,
  Waypoints,
} from 'lucide-react'

import { IntegrationsPanel } from '@/components/integrations-panel'
import { KnowledgePanel } from '@/components/knowledge-panel'
import { InboxPanel } from '@/components/inbox-panel'
import { ProductsPanel } from '@/components/products-panel'
import { OrdersPanel } from '@/components/orders-panel'
import { CustomersPanel } from '@/components/customers-panel'
import { ConnectorsPanel } from '@/components/connectors-panel'
import { MarketingPanel } from '@/components/marketing-panel'
import { AnalyticsPanel } from '@/components/analytics-panel'
import { AutomationsPanel } from '@/components/automations-panel'
import { signOut } from '@/lib/auth/client'
import type { BusinessRole, UserBusiness } from '@/lib/types/database'

interface DashboardProps {
  user: { id: string; email: string; fullName?: string | null }
  businesses: UserBusiness[]
  selectedBusinessId?: string
}

interface Member {
  id: string
  userId: string
  email: string | null
  fullName: string | null
  role: BusinessRole
  joinedAt: string
}

type Section = 'Overview' | 'Products' | 'Knowledge' | 'Orders' | 'Customers' | 'Conversations' | 'Marketing' | 'Analytics' | 'Automations' | 'Settings' | 'Integrations' | 'Connectors'

const UPCOMING: { label: Section; title: string; description: string }[] = []

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function QotanDashboard({ user, businesses, selectedBusinessId }: DashboardProps) {
  const [active, setActive] = useState<Section>('Overview')
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(selectedBusinessId ?? businesses[0]?.id ?? null)
  const [members, setMembers] = useState<Member[]>([])
  const [membersError, setMembersError] = useState<string | null>(null)
  const [showNotifications, setShowNotifications] = useState(false)
  const [signedOut, setSignedOut] = useState(false)

  const activeBusiness = useMemo(
    () => businesses.find((business) => business.id === activeBusinessId) ?? businesses[0] ?? null,
    [businesses, activeBusinessId],
  )

  useEffect(() => {
    setActiveBusinessId(selectedBusinessId ?? businesses[0]?.id ?? null)
  }, [businesses, selectedBusinessId])

  const loadMembers = useCallback(async () => {
    if (!activeBusiness) return
    setMembersError(null)
    try {
      const response = await fetch(`/api/businesses/${activeBusiness.id}/members`)
      const data = await response.json()
      if (!response.ok) {
        setMembersError(data.error ?? 'Unable to load team members')
        return
      }
      setMembers(data.data ?? [])
    } catch {
      setMembersError('Unable to load team members')
    }
  }, [activeBusiness])

  useEffect(() => {
    loadMembers()
  }, [loadMembers])

  async function handleSignOut() {
    if (signedOut) return
    setSignedOut(true)
    await signOut()
    window.location.href = '/auth/login'
  }

  const nav: { label: Section; icon: typeof Home }[] = [
    { label: 'Overview', icon: Home },
    { label: 'Products', icon: Package },
    { label: 'Knowledge', icon: BookOpen },
    { label: 'Conversations', icon: Inbox },
    { label: 'Orders', icon: ShoppingBag },
    { label: 'Customers', icon: Users },
    { label: 'Marketing', icon: Megaphone },
    { label: 'Analytics', icon: BarChart3 },
    { label: 'Automations', icon: Bot },
  ]

  if (businesses.length === 0) {
    return <CreateBusiness user={user} />
  }

  return (
    <main className="min-h-screen bg-[#f8f8fa] text-[#202127]">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[232px] flex-col border-r border-[#e8e8ee] bg-white lg:flex">
        <div className="flex h-[76px] items-center gap-3 border-b border-[#eeeef2] px-6">
          <div className="grid size-9 place-items-center rounded-xl bg-[#5956d6] text-sm font-bold text-white shadow-[0_6px_16px_rgba(89,86,214,.2)]">Q</div>
          <span className="text-[21px] font-semibold tracking-[-.04em]">qotan</span>
        </div>
        <div className="flex flex-1 flex-col justify-between px-3 py-6">
          <div className="flex flex-col gap-1">
            <p className="px-3 pb-3 text-[10px] font-semibold uppercase tracking-[.15em] text-[#9a9ba7]">Workspace</p>
            {nav.map(({ label, icon: Icon }) => (
              <button
                key={label}
                onClick={() => setActive(label)}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium transition-colors ${
                  active === label ? 'bg-[#eeefff] text-[#4f4bc9]' : 'text-[#747681] hover:bg-[#f7f7fa]'
                }`}
              >
                <Icon className="size-[17px]" />
                {label}
                {UPCOMING.some((item) => item.label === label) && (
                  <span className="ml-auto rounded-md bg-[#f1f1f5] px-1.5 py-0.5 text-[10px] font-medium text-[#9a9ba7]">Soon</span>
                )}
              </button>
            ))}
            <div className="my-5 h-px bg-[#eeeef2]" />
            <p className="px-3 pb-3 text-[10px] font-semibold uppercase tracking-[.15em] text-[#9a9ba7]">Manage</p>
            <button
              onClick={() => setActive('Settings')}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium ${
                active === 'Settings' ? 'bg-[#eeefff] text-[#4f4bc9]' : 'text-[#747681]'
              }`}
            >
              <Settings className="size-[17px]" />
              Settings
            </button>
            <button
              onClick={() => setActive('Integrations')}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium ${
                active === 'Integrations' ? 'bg-[#eeefff] text-[#4f4bc9]' : 'text-[#747681]'
              }`}
            >
              <PlugZap className="size-[17px]" />
              Integrations
            </button>
            <button
              onClick={() => setActive('Connectors')}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium ${
                active === 'Connectors' ? 'bg-[#eeefff] text-[#4f4bc9]' : 'text-[#747681]'
              }`}
            >
              <Waypoints className="size-[17px]" />
              Connectors
            </button>
            <button className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-[#747681]">
              <CircleHelp className="size-[17px]" />
              Help center
            </button>
          </div>
          <div className="rounded-xl bg-[#faf9ff] p-3.5">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[#4f4bc9]">
              <span className="size-1.5 rounded-full bg-[#e2e2e8]" />
              Qotan AI
            </div>
            <p className="text-[11px] leading-5 text-[#858694]">Manage customer conversations and test the AI agent from the Conversations tab.</p>
          </div>
        </div>
        <div className="flex items-center gap-3 border-t border-[#eeeef2] px-5 py-4">
          <div className="grid size-8 shrink-0 place-items-center rounded-full bg-[#eeefff] text-[11px] font-bold text-[#5956d6]">
            {initials(user.fullName || user.email)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold">{user.fullName || user.email}</p>
            <p className="truncate text-[10px] text-[#9697a2]">{user.email}</p>
          </div>
          <button onClick={handleSignOut} title="Sign out" className="text-[#9b9ca6] hover:text-[#5956d6]">
            <LogOut className="size-4" />
          </button>
        </div>
      </aside>

      <section className="lg:pl-[232px]">
        <header className="sticky top-0 z-10 flex h-[76px] items-center justify-between border-b border-[#e8e8ee] bg-white px-5 sm:px-8">
          <div>
            <p className="text-[11px] font-medium text-[#999aa5]">
              {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </p>
            <h1 className="mt-1 text-[19px] font-semibold tracking-[-.025em]">
              {active === 'Overview' ? `Good to see you, ${initials(user.fullName || user.email)}` : active}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {businesses.length > 1 && (
              <BusinessSwitcher businesses={businesses} value={activeBusiness?.id ?? ''} onChange={setActiveBusinessId} />
            )}
            <button onClick={() => setShowNotifications(!showNotifications)} className="relative grid size-9 place-items-center rounded-full border border-[#e7e7ec] text-[#7f808b]">
              <Bell className="size-4" />
            </button>
          </div>
        </header>

        <div className="mx-auto max-w-[1220px] p-5 sm:p-8">
          {active === 'Overview' && activeBusiness && (
            <Overview
              business={activeBusiness}
              members={members}
              membersError={membersError}
              onOpenIntegrations={() => setActive('Integrations')}
            />
          )}

          {active === 'Products' && activeBusiness && <ProductsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}

          {active === 'Knowledge' && activeBusiness && <KnowledgePanel businessId={activeBusiness.id} />}

          {active === 'Orders' && activeBusiness && <OrdersPanel businessId={activeBusiness.id} />}

          {active === 'Customers' && activeBusiness && <CustomersPanel businessId={activeBusiness.id} />}

          {active === 'Marketing' && activeBusiness && <MarketingPanel businessId={activeBusiness.id} role={activeBusiness.role} />}

          {active === 'Analytics' && activeBusiness && <AnalyticsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}

          {active === 'Automations' && activeBusiness && <AutomationsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}

          {active === 'Conversations' && activeBusiness && <InboxPanel businessId={activeBusiness.id} role={activeBusiness.role} userId={user.id} />}

          {UPCOMING.filter((item) => item.label === active).map((item) => (
            <ComingSoon key={item.label} title={item.title} description={item.description} />
          ))}

          {active === 'Settings' && activeBusiness && <BusinessSettings business={activeBusiness} />}

          {active === 'Integrations' && activeBusiness && (
            <>
              <div className="mb-7">
                <h2 className="text-[25px] font-semibold tracking-[-.04em]">Integrations</h2>
                <p className="mt-1 text-[13px] text-[#898a96]">
                  Connect the channels and payments that power Qotan. Credentials are stored encrypted in Supabase Vault.
                </p>
              </div>
              <IntegrationsPanel businessId={activeBusiness.id} role={activeBusiness.role} />
            </>
          )}

          {active === 'Connectors' && activeBusiness && (
            <>
              <div className="mb-7">
                <h2 className="text-[25px] font-semibold tracking-[-.04em]">Connectors</h2>
                <p className="mt-1 text-[13px] text-[#898a96]">
                  Import external business data into Qotan through the connector framework. Syncs are validated and
                  previewed before anything is written.
                </p>
              </div>
              <ConnectorsPanel businessId={activeBusiness.id} role={activeBusiness.role} />
            </>
          )}
        </div>
      </section>
    </main>
  )
}

function BusinessSwitcher({ businesses, value, onChange }: { businesses: UserBusiness[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#e7e7ec] px-3 py-1.5 text-xs font-medium text-[#656671]">
      <select value={value} onChange={(e) => onChange(e.target.value)} className="bg-transparent outline-none">
        {businesses.map((business) => (
          <option key={business.id} value={business.id}>
            {business.name}
          </option>
        ))}
      </select>
      <ChevronDown className="size-3.5 text-[#9b9ca6]" />
    </div>
  )
}

interface BusinessSummary {
  productCount: number
  activeProductCount: number
  lowStockCount: number
  customerCount: number
  pendingOrderCount: number
  completedOrderCount: number
  recentOrders: {
    id: string
    order_number: string
    status: string
    payment_status: string
    total: number
    currency: string
    created_at: string
    customer: { name: string } | null
    items: { product_name: string; quantity: number }[]
  }[]
}

function Overview({
  business,
  members,
  membersError,
  onOpenIntegrations,
}: {
  business: UserBusiness
  members: Member[]
  membersError: string | null
  onOpenIntegrations: () => void
}) {
  const [summary, setSummary] = useState<BusinessSummary | null>(null)
  const [summaryError, setSummaryError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/businesses/${business.id}/summary`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return
        if (data.ok) setSummary(data.data)
        else setSummaryError(data.error ?? 'Unable to load summary')
      })
      .catch(() => {
        if (!cancelled) setSummaryError('Unable to load summary')
      })
    return () => {
      cancelled = true
    }
  }, [business.id])

  return (
    <>
      <div className="mb-7 flex items-end justify-between">
        <div>
          <h2 className="text-[25px] font-semibold tracking-[-.04em]">Your business at a glance</h2>
          <p className="mt-1 text-[13px] text-[#898a96]">Real data from your workspace. Nothing here is sample data.</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OverviewCard label="Products" value={summary ? String(summary.activeProductCount) : '…'} detail={summary ? `${summary.lowStockCount} low or out of stock` : 'Loading'} />
        <OverviewCard label="Customers" value={summary ? String(summary.customerCount) : '…'} detail="Active customer profiles" />
        <OverviewCard label="Pending orders" value={summary ? String(summary.pendingOrderCount) : '…'} detail="Awaiting confirmation" />
        <OverviewCard label="Completed" value={summary ? String(summary.completedOrderCount) : '…'} detail="Fulfilled orders" />
      </div>

      {summaryError && <div className="mt-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{summaryError}</div>}

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="rounded-xl border border-[#e8e8ee] bg-white p-5">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">Recent orders</h3>
              <p className="mt-1 text-xs text-[#999aa5]">Latest activity in this workspace</p>
            </div>
            <span className="rounded-md bg-[#f1f1f5] px-2 py-1 text-[10px] font-medium text-[#656671]">Real</span>
          </div>
          {summary === null && !summaryError ? (
            <p className="text-xs text-[#999aa5]">Loading orders…</p>
          ) : (summary?.recentOrders?.length ?? 0) === 0 ? (
            <p className="text-xs leading-5 text-[#999aa5]">No orders yet. Create one from the Orders tab.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {summary?.recentOrders.map((order) => (
                <div key={order.id} className="flex items-center gap-3">
                  <div className="grid size-8 place-items-center rounded-full bg-[#eeefff] text-[10px] font-bold text-[#5956d6]">
                    {order.customer?.name?.slice(0, 2).toUpperCase() ?? 'W'}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{order.customer?.name ?? 'Walk-in'}</p>
                    <p className="truncate text-[11px] text-[#999aa5]">
                      {order.order_number} · {order.items.length} item{order.items.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-semibold">
                      {order.currency} {Number(order.total).toLocaleString()}
                    </p>
                    <p className="text-[10px] capitalize text-[#9c9da7]">{order.status}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#e8e8ee] bg-white p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold">Team</h3>
            <p className="mt-1 text-xs text-[#999aa5]">People with access to this workspace</p>
          </div>
          {membersError ? (
            <p className="text-xs text-[#b4553f]">{membersError}</p>
          ) : members.length === 0 ? (
            <p className="text-xs text-[#999aa5]">Loading team members…</p>
          ) : (
            <div className="flex flex-col gap-3">
              {members.map((member) => (
                <div key={member.id} className="flex items-center gap-3">
                  <div className="grid size-8 place-items-center rounded-full bg-[#eeefff] text-[10px] font-bold text-[#5956d6]">
                    {initials(member.fullName || member.email || '?')}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{member.fullName || 'Unnamed member'}</p>
                    <p className="truncate text-[11px] text-[#999aa5]">{member.email}</p>
                  </div>
                  <span className="rounded-md bg-[#f1f1f5] px-2 py-1 text-[10px] font-semibold capitalize text-[#656671]">{member.role}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="mt-6 rounded-xl border border-[#e8e8ee] bg-white p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold">Setup checklist</h3>
          <p className="mt-1 text-xs text-[#999aa5]">What it takes to go live</p>
        </div>
        <div className="flex flex-col gap-3">
          <SetupItem done={true} label="Workspace created" />
          <SetupItem done={members.length > 0} label="Team invited" />
          <SetupItem done={(summary?.activeProductCount ?? 0) > 0} label="Products added" />
          <SetupItem done={(summary?.customerCount ?? 0) > 0} label="Customers added" />
          <SetupItem done={false} label="WhatsApp Business connected" onOpen={onOpenIntegrations} />
          <SetupItem done={false} label="Paystack connected" onOpen={onOpenIntegrations} />
        </div>
      </div>
    </>
  )
}

function OverviewCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-4">
      <p className="text-xs text-[#858692]">{label}</p>
      <p className="mt-2 truncate text-[22px] font-semibold tracking-[-.04em]">{value}</p>
      <p className="mt-2 truncate text-[11px] text-[#9c9da7]">{detail}</p>
    </div>
  )
}

function SetupItem({ done, label, onOpen }: { done: boolean; label: string; onOpen?: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`grid size-5 place-items-center rounded-full text-[10px] font-bold ${done ? 'bg-[#ecf8f3] text-[#4e9e83]' : 'bg-[#f1f1f5] text-[#9a9ba7]'}`}>
        {done ? '✓' : '·'}
      </span>
      <button onClick={onOpen} disabled={!onOpen} className={`flex-1 text-left text-xs ${onOpen ? 'font-medium text-[#5956d6]' : done ? 'font-medium text-[#202127]' : 'text-[#656671]'}`}>
        {label}
      </button>
    </div>
  )
}

function ComingSoon({ title, description }: { title: string; description: string }) {
  return (
    <div className="mb-7">
      <h2 className="text-[25px] font-semibold tracking-[-.04em]">{title}</h2>
      <div className="mt-6 rounded-xl border border-[#e8e8ee] bg-white p-10 text-center">
        <div className="mx-auto mb-4 grid size-12 place-items-center rounded-xl bg-[#f1f1f5]">
          <Package className="size-5 text-[#9a9ba7]" />
        </div>
        <h3 className="text-sm font-semibold">Coming soon</h3>
        <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-[#898a96]">{description}</p>
      </div>
    </div>
  )
}

function BusinessSettings({ business }: { business: UserBusiness }) {
  const [name, setName] = useState(business.name)
  const [slug, setSlug] = useState(business.slug ?? '')
  const [description, setDescription] = useState(business.description ?? '')
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    setBusy(true)

    try {
      const response = await fetch(`/api/businesses/${business.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, slug: slug || undefined, description: description || undefined }),
      })
      const data = await response.json()

      if (!response.ok) {
        setMessage({ kind: 'error', text: data.error ?? 'Unable to save changes' })
        return
      }

      setMessage({ kind: 'success', text: 'Settings saved' })
      window.setTimeout(() => window.location.reload(), 500)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="mb-7">
        <h2 className="text-[25px] font-semibold tracking-[-.04em]">Settings</h2>
        <p className="mt-1 text-[13px] text-[#898a96]">Configure how Qotan works for your business.</p>
      </div>
      <form onSubmit={handleSubmit} className="max-w-2xl rounded-xl border border-[#e8e8ee] bg-white p-5">
        <h3 className="text-sm font-semibold">Business profile</h3>
        <div className="mt-5 grid gap-4">
          <label className="text-xs font-medium text-[#656671]">
            Business name
            <input value={name} onChange={(e) => setName(e.target.value)} className="mt-2 w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]" />
          </label>
          <label className="text-xs font-medium text-[#656671]">
            Slug
            <input value={slug} onChange={(e) => setSlug(e.target.value)} pattern="[a-z0-9-]+" title="Lowercase letters, numbers, and hyphens" className="mt-2 w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]" />
          </label>
          <label className="text-xs font-medium text-[#656671]">
            Description
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="mt-2 w-full resize-none rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]" />
          </label>
        </div>
        {message && (
          <div className={`mt-4 rounded-lg border px-3 py-2.5 text-xs ${message.kind === 'error' ? 'border-[#f3d4cd] bg-[#fff3f0] text-[#b4553f]' : 'border-[#cdebe0] bg-[#f0faf6] text-[#3c9578]'}`}>
            {message.text}
          </div>
        )}
        <button
          type="submit"
          disabled={busy}
          className="mt-6 rounded-lg bg-[#5956d6] px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </form>
    </>
  )
}

function CreateBusiness({ user }: { user: DashboardProps['user'] }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setBusy(true)

    try {
      const response = await fetch('/api/businesses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description: description || undefined }),
      })
      const data = await response.json()

      if (!response.ok) {
        setError(data.error ?? 'Unable to create business')
        return
      }

      window.location.reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f8fa] px-6">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e8ee] bg-white p-8 shadow-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid size-12 place-items-center rounded-xl bg-[#5956d6] text-lg font-bold text-white">Q</div>
          <h1 className="text-2xl font-semibold tracking-[-.04em]">Create your workspace</h1>
          <p className="mt-2 text-sm text-[#898a96]">Welcome, {user.email}. Set up your first business to continue.</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <div className="rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{error}</div>}
          <div>
            <label htmlFor="create-business-name" className="mb-2 block text-xs font-medium text-[#656671]">Business name</label>
            <input
              id="create-business-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
              placeholder="e.g. Zuma Collections"
            />
          </div>
          <div>
            <label htmlFor="create-business-desc" className="mb-2 block text-xs font-medium text-[#656671]">Description <span className="font-normal text-[#9a9ba7]">(optional)</span></label>
            <textarea
              id="create-business-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full resize-none rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
            />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-lg bg-[#5956d6] px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? 'Creating…' : 'Create workspace'}
          </button>
        </form>
      </div>
    </main>
  )
}

export default QotanDashboard
