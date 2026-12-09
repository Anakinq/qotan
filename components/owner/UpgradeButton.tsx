'use client'

import { useState } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'

interface UpgradeButtonProps {
  planCode: string
  planName: string
  _planPriceNgn: number
}

export function UpgradeButton({ planCode, planName, _planPriceNgn }: UpgradeButtonProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleUpgrade = async () => {
    setError(null)
    setLoading(true)
    try {
      const response = await fetch('/api/platform/paystack/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planCode,
          successUrl: `${window.location.origin}/owner/subscriptions?upgrade=success`,
          cancelUrl: `${window.location.origin}/owner/subscriptions?upgrade=cancelled`,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error ?? 'Failed to create checkout session')
      }

      if (data.data?.authorizationUrl) {
        window.location.href = data.data.authorizationUrl
      }
    } catch (error) {
      console.error('Upgrade failed:', error)
      setError('Failed to start upgrade. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button
        onClick={handleUpgrade}
        disabled={loading}
        aria-busy={loading}
        type="button"
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50 hover:bg-primary/90"
      >
        {loading ? (
          <>
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            <span>Loading...</span>
          </>
        ) : (
          <>
            Upgrade to {planName}
            <ArrowRight className="size-3" aria-hidden="true" />
          </>
        )}
      </button>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </>
  )
}