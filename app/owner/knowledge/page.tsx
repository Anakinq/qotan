import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function KnowledgePage() {
  const admin = createAdminSupabaseClient()
  const [products, faqs, policies, inv, del, pay, hours] = await Promise.all([
    admin.from('products').select('id',{count:'exact',head:true}),
    admin.from('business_faqs').select('id',{count:'exact',head:true}),
    admin.from('business_policies').select('id',{count:'exact',head:true}),
    admin.from('inventory').select('id',{count:'exact',head:true}),
    admin.from('business_delivery').select('id',{count:'exact',head:true}),
    admin.from('business_payment_info').select('id',{count:'exact',head:true}),
    admin.from('business_hours').select('id',{count:'exact',head:true}),
  ])
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Knowledge</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Products</p><p className="text-lg font-semibold">{products.count ?? 0}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">FAQs</p><p className="text-lg font-semibold">{faqs.count ?? 0}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Policies</p><p className="text-lg font-semibold">{policies.count ?? 0}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Inventory rows</p><p className="text-lg font-semibold">{inv.count ?? 0}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Delivery configs</p><p className="text-lg font-semibold">{del.count ?? 0}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Payment configs</p><p className="text-lg font-semibold">{pay.count ?? 0}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Hours rows</p><p className="text-lg font-semibold">{hours.count ?? 0}</p></div>
      </div>
      <Surface className="p-4">
        <p className="text-xs text-muted-foreground">Teach QOTAN proposals are platform-wide monitored via knowledge_proposals table.</p>
      </Surface>
    </div>
  )
}
