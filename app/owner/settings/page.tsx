import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const admin = createAdminSupabaseClient()
  const { data } = await admin.from('platform_settings').select('key,value').order('key')
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Platform Settings</h1>
      <Surface className="p-4">
        <p className="text-xs text-muted-foreground">Server-only secrets (OPENAI_API_KEY, SUPABASE_SERVICE_ROLE_KEY) never appear here. Only non-secret settings.</p>
        <table className="mt-3 w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Key</th><th className="p-2">Value</th></tr></thead>
          <tbody>
            {(data ?? []).map(r=> (
              <tr key={r.key} className="border-b last:border-0"><td className="p-2 font-mono">{r.key}</td><td className="p-2">{JSON.stringify(r.value)}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted-foreground">Owner-only writable (is_platform_owner RLS). Feature flags: teach_qotan, automations, ai.</p>
      </Surface>
    </div>
  )
}
