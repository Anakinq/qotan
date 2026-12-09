import Link from 'next/link'

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'
import { getPlatformSystemChecks } from '@/lib/platform/system-health'

export const dynamic = 'force-dynamic'

export default async function SystemPage() {
  const admin = createAdminSupabaseClient()
  const checks = await getPlatformSystemChecks(admin)
  const statusClass = {
    healthy: 'border-green-200 bg-green-50 text-green-900',
    warning: 'border-amber-200 bg-amber-50 text-amber-950',
    unavailable: 'border-red-200 bg-red-50 text-red-900',
  } as const

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">System readiness</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          These checks cover database reachability, provider configuration, audit storage, and stuck automation runs.
          Provider configuration is not a live provider connection test.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {checks.map((check) => (
          <div key={check.name} className={`rounded border p-4 ${statusClass[check.status]}`}>
            <p className="text-sm font-semibold">{check.name}: {check.status}</p>
            <p className="mt-1 text-xs">{check.detail}</p>
          </div>
        ))}
      </div>
      <Surface className="p-4">
        <h2 className="text-sm font-semibold">Recovery notes</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>For provider failures, use the business AI diagnostics connection test and review the configured fallback chain.</li>
          <li>For stale automation runs, inspect recent runs in <Link className="text-primary underline" href="/owner/automations">Automations</Link> before retrying them.</li>
          <li>For database or audit errors, check deployment logs using the request correlation ID; this page never displays secret values.</li>
        </ul>
      </Surface>
    </div>
  )
}
