'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  ChevronDown,
  CreditCard,
  Home,
  Inbox,
  LogOut,
  Megaphone,
  Menu,
  Package,
  PlugZap,
  Settings,
  ShoppingBag,
  Sparkles,
  Users,
  Waypoints,
  X,
} from 'lucide-react'

import { Field, Input, Textarea } from '@/components/ui/field'
import { SectionHeader } from '@/components/ui/section-header'
import { CoreStatusLine, QotanCore, type CoreState } from '@/components/ui/qotan-core'
import { ErrorNote, SuccessNote } from '@/components/ui/states'
import { Surface } from '@/components/ui/surface'
import { CommandConsole } from '@/components/command-console'
import { CommandCenter } from '@/components/command-center'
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
import { AiDiagnosticsPanel } from '@/components/ai-diagnostics-panel'
import { AiChatPanel } from '@/components/ai-chat-panel'
import { SubscriptionPanel } from '@/components/subscription-panel'
import { QotanActivation, useOnboardingState } from '@/components/onboarding/qotan-activation'
import { QotanUiContextProvider, useQotanUiContext } from '@/lib/qotan/ui-context-provider'
import { SECTION_TO_UI } from '@/lib/qotan/ui-context'
import { signOut } from '@/lib/auth/client'
import type { UserBusiness } from '@/lib/types/database'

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
  role: string
  joinedAt: string
}

interface AutomationNotification {
  id: string
  title: string
  message: string
  read: boolean
  created_at: string
}

type Section =
  | 'Home'
  | 'Products'
  | 'Knowledge'
  | 'Orders'
  | 'Customers'
  | 'Conversations'
  | 'Marketing'
  | 'Analytics'
  | 'Automations'
  | 'Settings'
  | 'Integrations'
  | 'Connectors'
  | 'Diagnostics'
  | 'Billing'
  | 'AI'

const NAV_GROUPS: { label: string; items: { label: Section; icon: typeof Home }[] }[] = [
  {
    label: 'Operate',
    items: [
      { label: 'Home', icon: Home },
      { label: 'Conversations', icon: Inbox },
      { label: 'Orders', icon: ShoppingBag },
      { label: 'Customers', icon: Users },
    ],
  },
  {
    label: 'Grow',
    items: [
      { label: 'Products', icon: Package },
      { label: 'Knowledge', icon: BookOpen },
      { label: 'Marketing', icon: Megaphone },
      { label: 'Automations', icon: Waypoints },
      { label: 'AI', icon: Bot },
    ],
  },
  {
    label: 'Understand',
    items: [{ label: 'Analytics', icon: BarChart3 }],
  },
  {
    label: 'System',
    items: [
      { label: 'Integrations', icon: PlugZap },
      { label: 'Connectors', icon: Waypoints },
      { label: 'Settings', icon: Settings },
      { label: 'Billing', icon: CreditCard },
      { label: 'Diagnostics', icon: Activity },
    ],
  },
]

const MOBILE_TABS: { label: Section; icon: typeof Home }[] = [
  { label: 'Home', icon: Home },
  { label: 'Conversations', icon: Inbox },
  { label: 'AI', icon: Bot },
  { label: 'Orders', icon: ShoppingBag },
  { label: 'Customers', icon: Users },
]

const SECTION_META: Record<Section, { kicker: string }> = {
  Home: { kicker: 'Command center' },
  Products: { kicker: 'Operate · Catalog' },
  Knowledge: { kicker: 'Grow · Memory' },
  Orders: { kicker: 'Operate · Sales' },
  Customers: { kicker: 'Operate · People' },
  Conversations: { kicker: 'Operate · Live' },
  Marketing: { kicker: 'Grow · Outreach' },
  Analytics: { kicker: 'Understand' },
  Automations: { kicker: 'Grow · Autonomy' },
  Settings: { kicker: 'System' },
  Integrations: { kicker: 'System · Channels & payments' },
  Connectors: { kicker: 'System · Data import' },
  Diagnostics: { kicker: 'System · AI Health' },
  Billing: { kicker: 'System · Subscription' },
  AI: { kicker: 'Grow · Intelligence' },
}

