import Link from 'next/link'
import { notFound } from 'next/navigation'
import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { getBusinessDetail } from '@/lib/platform/queries'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function BusinessDetail({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params
  const d = await getBusinessDetail(businessId)
  if (!d.business) notFound()
  const admin = createAdminSupabaseClient()
  const { data: audits } = await admin.from('audit_logs').select('id,action,created_at').eq('business_id', businessId).order('created_at', { ascending: false }).limit(10)
  const { data: convs } = await admin.from('ai_conversations').select('id,status,created_at').eq('business_id', businessId).order('created_at', { ascending: false }).limit(5)
  return (
    <div className="space-y-4">
      <Link href="/owner/businesses" className="text-xs text-primary">← Back</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{d.business.name}</h1>
          <p className="text-xs text-muted-foreground">{d.business.slug} • {d.business.status} • created {new Date(d.business.created_at).toLocaleDateString()}</p>
          <p className="text-xs text-muted-foreground">{d.business.description ?? ''}</p>
        </div>
        <BusinessActions businessId={businessId} status={d.business.status} />
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {Object.entries(d.counts).map(([k,v])=> (
          <div key={k} className="rounded border bg-card p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-semibold">{String(v)}</p></div>
        ))}
      </div>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Members</h3>
        <ul className="mt-2 space-y-1 text-xs">
          {d.members.map((m: { user_id: string; role: string })=> {
            const prof = d.memberProfiles.find(p=> p.user_id===m.user_id)
            return <li key={m.user_id} className="flex justify-between"><span>{prof?.email ?? m.user_id} {prof?.full_name ? `(${prof.full_name})` : ''}</span><span className="rounded bg-muted px-2 py-0.5">{m.role}</span></li>
          })}
        </ul>
      </Surface>
      <div className="grid gap-4 lg:grid-cols-2">
        <Surface className="p-4">
          <h3 className="text-sm font-semibold">Recent conversations</h3>
          <ul className="mt-2 space-y-1 text-xs">
            {(convs ?? []).map((c: { id: string; status: string })=> <li key={c.id} className="flex justify-between"><span>{c.id.slice(0,8)} {c.status}</span><span className="text-muted-foreground">{new Date((c as unknown as { created_at: string }).created_at).toLocaleString()}</span></li>)}
            {(convs?.length ?? 0)===0 && <li className="text-muted-foreground">None</li>}
          </ul>
        </Surface>
        <Surface className="p-4">
          <h3 className="text-sm font-semibold">Recent audit</h3>
          <ul className="mt-2 space-y-1 text-xs">
            {(audits ?? []).map((a: { id: string; action: string })=> <li key={a.id} className="flex justify-between"><span>{a.action}</span><span className="text-muted-foreground">{new Date((a as unknown as { created_at: string }).created_at).toLocaleString()}</span></li>)}
            {(audits?.length ?? 0)===0 && <li className="text-muted-foreground">None</li>}
          </ul>
        </Surface>
      </div>
      <Health businessId={businessId} />
    </div>
  )
}

function BusinessActions({ businessId, status }: { businessId: string; status: string }) {
  return (
    <div className="flex gap-2">
      <form action={suspend} className="contents">
        <input type="hidden" name="businessId" value={businessId} />
        <button className="rounded border px-3 py-2 text-xs hover:bg-muted">{status==='suspended' ? 'Reactivate' : 'Suspend'}</button>
      </form>
    </div>
  )
}

async function suspend(formData: FormData) {
  'use server'
  const businessId = String(formData.get('businessId') ?? '')
  const { createAdminSupabaseClient } = await import('@/lib/auth/supabase-server')
  const { getCurrentUser } = await import('@/lib/auth/supabase-server')
  const { getPlatformRole, writePlatformAudit } = await import('@/lib/platform/auth')
  const user = await getCurrentUser()
  if (!user) return
  const role = await getPlatformRole(user.id)
  if (role !== 'qotan_owner') return
  const admin = createAdminSupabaseClient()
  const { data: biz } = await admin.from('businesses').select('status').eq('id', businessId).maybeSingle()
  const next = biz?.status === 'suspended' ? 'active' : 'suspended'
  await admin.from('businesses').update({ status: next }).eq('id', businessId)
  await writePlatformAudit(user.id, user.email ?? '', next==='suspended' ? 'BUSINESS_SUSPENDED' : 'BUSINESS_REACTIVATED', { targetType: 'business', targetId: businessId, businessId, metadata: { from: biz?.status, to: next } })
}

async function Health({ businessId }: { businessId: string }) {
  const admin = (await import('@/lib/auth/supabase-server')).createAdminSupabaseClient()
  const [aiCfg, failingAutos] = await Promise.all([
    admin.from('ai_agent_settings').select('enabled').eq('business_id', businessId).maybeSingle(),
    admin.from('automation_runs' as unknown as string).select('id').eq('business_id', businessId).eq('status','failed').limit(5).then(r=>r.data as unknown[], ()=>[]),
  ])
  const issues: string[] = []
  if (aiCfg.data && aiCfg.data.enabled === false) issues.push('AI agent disabled')
  if (!aiCfg.data) issues.push('AI settings not configured')
  if ((failingAutos as unknown[])?.length) issues.push('Recent automation failures')
  return (
    <div className="rounded border bg-card p-4">
      <h3 className="text-sm font-semibold">Health</h3>
      {issues.length===0 ? <p className="mt-2 text-xs text-green-600">No issues detected</p> : <ul className="mt-2 list-disc pl-4 text-xs text-amber-600">{issues.map(i=> <li key={i}>{i}</li>)}</ul>}
    </div>
  )
}
