import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function SystemPage() {
  const admin = createAdminSupabaseClient()
  const checks: Array<{ name: string; ok: boolean; detail: string }> = []
  try {
    await admin.from('businesses').select('id').limit(1)
    checks.push({ name: 'Database', ok: true, detail: 'businesses query succeeded' })
  } catch (e) { checks.push({ name: 'Database', ok: false, detail: String(e) }) }
  // AI provider check (env only, never expose key)
  const provider = process.env.AI_PROVIDER ?? process.env.OPENAI_MODEL ?? 'unknown'
  const hasKey = !!(process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY)
  checks.push({ name: 'AI Provider', ok: hasKey, detail: hasKey ? `provider: ${provider} (key masked)` : 'No OPENAI/OPENROUTER key configured' })
  // Recent errors from audit?
  const { data: recentAu } = await admin.from('platform_audit_logs').select('id').limit(1)
  checks.push({ name: 'Audit log', ok: true, detail: `most recent audit exists: ${!!recentAu?.length}` })
  // Cron health (check automation_runs pending stale > 1h)
  let stale = 0
  try {
    const r = await admin.from('automation_runs' as unknown as string).select('id,created_at').eq('status','pending' as unknown as string).limit(20)
    stale = (r as { data: Array<{ created_at: string }> }).data?.filter(d=> new Date(d.created_at) < new Date(Date.now()-3600000)).length ?? 0
  } catch { /* queue check is best-effort */ }
  checks.push({ name: 'Automation queue', ok: stale===0, detail: stale ? `${stale} stale pending runs` : 'No stale pending runs' })
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">System Health</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        {checks.map(c=> (
          <div key={c.name} className={`rounded border p-4 ${c.ok?'bg-green-50 border-green-200':'bg-red-50 border-red-200'}`}>
            <p className="text-sm font-semibold">{c.name} {c.ok ? '✓' : '✕'}</p>
            <p className="text-xs text-muted-foreground">{c.detail}</p>
          </div>
        ))}
      </div>
      <Surface className="p-4">
        <h3 className="text-sm font-semibold">Recent platform errors (from logs)</h3>
        <p className="mt-2 text-xs text-muted-foreground">Server errors are logged via lib/logger with correlation IDs. Check Vercel logs for x-qotan-request-id.</p>
      </Surface>
    </div>
  )
}
