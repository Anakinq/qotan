import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function AutomationsPage() {
  const admin = createAdminSupabaseClient()
  let runs: unknown[] = []
  try {
    const r = await admin.from('automation_runs' as unknown as string).select('id,business_id,status,created_at,updated_at').order('created_at', { ascending: false }).limit(50)
    runs = (r as { data: unknown[] }).data ?? []
  } catch { runs = [] }
  const success = (runs as Array<{ status: string }>).filter(r=> r.status==='success' || r.status==='executed').length
  const failed = (runs as Array<{ status: string }>).filter(r=> r.status==='failed').length
  const pending = (runs as Array<{ status: string }>).filter(r=> r.status==='pending' || r.status==='queued').length
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Automations</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Success</p><p className="text-lg font-semibold text-green-600">{success}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Failed</p><p className="text-lg font-semibold text-red-600">{failed}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Pending</p><p className="text-lg font-semibold">{pending}</p></div>
      </div>
      <Surface className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">ID</th><th className="p-2">Business</th><th className="p-2">Status</th><th className="p-2">Created</th></tr></thead>
          <tbody>
            {(runs as Array<{ id: string; business_id: string; status: string; created_at: string }>).map(r=> (
              <tr key={r.id} className="border-b last:border-0"><td className="p-2 font-mono">{r.id.slice(0,12)}</td><td className="p-2">{r.business_id.slice(0,8)}</td><td className="p-2"><span className={`rounded px-2 py-0.5 ${r.status==='failed'?'bg-red-100 text-red-600':'bg-muted'}`}>{r.status}</span></td><td className="p-2 text-muted-foreground">{new Date(r.created_at).toLocaleString()}</td></tr>
            ))}
            {runs.length===0 && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">No runs yet</td></tr>}
          </tbody>
        </table>
      </Surface>
    </div>
  )
}
