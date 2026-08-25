import { Surface } from '@/components/ui/surface'

export default function SubscriptionsPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Subscriptions / Billing</h1>
      <Surface className="p-6">
        <p className="text-sm font-semibold">Not available yet</p>
        <p className="mt-1 text-xs text-muted-foreground">QOTAN does not yet have a subscriptions table or Paystack integration. No fake MRR is shown. To enable, create migration with tables: subscriptions (business_id, plan, status, current_period_end), plans (name, price_cents, limits), payments.</p>
        <ul className="mt-3 list-disc pl-4 text-xs text-muted-foreground">
          <li>Active subscriptions: —</li>
          <li>MRR: —</li>
          <li>Trials: —</li>
        </ul>
      </Surface>
    </div>
  )
}
