import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function TeachPage() {
  const admin = createAdminSupabaseClient()
  const { data, count } = await admin.from('knowledge_proposals').select('id,business_id,knowledge_area,operation,status,created_at', { count: 'exact' }).order('created_at', { ascending: false }).limit(50)
  const pending = (data ?? []).filter(r=> r.status==='pending').length
  const applied = (data ?? []).filter(r=> r.status==='applied').length
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Teach QOTAN ({count ?? 0})</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Pending</p><p className="text-lg font-semibold">{pending}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Applied</p><p className="text-lg font-semibold">{applied}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Pipeline</p><p className="text-xs">instruction → AI/deterministic → proposal → confirmation → mutation → audit</p></div>
      </div>
      <Surface className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Time</th><th className="p-2">Business</th><th className="p-2">Area</th><th className="p-2">Op</th><th className="p-2">Status</th></tr></thead>
          <tbody>
            {(data ?? []).map(r=> (
              <tr key={r.id} className="border-b last:border-0"><td className="p-2 text-muted-foreground">{new Date((r as unknown as { created_at: string }).created_at).toLocaleString()}</td><td className="p-2">{String(r.business_id).slice(0,8)}</td><td className="p-2">{r.knowledge_area}</td><td className="p-2">{r.operation}</td><td className="p-2"><span className="rounded bg-muted px-2 py-0.5">{r.status}</span></td></tr>
            ))}
          </tbody>
        </table>
      </Surface>
    </div>
  )
}
