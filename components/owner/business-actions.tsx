'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { Button } from '@/components/ui/button'

/**
 * Suspend / reactivate control for a business. Calls the single owner-only API
 * path and surfaces any refusal (e.g. a non-owner admin gets a 403) instead of
 * failing silently.
 */
export function BusinessActions({ businessId, status }: { businessId: string; status: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const suspended = status === 'suspended'

  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/owner/businesses/${encodeURIComponent(businessId)}/suspend`, {
        method: 'POST',
      })
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) {
        setError(body?.error ?? 'Unable to update business status')
        return
      }
      router.refresh()
    } catch {
      setError('Unable to reach the server')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" onClick={toggle} disabled={busy}>
        {busy ? 'Working…' : suspended ? 'Reactivate' : 'Suspend'}
      </Button>
      {error ? (
        <p role="alert" className="max-w-[16rem] text-right text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
