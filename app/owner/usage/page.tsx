import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function UsagePage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { period } = await searchParams
  const since = period==='7d' ? new Date(Date.now()-7*86400000).toISOString() : period==='90d' ? new Date(Date.now()-90*86400000).toISOString() : new Date(Date.now()-30*86400000).toISOString()
  const admin = createAdminSupabaseClient()
  // Top businesses by ai_messages
  const msgs = await admin.from('ai_messages').select('business_id,metadata,created_at').eq('role','assistant').gte('created_at', since).limit(2000)
  const byBiz = new Map<string, number>()
  for (const m of msgs.data ?? []) byBiz.set(m.business_id as string, (byBiz.get(m.business_id as string) ?? 0) + 1)
  const sorted = Array.from(byBiz.entries()).sort((a,b)=> b[1]-a[1]).slice(0,20)
  // fetch business names
  const bizIds = sorted.map(s=> s[0])
  const bizNames = bizIds.length ? await admin.from('businesses').select('id,name').in('id', bizIds) : { data: [] as unknown[] }
  const nameMap = new Map(((bizNames.data as unknown[] ?? []) as Array<{ id: string; name: string }>).map((b)=> [b.id, b.name] as [string,string]))
  // Provider/model breakdown from metadata
  const byModel = new Map<string, number>()
  for (const m of msgs.data ?? []) {
    const model = (m.metadata as Record<string, unknown>)?.model as string ?? 'unknown'
    byModel.set(model, (byModel.get(model) ?? 0)+1)
  }
  const total = msgs.data?.length ?? 0
  const failed = (msgs.data ?? []).filter(m=> (m.metadata as Record<string,unknown>)?.error).length
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">AI Usage</h1>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Requests (period)</p><p className="text-lg font-semibold">{total}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Failed</p><p className="text-lg font-semibold">{failed}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Period</p><p className="text-lg font-semibold">{period ?? '30d'}</p><a href="?period=7d" className="text-xs text-primary">7d</a> <a href="?period=90d" className="text-xs text-primary">90d</a></div>
      </div>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Top businesses</h3>
        <table className="mt-2 w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Business</th><th className="p-2">Requests</th><th className="p-2">Est. cost</th></tr></thead>
          <tbody>
            {sorted.map(([id,cnt])=> (
              <tr key={id} className="border-b last:border-0"><td className="p-2">{nameMap.get(id) ?? id.slice(0,8)}</td><td className="p-2">{cnt}</td><td className="p-2 text-muted-foreground">Not available — token counts not yet stored. Track via ai_messages.metadata.tokens if implemented.</td></tr>
            ))}
            {sorted.length===0 && <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">No data</td></tr>}
          </tbody>
        </table>
      </Surface>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">By model</h3>
        <ul className="mt-2 space-y-1 text-xs">
          {Array.from(byModel.entries()).map(([m,c])=> <li key={m} className="flex justify-between"><span>{m}</span><span>{c}</span></li>)}
        </ul>
      </Surface>
    </div>
  )
}
