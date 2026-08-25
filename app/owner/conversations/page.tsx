import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

export default async function ConversationsPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string; business?: string }> }) {
  const sp = await searchParams
  const status = sp.status
  const business = sp.business
  const page = parseInt(sp.page ?? '1', 10)
  const size = 20
  const admin = createAdminSupabaseClient()
  let q = admin.from('ai_conversations').select('id,business_id,status,created_at,updated_at', { count: 'exact' }).order('updated_at', { ascending: false }).range((page-1)*size, page*size-1)
  if (status) q = q.eq('status', status)
  if (business) q = q.eq('business_id', business)
  const { data, count } = await q
  const pages = Math.max(1, Math.ceil((count ?? 0)/size))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Conversations ({count ?? 0})</h1>
      <form className="flex flex-wrap gap-2">
        <input name="business" defaultValue={business} placeholder="Business ID" className="rounded border px-3 py-2 text-xs" />
        <select name="status" defaultValue={status ?? ''} className="rounded border px-3 py-2 text-xs"><option value="">All</option><option value="open">open</option><option value="escalated">escalated</option><option value="resolved">resolved</option><option value="closed">closed</option></select>
        <button className="rounded bg-primary px-3 py-2 text-xs text-white">Filter</button>
      </form>
      <Surface className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">ID</th><th className="p-2">Business</th><th className="p-2">Status</th><th className="p-2">Updated</th></tr></thead>
          <tbody>
            {(data ?? []).map(c=> (
              <tr key={c.id} className="border-b last:border-0"><td className="p-2 font-mono">{c.id.slice(0,12)}</td><td className="p-2"><Link href={`/owner/businesses/${c.business_id}`} className="text-primary">{(c.business_id as string).slice(0,8)}</Link></td><td className="p-2"><span className="rounded bg-muted px-2 py-0.5">{c.status}</span></td><td className="p-2 text-muted-foreground">{new Date((c as unknown as { updated_at: string }).updated_at).toLocaleString()}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-between p-3 text-xs"><Link href={`?page=${Math.max(1,page-1)}`} className={page<=1?'pointer-events-none opacity-40':''}>Prev</Link><span>{page}/{pages}</span><Link href={`?page=${page+1}`}>Next</Link></div>
      </Surface>
      <p className="text-xs text-muted-foreground">Read-only monitoring — never mutates customer conversations. Handovers via business inbox.</p>
    </div>
  )
}
