import { Surface } from '@/components/ui/surface'
import { getPlatformSubscriptions } from '@/lib/platform/queries'
import { formatMoney } from '@/lib/utils'
import { UpgradeButton } from '@/components/owner/UpgradeButton'

export const dynamic = 'force-dynamic'

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function limit(value: unknown): string {
  if (value === null || value === undefined) return 'unlimited'
  return String(value)
}

export default async function SubscriptionsPage() {
  const { plans, summary, rows } = await getPlatformSubscriptions()

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Subscriptions / Billing</h1>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="MRR" value={formatMoney(summary.mrrNgn)} hint="active subscriptions only" />
        <Stat label="Active subscriptions" value={summary.active} />
        <Stat label="Trials" value={summary.trials} />
        <Stat label="Past due" value={summary.pastDue} />
      </div>

      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Plans</h3>
        <p className="mt-1 text-xs text-amber-600">
          Placeholder NGN prices — edit the <code>plans</code> rows before launch.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-4">Plan</th>
                <th className="py-1 pr-4">Price</th>
                <th className="py-1 pr-4">AI msgs/mo</th>
                <th className="py-1 pr-4">Channels</th>
                <th className="py-1 pr-4">Seats</th>
                <th className="py-1 pr-4">Trial</th>
                <th className="py-1 pr-4">Subscribers</th>
                <th className="py-1 pr-4">Actions</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => {
                const code = String(plan.code)
                const bucket = summary.byPlan.find((p) => p.code === code)
                return (
<tr key={code} className="border-t">
                    <td className="py-1.5 pr-4">
                      <span className="font-medium">{String(plan.name)}</span>
                      {plan.is_default ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px]">default</span> : null}
                      {plan.is_public ? null : <span className="ml-2 text-[10px] text-muted-foreground">hidden</span>}
                    </td>
                    <td className="py-1.5 pr-4">{formatMoney(Number(plan.price_ngn ?? 0))}/mo</td>
                    <td className="py-1.5 pr-4">{limit(plan.monthly_ai_messages)}</td>
                    <td className="py-1.5 pr-4">{limit(plan.max_channels)}</td>
                    <td className="py-1.5 pr-4">{limit(plan.max_team_seats)}</td>
                    <td className="py-1.5 pr-4">{Number(plan.trial_days ?? 0)}d</td>
                    <td className="py-1.5 pr-4">{bucket?.count ?? 0}</td>
                    <td className="py-1.5 pr-4">
                      {plan.code !== 'free_trial' && (
                        <UpgradeButton planCode={code} planName={String(plan.name)} _planPriceNgn={Number(plan.price_ngn ?? 0)} />
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Surface>

      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Recent subscriptions</h3>
        {rows.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">No subscriptions yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {rows.map((row) => (
              <li key={`${row.businessId}-${row.planCode ?? 'x'}`} className="flex items-center justify-between gap-3 text-xs">
                <span className="font-medium">{row.businessName ?? row.businessId.slice(0, 8)}</span>
                <span className="text-muted-foreground">{row.planName ?? '—'}</span>
                <span>{formatMoney(row.priceNgn)}</span>
                <span className="rounded bg-muted px-1.5 py-0.5">{row.status}</span>
                <span className="text-muted-foreground">
                  {row.currentPeriodEnd ? `ends ${new Date(row.currentPeriodEnd).toLocaleDateString()}` : '—'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Surface>
    </div>
  )
}
