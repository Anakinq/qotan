import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; business?: string }> }) {
  const sp = await searchParams
  const admin = createAdminSupabaseClient()
  let q = admin.from('platform_audit_logs').select('id,actor_email,action,target_type,target_id,business_id,created_at').order('created_at', { ascending: false }).limit(100)
  if (sp.action) q = q.eq('action', sp.action)
  if (sp.business) q = q.eq('business_id', sp.business)
  const { data } = await q
  const { data: bizAudits } = await admin.from('audit_logs').select('id,action,business_id,created_at').order('created_at', { ascending: false }).limit(50)
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Audit Logs</h1>
      <form className="flex gap-2">
        <input name="action" defaultValue={sp.action} placeholder="Action e.g. BUSINESS_SUSPENDED" className="rounded border px-3 py-2 text-xs" />
        <input name="business" defaultValue={sp.business} placeholder="Business ID" className="rounded border px-3 py-2 text-xs" />
        <button className="rounded bg-primary px-3 py-2 text-xs text-white">Filter</button>
      </form>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Platform audit (owner actions)</h3>
        <table className="mt-2 w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Time</th><th className="p-2">Actor</th><th className="p-2">Action</th><th className="p-2">Target</th></tr></thead>
          <tbody>
            {(data ?? []).map(r=> (
              <tr key={r.id} className="border-b last:border-0"><td className="p-2 text-muted-foreground">{new Date((r as unknown as { created_at: string }).created_at).toLocaleString()}</td><td className="p-2">{(r as unknown as { actor_email: string }).actor_email}</td><td className="p-2 font-mono">{r.action}</td><td className="p-2">{r.target_type ?? ''} {r.target_id ? String(r.target_id).slice(0,8) : ''}</td></tr>
            ))}
            {(data ?? []).length===0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No platform audit yet</td></tr>}
          </tbody>
        </table>
      </Surface>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Business audit (sample)</h3>
        <table className="mt-2 w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Time</th><th className="p-2">Action</th><th className="p-2">Business</th></tr></thead>
          <tbody>
            {(bizAudits ?? []).map((r: { id: string; action: string; business_id: string; created_at: string })=> (
              <tr key={r.id} className="border-b last:border-0"><td className="p-2 text-muted-foreground">{new Date(r.created_at).toLocaleString()}</td><td className="p-2">{r.action}</td><td className="p-2">{r.business_id.slice(0,8)}</td></tr>
            ))}
          </tbody>
        </table>
      </Surface>
    </div>
  )
}
