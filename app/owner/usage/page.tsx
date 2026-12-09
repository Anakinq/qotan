import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'
import { getAiUsageSummary } from '@/lib/ai/cost'

export const dynamic = 'force-dynamic'

export default async function UsagePage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { period } = await searchParams
  const since = period==='7d' ? new Date(Date.now()-7*86400000).toISOString() : period==='90d' ? new Date(Date.now()-90*86400000).toISOString() : new Date(Date.now()-30*86400000).toISOString()
  const admin = createAdminSupabaseClient()
  // AI usage from request logs (cost + tokens)
  const usageSummary = await getAiUsageSummary(admin, { since })
  // Top businesses by ai_messages (for backward compatibility / fallback)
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
  const _total = msgs.data?.length ?? 0
  const _failed = (msgs.data ?? []).filter(m=> (m.metadata as Record<string,unknown>)?.error).length

  // Merge cost data into business rows
  const bizCost = new Map(usageSummary.byBusiness.map(b => [b.businessId, b]))
  const usageLabel = usageSummary.dataStatus === 'unavailable'
    ? 'Usage logs could not be read; totals are unavailable.'
    : usageSummary.dataStatus === 'empty'
      ? 'No provider usage logs were found for this period. Zero logged rows do not prove zero provider cost.'
      : usageSummary.dataStatus === 'truncated'
        ? `Showing a partial rollup of ${usageSummary.requests.toLocaleString()} of ${usageSummary.recordCount?.toLocaleString() ?? 'unknown'} logged requests.`
        : usageSummary.dataStatus === 'incomplete'
          ? `${usageSummary.unknownTokenRequests} request(s) have no positive token count; token and cost totals may be partial.`
        : 'Token totals are provider-reported when available. Dollar costs are provisional estimates from an in-app price table, not provider invoices.'
  const tokensLabel = usageSummary.dataStatus === 'available'
      ? usageSummary.totalTokens.toLocaleString()
      : usageSummary.dataStatus === 'truncated' || usageSummary.dataStatus === 'incomplete'
      ? `≥${usageSummary.totalTokens.toLocaleString()}`
      : '—'
  const costLabel = usageSummary.dataStatus === 'available'
    ? `$${usageSummary.costUsd.toFixed(4)}`
      : usageSummary.dataStatus === 'truncated' || usageSummary.dataStatus === 'incomplete'
      ? 'Partial estimate'
      : '—'
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">AI Usage</h1>
      <p className="text-xs text-muted-foreground">{usageLabel}</p>
      <p className="text-xs text-muted-foreground">USD costs are provisional app-side estimates, not provider invoices, and are not used to block customer replies.</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Requests</p><p className="text-lg font-semibold">{usageSummary.dataStatus === 'unavailable' ? '—' : usageSummary.recordCount ?? usageSummary.requests}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Tokens</p><p className="text-lg font-semibold">{tokensLabel}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Est. cost</p><p className="text-lg font-semibold">{costLabel}</p></div>
        <div className="rounded border bg-card p-4"><p className="text-xs text-muted-foreground">Period</p><p className="text-lg font-semibold">{period ?? '30d'}</p><a href="?period=7d" className="text-xs text-primary">7d</a> <a href="?period=90d" className="text-xs text-primary">90d</a></div>
      </div>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Top businesses</h3>
        <table className="mt-2 w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Business</th><th className="p-2">Requests</th><th className="p-2">Tokens</th><th className="p-2">Est. cost</th></tr></thead>
          <tbody>
            {sorted.map(([id,cnt])=> {
              const cost = bizCost.get(id)
              return (
                <tr key={id} className="border-b last:border-0">
                  <td className="p-2">{nameMap.get(id) ?? id.slice(0,8)}</td>
                  <td className="p-2">{cnt}</td>
                  <td className="p-2">{cost?.tokens?.toLocaleString() ?? '—'}</td>
                  <td className="p-2">{cost ? `$${cost.costUsd.toFixed(4)}` : '—'}</td>
                </tr>
              )
            })}
            {sorted.length===0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">No data</td></tr>}
          </tbody>
        </table>
      </Surface>
<Surface className="p-4">
        <h3 className="text-sm font-semibold">By model</h3>
        <ul className="mt-2 space-y-1 text-xs">
          {usageSummary.byModel.map((m)=> <li key={m.model} className="flex justify-between"><span>{m.model}</span><span>{m.requests} req · {m.tokens.toLocaleString()} tok · ${m.costUsd.toFixed(4)}</span></li>)}
        </ul>
      </Surface>
    </div>
  )
}
