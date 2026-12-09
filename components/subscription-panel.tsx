'use client'

import { useEffect, useState } from 'react'

interface BusinessSubscription {
  id: string
  status: string
  cancelAtPeriodEnd: boolean
  currentPeriodEnd: string
  plan: { name: string; code: string } | null
}

export function SubscriptionPanel({ businessId, role }: { businessId: string; role: string }) {
  const [subscription, setSubscription] = useState<BusinessSubscription | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canManage = role === 'owner' || role === 'admin'

  useEffect(() => {
    let active = true
    setSubscription(null)
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const response = await fetch(`/api/business/subscription?businessId=${encodeURIComponent(businessId)}`)
        const result = await response.json()
        if (!response.ok) throw new Error(result.error ?? 'Unable to load subscription')
        if (active) setSubscription(result.data?.subscription ?? null)
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load subscription')
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [businessId])

  async function changeCancellation(cancelAtPeriodEnd: boolean) {
    const date = subscription ? new Date(subscription.currentPeriodEnd).toLocaleDateString() : ''
    const prompt = cancelAtPeriodEnd
      ? `Schedule this subscription to end on ${date}? You will keep access through that date.`
      : 'Keep this subscription active after its scheduled end date?'
    if (!window.confirm(prompt)) return

    setSaving(true)
    setError(null)
    try {
      const response = await fetch('/api/business/subscription', {
        method: cancelAtPeriodEnd ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessId }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? 'Unable to update subscription')
      setSubscription(result.data.subscription)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to update subscription')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="text-sm font-semibold">Subscription</h2>
      {loading ? (
        <p className="mt-3 text-xs text-muted-foreground">Loading subscription…</p>
      ) : error && !subscription ? (
        <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>
      ) : subscription ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{subscription.plan?.name ?? 'Paid plan'}</span>
            <span className="rounded bg-muted px-2 py-0.5 text-xs">{subscription.status}</span>
            {subscription.cancelAtPeriodEnd && (
              <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Cancellation scheduled</span>
            )}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Current paid access through {new Date(subscription.currentPeriodEnd).toLocaleDateString()}.
            {subscription.cancelAtPeriodEnd ? ' Access will end on this date.' : ''}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            This changes QOTAN access only and does not contact Paystack or initiate a refund. Manage any separate provider-side recurring agreement directly with the provider.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={() => void changeCancellation(!subscription.cancelAtPeriodEnd)}
              disabled={saving}
              className="mt-4 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-muted disabled:opacity-50"
            >
              {saving ? 'Saving…' : subscription.cancelAtPeriodEnd ? 'Undo scheduled cancellation' : 'Cancel at period end'}
            </button>
          )}
        </>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">No current paid subscription to manage.</p>
      )}
      {error && subscription && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
      {!canManage && subscription && (
        <p className="mt-3 text-xs text-muted-foreground">Ask a business owner or admin to change this subscription.</p>
      )}
    </section>
  )
}