function UiSectionSync({ active }: { active: Section }) {
  const { setSection } = useQotanUiContext()
  useEffect(() => {
    setSection(SECTION_TO_UI[active] ?? 'unknown')
  }, [active, setSection])
  return null
}

function firstName(user: DashboardProps['user']) {
  const source = user.fullName || user.email || ''
  return source.split(/[\s@.]+/)[0] || 'there'
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function QotanDashboard({ user, businesses, selectedBusinessId }: DashboardProps) {
  const [active, setActive] = useState<Section>('Home')
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(selectedBusinessId ?? businesses[0]?.id ?? null)
  const [members, setMembers] = useState<Member[]>([])
  const [membersError, setMembersError] = useState<string | null>(null)
  const [signedOut, setSignedOut] = useState(false)

  // Global systems
  const [commandOpen, setCommandOpen] = useState(false)
  const [navSheetOpen, setNavSheetOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [notifications, setNotifications] = useState<AutomationNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const notifRef = useRef<HTMLDivElement>(null)

  const activeBusiness = useMemo(
    () => businesses.find((business) => business.id === activeBusinessId) ?? businesses[0] ?? null,
    [businesses, activeBusinessId],
  )

  // Onboarding
  const { state: onboardingState, loading: onboardingLoading } = useOnboardingState(activeBusiness?.id ?? null)
  const [showActivation, setShowActivation] = useState(false)
  const [activationDismissed, setActivationDismissed] = useState(false)

  useEffect(() => {
    if (!activeBusiness || onboardingLoading || activationDismissed) return
    if (onboardingState === 'not_started' || onboardingState === 'activating' || onboardingState === 'command_center' || onboardingState === 'customers' || onboardingState === 'knowledge' || onboardingState === 'teach_qotan' || onboardingState === 'automations' || onboardingState === 'command_console' || onboardingState === 'first_ai_interaction') {
      // only for owner/admin of new business, and not for existing completed
      if (activeBusiness.role === 'owner' || activeBusiness.role === 'admin') {
        setShowActivation(true)
      }
    }
  }, [activeBusiness, onboardingState, onboardingLoading, activationDismissed])

  // Allow restart via command console
  useEffect(() => {
    function onShowAround(e: Event) {
      const ce = e as CustomEvent
      if (ce.detail?.businessId === activeBusiness?.id) {
        setActivationDismissed(false)
        setShowActivation(true)
        fetch(`/api/businesses/${activeBusiness?.id}/onboarding`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: 'activating' }) }).catch(() => {})
      }
    }
    window.addEventListener('qotan:show-around', onShowAround)
    return () => window.removeEventListener('qotan:show-around', onShowAround)
  }, [activeBusiness?.id])

  useEffect(() => {
    setActiveBusinessId(selectedBusinessId ?? businesses[0]?.id ?? null)
  }, [businesses, selectedBusinessId])

  // ⌘K opens the command console
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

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

  const loadNotifications = useCallback(async () => {
    if (!activeBusiness) return
    try {
      const response = await fetch(`/api/automations/notifications?businessId=${activeBusiness.id}&limit=20`)
      const data = await response.json()
      if (response.ok) {
        setNotifications(data.data ?? [])
        setUnreadCount(data.unreadCount ?? 0)
      }
    } catch {
      /* the bell is passive — silence is acceptable */
    }
  }, [activeBusiness])

  useEffect(() => {
    loadNotifications()
    const timer = window.setInterval(loadNotifications, 60_000)
    return () => window.clearInterval(timer)
  }, [loadNotifications])

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) setNotifOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [])

  async function markAllRead() {
    if (!activeBusiness) return
    setUnreadCount(0)
    setNotifications((items) => items.map((item) => ({ ...item, read: true })))
    await fetch(`/api/automations/notifications?businessId=${activeBusiness.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAllRead: true }),
    }).catch(() => undefined)
  }

  async function handleSignOut() {
    if (signedOut) return
    setSignedOut(true)
    await signOut()
    window.location.href = '/auth/login'
  }

  function goTo(section: Section | string) {
    if ((['Home','Products','Knowledge','Orders','Customers','Conversations','Marketing','Analytics','Automations','Settings','Integrations','Connectors','Diagnostics','AI'] as string[]).includes(section as string)) {
      setActive(section as Section)
    }
    setNavSheetOpen(false)
    window.scrollTo({ top: 0 })
  }

  if (businesses.length === 0) {
    return <CreateBusiness user={user} />
  }

  const coreState: CoreState = unreadCount > 0 ? 'warning' : 'idle'

  return (
    <QotanUiContextProvider initialSection={SECTION_TO_UI[active] ?? 'home'}>
      <UiSectionSync active={active} />
      <main className="min-h-screen">
      {/* ── Desktop rail ─────────────────────────────────────────────── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-16 items-center gap-3 px-6">
          <QotanCore state={coreState} size="md" />
          <span className="text-lg font-semibold tracking-[0.08em]">QOTAN</span>
        </div>

        <nav className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4" aria-label="Primary">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="q-label px-3 pb-2">{group.label}</p>
              <div className="flex flex-col gap-0.5">
                {group.items.map(({ label, icon: Icon }) => (
                  <button
                    key={label}
                    onClick={() => goTo(label)}
                    data-tour-id={`nav-${label.toLowerCase()}`}
                    aria-current={active === label ? 'page' : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                      active === label
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <Icon className={`size-4 ${active === label ? 'text-primary' : ''}`} />
                    {label}
                    {active === label && <span aria-hidden className="ml-auto h-1 w-1 rounded-full bg-primary" />}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-sidebar-border px-4 py-4">
          <CoreStatusLine state={coreState} className="mb-4" />
          <button
            onClick={() => setCommandOpen(true)}
            data-tour-id="command-console-trigger"
            className="mb-4 flex w-full items-center justify-between rounded-lg border border-border bg-card px-3 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-ring/50 hover:text-foreground"
          >
            <span className="flex items-center gap-2">
              <Sparkles className="size-3.5 text-core" />
              Ask QOTAN
            </span>
            <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px]">⌘K</kbd>
          </button>
          <div className="flex items-center gap-3">
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">
              {initials(user.fullName || user.email)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold">{user.fullName || user.email}</p>
              <p className="truncate text-[11px] text-muted-foreground">{activeBusiness?.name}</p>
            </div>
            <button onClick={handleSignOut} title="Sign out" aria-label="Sign out" className="grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* ── Content column ───────────────────────────────────────────── */}
      <section className="min-h-screen lg:pl-[248px]">
        {/* Desktop header */}
        <header className="sticky top-0 z-20 hidden h-16 items-center justify-between border-b border-border bg-background/80 px-8 backdrop-blur-md lg:flex">
          <div className="flex items-baseline gap-3">
            <p className="q-label">{SECTION_META[active].kicker}</p>
          </div>
          <div className="flex items-center gap-2.5">
            {businesses.length > 1 && (
              <BusinessSwitcher businesses={businesses} value={activeBusiness?.id ?? ''} onChange={setActiveBusinessId} />
            )}
            <NotificationBell
              unread={unreadCount}
              open={notifOpen}
              onToggle={() => setNotifOpen((open) => !open)}
              refEl={notifRef}
              notifications={notifications}
              onMarkAllRead={markAllRead}
            />
            <button
              onClick={() => setCommandOpen(true)}
              data-tour-id="command-console-trigger"
              className="flex h-9 items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
            >
              <Sparkles className="size-3.5" />
              Ask QOTAN
              <kbd className="font-mono text-[11px] opacity-70">⌘K</kbd>
            </button>
            <button
              onClick={() => {
                if (activeBusiness) {
                  window.dispatchEvent(new CustomEvent('qotan:show-around', { detail: { businessId: activeBusiness.id } }))
                }
              }}
              className="hidden h-9 items-center rounded-lg border border-border bg-card px-3 text-xs font-medium text-muted-foreground hover:bg-muted lg:inline-flex"
              title="Show me around"
            >
              Tour
            </button>
          </div>
        </header>

        {/* Mobile top bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur-md lg:hidden">
          <button onClick={() => setNavSheetOpen(true)} aria-label="Open menu" className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted">
            <Menu className="size-5" />
          </button>
          <div className="flex items-center gap-2">
            <QotanCore state={coreState} size="sm" />
            <span className="text-sm font-semibold tracking-[0.08em]">QOTAN</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCommandOpen(true)}
              aria-label="Ask QOTAN"
              className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary transition-colors hover:bg-primary/15"
            >
              <Sparkles className="size-4" />
            </button>
            <NotificationBell
              unread={unreadCount}
              open={notifOpen}
              onToggle={() => setNotifOpen((open) => !open)}
              refEl={notifRef}
              notifications={notifications}
              onMarkAllRead={markAllRead}
              compact
            />
          </div>
        </header>

        <div className="relative mx-auto w-full max-w-[1240px] px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-16 lg:pt-8" key={active}>
          <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
            {active === 'Home' && activeBusiness && (
              <div data-tour-id="command-center">
                <CommandCenter
                  business={activeBusiness}
                  members={members}
                  membersError={membersError}
                  onNavigate={goTo}
                  onAsk={() => setCommandOpen(true)}
                />
              </div>
            )}

            {active !== 'Home' && (
              <SectionHeader
                kicker={SECTION_META[active].kicker}
                title={
                  active === 'Integrations'
                    ? 'Channels & payments'
                    : active === 'Connectors'
                      ? 'Data connectors'
                      : active === 'Knowledge'
                        ? "What QOTAN knows"
                        : active === 'Automations'
                          ? 'Running on its own'
                          : active
                }
                lede={
                  active === 'Knowledge'
                    ? 'Everything QOTAN has been taught about your business. It answers customers from this memory.'
                    : active === 'Automations'
                      ? 'Rules QOTAN executes without you. Each run is logged and reversible.'
                      : undefined
                }
              />
            )}

            {active === 'Products' && activeBusiness && <ProductsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}
            {active === 'Knowledge' && activeBusiness && <KnowledgePanel businessId={activeBusiness.id} />}
            {active === 'Orders' && activeBusiness && <OrdersPanel businessId={activeBusiness.id} />}
            {active === 'Customers' && activeBusiness && <CustomersPanel businessId={activeBusiness.id} />}
            {active === 'Marketing' && activeBusiness && <MarketingPanel businessId={activeBusiness.id} role={activeBusiness.role} />}
            {active === 'Analytics' && activeBusiness && <AnalyticsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}
            {active === 'Automations' && activeBusiness && <AutomationsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}
            {active === 'Conversations' && activeBusiness && (
              <InboxPanel businessId={activeBusiness.id} role={activeBusiness.role} userId={user.id} />
            )}
            {active === 'AI' && activeBusiness && <AiChatPanel businessId={activeBusiness.id} role={activeBusiness.role} />}
            {active === 'Settings' && activeBusiness && <SystemSettings business={activeBusiness} />}
            {active === 'Integrations' && activeBusiness && (
              <IntegrationsPanel businessId={activeBusiness.id} role={activeBusiness.role} />
            )}
            {active === 'Connectors' && activeBusiness && <ConnectorsPanel businessId={activeBusiness.id} role={activeBusiness.role} />}
            {active === 'Diagnostics' && activeBusiness && <AiDiagnosticsPanel businessId={activeBusiness.id} />}
            {active === 'Billing' && activeBusiness && (
              <SubscriptionPanel businessId={activeBusiness.id} role={activeBusiness.role} />
            )}
          </div>
        </div>
      </section>

      {/* ── Mobile bottom tabs ───────────────────────────────────────── */}
      <nav
        aria-label="Primary mobile"
        className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-stretch border-t border-border bg-background/90 backdrop-blur-md lg:hidden"
      >
        {MOBILE_TABS.map(({ label, icon: Icon }) => (
          <button
            key={label}
            onClick={() => goTo(label)}
            aria-current={active === label ? 'page' : undefined}
            className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium ${
              active === label ? 'text-primary' : 'text-muted-foreground'
            }`}
          >
            <Icon className="size-5" />
            {label}
          </button>
        ))}
        <button
          onClick={() => setNavSheetOpen(true)}
          className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium ${
            ['Products', 'Knowledge', 'Marketing', 'Analytics', 'Automations', 'Settings', 'Integrations', 'Connectors', 'Diagnostics', 'Billing'].includes(active)
              ? 'text-primary'
              : 'text-muted-foreground'
          }`}
        >
          <Menu className="size-5" />
          More
        </button>
      </nav>

      {/* ── Mobile FAB: Ask QOTAN ─────────────────────────────────────── */}
      <button
        onClick={() => setCommandOpen(true)}
        aria-label="Ask QOTAN"
        className="fixed bottom-20 right-4 z-30 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-xl shadow-black/20 transition-transform hover:scale-105 active:scale-95 lg:hidden"
      >
        <Sparkles className="size-6" />
      </button>

      {/* ── Mobile nav sheet ─────────────────────────────────────────── */}
      {navSheetOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-background/70 backdrop-blur-sm" onClick={() => setNavSheetOpen(false)} />
          <aside className="animate-in slide-in-from-left duration-200 absolute inset-y-0 left-0 flex w-[280px] flex-col border-r border-border bg-sidebar">
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <div className="flex items-center gap-2.5">
                <QotanCore state={coreState} size="sm" />
                <span className="font-semibold tracking-[0.08em]">QOTAN</span>
              </div>
              <button onClick={() => setNavSheetOpen(false)} aria-label="Close menu" className="grid size-8 place-items-center rounded-lg text-muted-foreground">
                <X className="size-4" />
              </button>
            </div>
            <div className="px-3 pt-4">
              <button
                onClick={() => {
                  setNavSheetOpen(false)
                  setCommandOpen(true)
                }}
                className="flex w-full items-center justify-between rounded-lg border border-primary/30 bg-primary/10 px-3 py-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="size-3.5" />
                  Ask QOTAN
                </span>
                <kbd className="rounded border border-primary/20 bg-card px-1.5 py-0.5 font-mono text-[10px]">⌘K</kbd>
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Full">
              {NAV_GROUPS.map((group) => (
                <div key={group.label} className="mb-5">
                  <p className="q-label px-3 pb-2">{group.label}</p>
                  {group.items.map(({ label, icon: Icon }) => (
                    <button
                      key={label}
                      onClick={() => goTo(label)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium ${
                        active === label ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-muted-foreground'
                      }`}
                    >
                      <Icon className="size-4" />
                      {label}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
            <div className="border-t border-border p-4">
              {businesses.length > 1 && (
                <div className="mb-3">
                  <p className="q-label mb-2">Workspace</p>
                  <BusinessSwitcher businesses={businesses} value={activeBusiness?.id ?? ''} onChange={setActiveBusinessId} wide />
                </div>
              )}
              <button
                onClick={handleSignOut}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs font-medium text-muted-foreground"
              >
                <LogOut className="size-4" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* ── Command console overlay ──────────────────────────────────── */}
      {commandOpen && activeBusiness && (
        <CommandConsole businessId={activeBusiness.id} businessName={activeBusiness.name} onClose={() => setCommandOpen(false)} onNavigate={goTo} />
      )}

      {/* ── QOTAN Activation Tour ──────────────────────────────────────── */}
      {showActivation && activeBusiness && (
        <QotanActivation
          businessId={activeBusiness.id}
          businessName={activeBusiness.name}
          onExit={() => { setShowActivation(false); setActivationDismissed(true) }}
          onNavigate={goTo}
        />
      )}
      </main>
    </QotanUiContextProvider>
  )
}

