'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Inbox,
  Package,
  ShoppingBag,
  Users,
  Waypoints,
} from 'lucide-react'

import { Badge, StatusDot } from '@/components/ui/badge'
import { Metric } from '@/components/ui/metric'
import { CoreStatusLine, QotanCore } from '@/components/ui/qotan-core'
import { SkeletonLine } from '@/components/ui/states'
import { Surface, SurfaceHeader } from '@/components/ui/surface'
import type { UserBusiness } from '@/lib/types/database'

interface DashboardProps {
  business: UserBusiness
  members: Member[]
  membersError: string | null
  onNavigate: (section: 'Conversations' | 'Orders' | 'Products' | 'Customers' | 'Knowledge' | 'Automations' | 'Analytics') => void
  onAsk: () => void
}

interface Member {
  id: string
  userId: string
  email: string | null
  fullName: string | null
  role: string
  joinedAt: string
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

interface AutomationNotification {
  id: string
  title: string
  message: string
  read: boolean
  created_at: string
}

interface AiSettingsState {
  loaded: boolean
  enabled: boolean | null
}

type AttentionTone = 'warning' | 'info' | 'primary'

interface AttentionItem {
  key: string
  signal: string
  detail: string
  target: Parameters<DashboardProps['onNavigate']>[0]
  tone: AttentionTone
}

function timeAgo(iso: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function orderStatusTone(status: string): 'warning' | 'success' | 'danger' | 'neutral' | 'info' {
  switch (status) {
    case 'pending':
      return 'warning'
    case 'confirmed':
      return 'info'
    case 'completed':
      return 'success'
    case 'cancelled':
      return 'danger'
    default:
      return 'neutral'
  }
}

export function CommandCenter({ business, members, membersError, onNavigate, onAsk }: DashboardProps) {
  const [summary, setSummary] = useState<BusinessSummary | null>(null)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [notifications, setNotifications] = useState<AutomationNotification[]>([])
  const [aiSettings, setAiSettings] = useState<AiSettingsState>({ loaded: false, enabled: null })

  useEffect(() => {
    let cancelled = false
    fetch(`/api/businesses/${business.id}/summary`)
      .then((response) => response.json())
      .then((data) => {
        if (cancelled) return
        if (data.ok) setSummary(data.data)
        else setSummaryError(data.error ?? 'Unable to load summary')
      })
      .catch(() => {
        if (!cancelled) setSummaryError('Unable to load summary')
      })
    fetch(`/api/automations/notifications?businessId=${business.id}&limit=12`)
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled && data.ok) setNotifications(data.data ?? [])
      })
      .catch(() => undefined)
    fetch(`/api/ai/settings?businessId=${business.id}`)
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled && data.ok && data.data) setAiSettings({ loaded: true, enabled: Boolean(data.data.enabled) })
        else if (!cancelled) setAiSettings({ loaded: true, enabled: null })
      })
      .catch(() => {
        if (!cancelled) setAiSettings({ loaded: true, enabled: null })
      })
    return () => {
      cancelled = true
    }
  }, [business.id])

  /* ── Attention: derived strictly from real signals ─────────────────── */
  const attention = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = []
    if ((summary?.pendingOrderCount ?? 0) > 0) {
      items.push({
        key: 'orders',
        signal: `${summary?.pendingOrderCount} order${summary?.pendingOrderCount === 1 ? '' : 's'} awaiting confirmation`,
        detail: 'Customers are waiting on a decision from you.',
        target: 'Orders',
        tone: 'warning',
      })
    }
    if ((summary?.lowStockCount ?? 0) > 0) {
      items.push({
        key: 'stock',
        signal: `${summary?.lowStockCount} product${summary?.lowStockCount === 1 ? '' : 's'} below stock threshold`,
        detail: 'Restock before they start turning customers away.',
        target: 'Products',
        tone: 'warning',
      })
    }
    if (aiSettings.loaded && aiSettings.enabled === false) {
      items.push({
        key: 'agent',
        signal: 'The AI agent is switched off',
        detail: 'Customer questions are going unanswered while it sleeps.',
        target: 'Conversations',
        tone: 'info',
      })
    }
    if ((summary?.activeProductCount ?? 0) === 0) {
      items.push({
        key: 'catalog',
        signal: 'QOTAN has no products to sell from',
        detail: 'Add your catalog so the agent can answer and take orders.',
        target: 'Products',
        tone: 'primary',
      })
    }
    if ((summary?.customerCount ?? 0) === 0) {
      items.push({
        key: 'people',
        signal: 'No customer profiles yet',
        detail: 'QOTAN learns who buys from you as conversations happen.',
        target: 'Customers',
        tone: 'primary',
      })
    }
    return items.slice(0, 3)
  }, [summary, aiSettings])

  const briefingLine = useMemo(() => {
    if (!summary) return null
    const parts: string[] = []
    if (summary.pendingOrderCount > 0) parts.push(`${summary.pendingOrderCount} order${summary.pendingOrderCount === 1 ? '' : 's'} in motion`)
    if (summary.lowStockCount > 0) parts.push(`${summary.lowStockCount} product${summary.lowStockCount === 1 ? '' : 's'} running low`)
    const open = parts.join(', ')
    if (attention.length === 0 && open === '') return `Everything is steady. ${summary.activeProductCount} active products and ${summary.customerCount} customers on record.`
    if (open === '') return 'Nothing needs you right now.'
    return `Right now: ${open}.`
  }, [summary, attention.length])

  /* ── Live activity stream: automations + orders, merged ───────────── */
  const activity = useMemo(() => {
    type Entry = { id: string; at: string; kind: 'automation' | 'order'; title: string; detail: string }
    const entries: Entry[] = [
      ...notifications.map<Entry>((item) => ({
        id: item.id,
        at: item.created_at,
        kind: 'automation',
        title: item.title,
        detail: item.message,
      })),
      ...(summary?.recentOrders ?? []).map<Entry>((order) => ({
        id: `order-${order.id}`,
        at: order.created_at,
        kind: 'order',
        title: order.customer?.name ? `Order ${order.order_number} · ${order.customer.name}` : `Order ${order.order_number}`,
        detail: `${order.items.length} item${order.items.length === 1 ? '' : 's'} · ${order.status}`,
      })),
    ]
    return entries.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 8)
  }, [notifications, summary])

  const hour = new Date().getHours()
  const daypart = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'

  return (
    <div className="q-field relative -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      {/* ── The briefing ─────────────────────────────────────────────── */}
      <section aria-label="Briefing" className="pt-2 pb-8">
        <div className="flex items-center gap-3">
          <CoreStatusLine state={attention.some((item) => item.tone === 'warning') ? 'warning' : 'idle'} />
          <span className="q-num text-[11px] text-muted-foreground/70">
            {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          </span>
        </div>
        <h1 className="mt-5 text-[34px] leading-[1.08] font-semibold tracking-[-0.035em] sm:text-[40px]">
          Good {daypart}, {firstNameOf(business)}.
        </h1>
        <p className="mt-3 max-w-xl text-[15px] leading-7 text-muted-foreground">
          {summaryError ? (
            <span className="text-destructive">QOTAN could not reach your business data just now.</span>
          ) : summary ? (
            briefingLine
          ) : (
            'Reading your operation…'
          )}
        </p>

        {attention.length > 0 && (
          <div className="mt-7 grid gap-2.5 sm:grid-cols-1 xl:max-w-3xl">
            {attention.map((item) => (
              <button
                key={item.key}
                onClick={() => onNavigate(item.target)}
                className="group flex items-center gap-4 rounded-xl border border-border bg-card px-4 py-3.5 text-left transition-colors hover:border-ring/40"
              >
                <Badge tone={item.tone}>
                  <StatusDot tone={item.tone} pulse={item.tone === 'warning'} />
                  Signal
                </Badge>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{item.signal}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{item.detail}</span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* ── Vital signs ─────────────────────────────────────────────── */}
      <section aria-label="Vital signs">
        <Surface className="grid grid-cols-2 gap-x-6 gap-y-6 p-6 md:grid-cols-4 md:divide-x md:divide-border">
          <div className="md:pr-6">
            <Metric
              label="Pending orders"
              value={summary ? summary.pendingOrderCount : <SkeletonLine className="h-7 w-14" />}
              hint={summary ? 'Awaiting confirmation' : undefined}
            />
          </div>
          <div className="md:px-6">
            <Metric
              label="Completed"
              value={summary ? summary.completedOrderCount : <SkeletonLine className="h-7 w-14" />}
              hint={summary ? 'Fulfilled to date' : undefined}
            />
          </div>
          <div className="md:px-6">
            <Metric
              label="Customers"
              value={summary ? summary.customerCount : <SkeletonLine className="h-7 w-14" />}
              hint={summary ? 'Active profiles' : undefined}
            />
          </div>
          <div className="md:pl-6">
            <Metric
              label="Live catalog"
              value={summary ? summary.activeProductCount : <SkeletonLine className="h-7 w-14" />}
              hint={summary && summary.lowStockCount > 0 ? `${summary.lowStockCount} running low` : 'Ready to sell'}
              delta={summary && summary.lowStockCount > 0 ? 'restock' : undefined}
              deltaTone={summary && summary.lowStockCount > 0 ? 'warning' : 'neutral'}
            />
          </div>
        </Surface>
      </section>

      {/* ── Pulse + ask ─────────────────────────────────────────────── */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_1fr]">
        <Surface className="p-6">
          <SurfaceHeader
            title="Pulse"
            description="What moved recently — orders taken, alerts raised, work done by QOTAN."
          />
          <div className="mt-5">
            {!summary && !summaryError ? (
              <div className="flex flex-col gap-4 py-2">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} className="flex items-center gap-3">
                    <SkeletonLine className="size-2 rounded-full" />
                    <SkeletonLine className="h-3.5 w-44" />
                    <SkeletonLine className="ml-auto h-3 w-16" />
                  </div>
                ))}
              </div>
            ) : activity.length === 0 ? (
              <p className="py-6 text-center text-xs leading-5 text-muted-foreground">
                The moment anything happens — an order, an alert, an automated reply — it appears here.
              </p>
            ) : (
              <ol className="relative flex flex-col">
                {activity.map((entry, index) => (
                  <li key={entry.id} className="relative flex gap-4 pb-5 last:pb-0">
                    {index < activity.length - 1 && <span aria-hidden className="absolute top-4 left-[5px] h-full w-px bg-border" />}
                    <span className="relative mt-1.5 shrink-0">
                      <StatusDot tone={entry.kind === 'automation' ? 'core' : 'primary'} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <p className="truncate text-xs font-semibold">{entry.title}</p>
                        <span className="q-num shrink-0 text-[10px] text-muted-foreground/80">{timeAgo(entry.at)}</span>
                      </div>
                      <p className="truncate text-[11px] capitalize text-muted-foreground">
                        {entry.kind === 'automation' ? 'QOTAN automation · ' : ''}
                        {entry.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Surface>

        <div className="flex flex-col gap-6">
          {/* Command entry */}
          <button onClick={onAsk} className="group text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl">
            <Surface level="accent" className="p-6 transition-colors group-hover:border-primary/45">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <QotanCore state="idle" size="sm" />
                  <span className="q-label text-foreground">Ask QOTAN</span>
                </div>
                <kbd className="hidden rounded border border-primary/25 px-1.5 py-0.5 font-mono text-[10px] text-primary sm:block">⌘K</kbd>
              </div>
              <p className="mt-4 text-lg font-medium tracking-[-0.02em]">What would you like to do?</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {['Show me today’s problems', 'Check inventory', 'Find customers to follow up', 'Draft a promotion'].map((chip) => (
                  <span
                    key={chip}
                    className="rounded-full border border-primary/25 bg-background/50 px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors group-hover:text-foreground"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            </Surface>
          </button>

          {/* Shortcuts into the system */}
          <Surface className="p-6">
            <SurfaceHeader title="Jump into operations" />
            <div className="mt-4 grid grid-cols-2 gap-2">
              {(
                [
                  { label: 'Conversations', icon: Inbox, section: 'Conversations' },
                  { label: 'Orders', icon: ShoppingBag, section: 'Orders' },
                  { label: 'Catalog', icon: Package, section: 'Products' },
                  { label: 'Customers', icon: Users, section: 'Customers' },
                  { label: 'Knowledge', icon: BookOpen, section: 'Knowledge' },
                  { label: 'Automations', icon: Waypoints, section: 'Automations' },
                ] as const
              ).map(({ label, icon: Icon, section }) => (
                <button
                  key={label}
                  onClick={() => onNavigate(section)}
                  className="flex items-center gap-2.5 rounded-lg border border-transparent px-3 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground"
                >
                  <Icon className="size-4 text-muted-foreground/80" />
                  {label}
                </button>
              ))}
            </div>
          </Surface>

          {/* Crew */}
          <Surface className="p-6">
            <SurfaceHeader title="Crew" description={membersError ? undefined : 'People operating this workspace.'} />
            {membersError ? (
              <p className="mt-4 text-xs text-destructive">{membersError}</p>
            ) : members.length === 0 ? (
              <p className="mt-4 text-xs text-muted-foreground">Just you right now.</p>
            ) : (
              <ul className="mt-4 flex flex-col gap-3">
                {members.slice(0, 4).map((member) => (
                  <li key={member.id} className="flex items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground">
                      {(member.fullName || member.email || '?').slice(0, 2).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{member.fullName || member.email || 'Member'}</span>
                    <Badge>{member.role}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Surface>
        </div>
      </div>

      {/* ── Latest sales ────────────────────────────────────────────── */}
      <Surface className="mt-6 mb-2 p-6">
        <SurfaceHeader
          title="Latest orders"
          description="The five most recent transactions in this workspace."
          actions={
            <button
              onClick={() => onNavigate('Orders')}
              className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              All orders
              <ArrowRight className="size-3.5" />
            </button>
          }
        />
        {!summary && !summaryError ? (
          <div className="mt-5 flex flex-col gap-3">
            {[0, 1, 2].map((index) => (
              <SkeletonLine key={index} className="h-9 w-full" />
            ))}
          </div>
        ) : (summary?.recentOrders?.length ?? 0) === 0 ? (
          <p className="mt-5 text-xs leading-5 text-muted-foreground">
            No orders yet. When one lands — from any channel — it shows up here first.
          </p>
        ) : (
          <ul className="mt-5 divide-y divide-border">
            {summary?.recentOrders.map((order) => (
              <li key={order.id} className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/12 text-[10px] font-bold text-primary">
                  {(order.customer?.name ?? 'Walk-in').slice(0, 2).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold">{order.customer?.name ?? 'Walk-in'}</span>
                  <span className="q-num block truncate text-[10px] text-muted-foreground">
                    {order.order_number} · {order.items.length} item{order.items.length === 1 ? '' : 's'}
                  </span>
                </span>
                <Badge tone={orderStatusTone(order.status)}>{order.status}</Badge>
                <span className="q-num hidden w-28 text-right text-xs font-semibold sm:block">
                  {order.currency} {Number(order.total).toLocaleString()}
                </span>
                <span className="q-num hidden w-20 text-right text-[10px] text-muted-foreground md:block">{timeAgo(order.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Surface>
    </div>
  )
}

function firstNameOf(business: UserBusiness) {
  return business.name.split(/\s+/)[0]
}

export default CommandCenter
