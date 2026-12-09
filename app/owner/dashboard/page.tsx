import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { getPlatformMetrics, getPlatformSubscriptions } from '@/lib/platform/queries'
import { getPlatformDashboardAlerts } from '@/lib/platform/dashboard-alerts'
import { formatMoney } from '@/lib/utils'
import { Surface } from '@/components/ui/surface'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

function Card({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <div className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold">{value}</p>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>
}

export default async function OwnerDashboard({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { period } = await searchParams
  const p = (period as 'today'|'7d'|'30d'|'90d'|'all') ?? '30d'
  const m = await getPlatformMetrics(p)
  const { summary: subs } = await getPlatformSubscriptions()
  const admin = createAdminSupabaseClient()
  const [alerts, { data: recentBiz }, { data: recentConv }, { data: recentBriefings }] = await Promise.all([
    getPlatformDashboardAlerts(admin),
    admin.from('businesses').select('id,name,status,created_at').order('created_at', { ascending: false }).limit(5),
    admin.from('ai_conversations').select('id,business_id,status,created_at').order('created_at', { ascending: false }).limit(5),
    admin
      .from('briefings')
      .select('business_id,period_start,revenue_ngn,orders_count,new_customers,unanswered_conversations,handed_over_conversations,low_stock_products,failed_outbound_messages,suggested_action')
      .order('period_start', { ascending: false })
      .limit(10),
  ])
  const alertStyle = {
    warning: 'border-amber-300 bg-amber-50 text-amber-950',
    info: 'border-border bg-muted/40 text-foreground',
  } as const

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Owner Dashboard</h1>
        <div className="flex gap-1">
          {(['today','7d','30d','90d','all'] as const).map(k=> (
            <Link key={k} href={`/owner/dashboard?period=${k}`} className={`rounded px-3 py-1 text-xs ${p===k?'bg-primary text-white':'bg-muted'}`}>{k}</Link>
          ))}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Businesses" value={m.businesses.total} hint={`${m.businesses.active} active • ${m.businesses.newPeriod} new in period`} />
        <Card label="Users" value={m.users.total} hint="total profiles" />
        <Card label="Conversations" value={m.conversations.total} hint={`${m.conversations.active} open • ${m.conversations.escalated} escalated`} />
        <Card label="AI Requests" value={m.messages.aiTotal} hint={`${m.messages.aiFailed} failed • ${m.messages.today} msgs today`} />
      </div>
      <Surface className="p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">Operations &amp; AI usage alerts</h2>
          <p className="text-xs text-muted-foreground">Dashboard-only warnings; customer replies are never blocked.</p>
        </div>
        <ul className="mt-3 space-y-2">
          {alerts.map((alert) => (
            <li key={alert.id} className={`rounded border p-3 text-xs ${alertStyle[alert.severity]}`}>
              <p className="font-semibold">{alert.title}</p>
              <p className="mt-1">{alert.detail}</p>
              <Link href={alert.href} className="mt-1 inline-block underline">{alert.linkLabel} →</Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[11px] text-muted-foreground">
          Dollar costs are estimated with provisional model pricing, so they are not used to trigger budget alerts.
        </p>
      </Surface>
      <div className="grid gap-4 lg:grid-cols-2">
        <Surface className="p-4">
          <h3 className="text-sm font-semibold">New businesses — period {p}</h3>
          <p className="text-xs text-muted-foreground">{m.businesses.newPeriod} created</p>
          <ul className="mt-3 space-y-2">
            {(recentBiz ?? []).map(b=> (
              <li key={b.id} className="flex justify-between text-xs"><Link href={`/owner/businesses/${b.id}`} className="text-primary hover:underline">{b.name}</Link><span className="text-muted-foreground">{new Date(b.created_at).toLocaleDateString()} {b.status}</span></li>
            ))}
          </ul>
        </Surface>
        <Surface className="p-4">
          <h3 className="text-sm font-semibold">Recent conversations</h3>
          <ul className="mt-3 space-y-2">
            {(recentConv ?? []).map(c=> (
              <li key={c.id} className="flex justify-between text-xs"><span>{c.id.slice(0,8)} {c.status}</span><span className="text-muted-foreground">{new Date(c.created_at).toLocaleString()}</span></li>
            ))}
          </ul>
          <div className="mt-4 rounded bg-muted p-2 text-xs">
            <p className="font-semibold">Revenue</p>
            <p className="text-muted-foreground">
              MRR: {formatMoney(subs.mrrNgn)} • {subs.active} active • {subs.trials} trials • {subs.pastDue} past due.{' '}
              <Link href="/owner/subscriptions" className="text-primary hover:underline">Manage subscriptions →</Link>
            </p>
          </div>
        </Surface>
      </div>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Latest briefings</h3>
        {recentBriefings && recentBriefings.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {(recentBriefings as Array<{ business_id: string; period_start: string; revenue_ngn: number; orders_count: number; new_customers: number; unanswered_conversations: number; handed_over_conversations: number; low_stock_products: number; failed_outbound_messages: number; suggested_action: string }>).map((b) => (
              <li key={`${b.business_id}-${b.period_start}`} className="rounded-lg border border-border p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{new Date(b.period_start).toLocaleDateString()}</span>
                  <span className="text-muted-foreground">{b.business_id.slice(0, 8)}</span>
                </div>
                <div className="mt-1 flex gap-4 text-muted-foreground">
                  <span>₦{b.revenue_ngn.toLocaleString()} · {b.orders_count} orders</span>
                  <span>{b.new_customers} new customers</span>
                </div>
                {b.unanswered_conversations > 0 && (
                  <p className="mt-1 text-destructive text-[11px]">⚠ {b.unanswered_conversations} unanswered</p>
                )}
                {b.low_stock_products > 0 && (
                  <p className="mt-1 text-amber-600 text-[11px]">⚠ {b.low_stock_products} low stock</p>
                )}
                {b.suggested_action && (
                  <p className="mt-1 text-primary text-[11px]">💡 {b.suggested_action}</p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">No briefings generated yet. Cron runs daily at 03:30 UTC.</p>
        )}
      </Surface>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Platform overview answers</h3>
        <ul className="mt-2 list-disc pl-4 text-xs leading-6 text-muted-foreground">
          <li>Businesses: {m.businesses.total} total, {m.businesses.active} active, {m.businessesToday} today</li>
          <li>Conversations: {m.conversations.total} total, {m.conversations.today} today, {m.conversations.escalated} escalated</li>
          <li>AI: {m.messages.aiTotal} assistant turns in period, {m.messages.aiFailed} failed — provider health via /owner/system</li>
          <li>Products: {m.products.total} • Proposals: {m.proposals.total}</li>
          <li>Inspect any business → <Link href="/owner/businesses" className="text-primary">Businesses</Link> • Audit → <Link href="/owner/audit" className="text-primary">Audit</Link></li>
        </ul>
      </Surface>
    </div>
  )
}