/* ── Header widgets ─────────────────────────────────────────────────── */

function BusinessSwitcher({
  businesses,
  value,
  onChange,
  wide,
}: {
  businesses: UserBusiness[]
  value: string
  onChange: (id: string) => void
  wide?: boolean
}) {
  return (
    <div className={`relative flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 ${wide ? 'w-full' : ''}`}>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="Active workspace"
        className="w-full cursor-pointer appearance-none truncate bg-transparent pr-5 text-xs font-medium outline-none [&>option]:bg-popover [&>option]:text-popover-foreground"
      >
        {businesses.map((business) => (
          <option key={business.id} value={business.id}>
            {business.name}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-3.5 text-muted-foreground" />
    </div>
  )
}

function NotificationBell({
  unread,
  open,
  onToggle,
  refEl,
  notifications,
  onMarkAllRead,
  compact,
}: {
  unread: number
  open: boolean
  onToggle: () => void
  refEl: RefObject<HTMLDivElement | null>
  notifications: AutomationNotification[]
  onMarkAllRead: () => void
  compact?: boolean
}) {
  return (
    <div className="relative" ref={refEl}>
      <button
        onClick={onToggle}
        aria-expanded={open}
        aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
        className={`grid place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${
          compact ? 'size-9' : 'size-9 border border-border'
        }`}
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-destructive text-[10px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="q-glass animate-in fade-in slide-in-from-top-1 duration-150 absolute right-0 top-full z-30 mt-2 w-80 overflow-hidden rounded-xl border border-border shadow-xl shadow-black/20">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-xs font-semibold">Automation activity</p>
            {unread > 0 && (
              <button onClick={onMarkAllRead} className="inline-flex min-h-9 items-center text-[11px] font-medium text-primary hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-5 text-muted-foreground">
                Nothing yet. Automations report their activity here.
              </p>
            ) : (
              notifications.map((item) => (
                <div key={item.id} className={`border-b border-border/60 px-4 py-3 last:border-0 ${item.read ? '' : 'bg-primary/[0.06]'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold leading-5">{item.title}</p>
                    {!item.read && <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-4.5 text-muted-foreground">{item.message}</p>
                  <p className="q-num mt-1 text-[11px] text-muted-foreground/70">
                    {new Date(item.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/* ── System settings ───────────────────────────────────────────────── */

function SystemSettings({ business }: { business: UserBusiness }) {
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
    <Surface className="max-w-2xl p-6">
      <h2 className="text-sm font-semibold">Business profile</h2>
      <p className="mt-1 text-xs text-muted-foreground">How QOTAN addresses and understands your operation.</p>
      <form onSubmit={handleSubmit} className="mt-6 grid gap-4">
        <Field label="Business name" htmlFor="settings-name">
          <Input id="settings-name" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} />
        </Field>
        <Field label="Slug" htmlFor="settings-slug" hint="Lowercase letters, numbers, and hyphens. Used in links.">
          <Input id="settings-slug" value={slug} onChange={(event) => setSlug(event.target.value)} pattern="[a-z0-9-]+" />
        </Field>
        <Field label="Description" htmlFor="settings-desc">
          <Textarea id="settings-desc" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        {message?.kind === 'error' && <ErrorNote>{message.text}</ErrorNote>}
        {message?.kind === 'success' && <SuccessNote>{message.text}</SuccessNote>}
        <div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </Surface>
  )
}

/* ── First-run: create workspace ────────────────────────────────────── */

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
    <main className="q-field relative flex min-h-screen items-center justify-center overflow-hidden px-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mb-5 flex items-center justify-center gap-3">
            <QotanCore state="thinking" size="lg" />
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.03em]">First, the basics</h1>
          <p className="mx-auto mt-2 max-w-sm text-[13px] leading-6 text-muted-foreground">
            Welcome{user.email ? `, ${firstName(user)}` : ''}. Give your operation a name and QOTAN will start learning it.
          </p>
        </div>
        <Surface level="raised" className="p-7">
          <form onSubmit={handleSubmit} className="grid gap-5">
            {error && <ErrorNote>{error}</ErrorNote>}
            <Field label="What is your business called?" htmlFor="create-business-name">
              <Input
                id="create-business-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Zuma Collections"
                autoFocus
              />
            </Field>
            <Field label="What does it sell?" htmlFor="create-business-desc">
              <Textarea
                id="create-business-desc"
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="A sentence is enough — you can teach QOTAN more later."
              />
            </Field>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <>
                  <QotanCore state="thinking" size="xs" />
                  Initializing…
                </>
              ) : (
                'Bring QOTAN online'
              )}
            </button>
          </form>
        </Surface>
      </div>
    </main>
  )
}

export default QotanDashboard
