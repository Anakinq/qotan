'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, CircleAlert, KeyRound, MessageCircle, PlugZap, ShieldCheck } from 'lucide-react'

interface ConnectionRow {
  provider: 'whatsapp' | 'paystack'
  status: 'connected' | 'disconnected' | 'error'
  external_id: string | null
  phone_number: string | null
  last_error: string | null
  connected_at: string | null
}

export function IntegrationsPanel({ businessId }: { businessId: string }) {
  const [whatsapp, setWhatsapp] = useState({ accountId: '', phoneId: '', token: '' })
  const [paystack, setPaystack] = useState('')
  const [statuses, setStatuses] = useState<Record<string, ConnectionRow | undefined>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const response = await fetch(`/api/integrations?businessId=${encodeURIComponent(businessId)}`)
      const data = await response.json()
      if (!response.ok) {
        setLoadError(data.error ?? 'Unable to load integration status')
        return
      }
      const rows = (data.connections ?? []) as ConnectionRow[]
      setStatuses(Object.fromEntries(rows.map((row) => [row.provider, row])))
    } catch {
      setLoadError('Unable to load integration status')
    }
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function connect(provider: 'whatsapp' | 'paystack') {
    setBusy(true)
    setSaveError(null)
    try {
      const body =
        provider === 'whatsapp'
          ? { provider, businessId, credentials: { token: whatsapp.token }, externalId: whatsapp.phoneId, phoneNumber: whatsapp.phoneId }
          : { provider, businessId, credentials: { secretKey: paystack } }

      const response = await fetch('/api/integrations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await response.json()

      if (!response.ok) {
        setSaveError(data.error ?? 'Unable to save integration')
        return
      }

      await load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-6 rounded-xl border border-[#e8e8ee] bg-white p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <PlugZap className="size-4 text-[#5956d6]" />
            <h3 className="text-sm font-semibold">Integrations</h3>
          </div>
          <p className="mt-1 max-w-xl text-xs leading-5 text-[#898a96]">
            Connect WhatsApp Business and Paystack to let Qotan handle conversations, payment links, and confirmations.
            Credentials are stored encrypted in Supabase Vault and never returned to the browser.
          </p>
        </div>
        <div className="hidden items-center gap-1.5 rounded-full bg-[#effaf6] px-2.5 py-1 text-[10px] font-semibold text-[#4b9b81] sm:flex">
          <ShieldCheck className="size-3.5" />
          Vault protected
        </div>
      </div>

      {loadError && <div className="mt-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{loadError}</div>}
      {saveError && <div className="mt-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{saveError}</div>}

      <div className="mt-6 grid gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-[#eeeef2] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageCircle className="size-4 text-[#37a987]" />
              <p className="text-xs font-semibold">WhatsApp Business</p>
            </div>
            <ConnectionBadge row={statuses.whatsapp} />
          </div>
          <div className="mt-4 flex flex-col gap-3">
            <input
              value={whatsapp.accountId}
              onChange={(e) => setWhatsapp({ ...whatsapp, accountId: e.target.value })}
              placeholder="Business Account ID"
              className="rounded-md border border-[#e6e6ec] px-3 py-2 text-xs outline-none focus:border-[#5956d6]"
            />
            <input
              value={whatsapp.phoneId}
              onChange={(e) => setWhatsapp({ ...whatsapp, phoneId: e.target.value })}
              placeholder="Phone Number ID"
              className="rounded-md border border-[#e6e6ec] px-3 py-2 text-xs outline-none focus:border-[#5956d6]"
            />
            <input
              type="password"
              value={whatsapp.token}
              onChange={(e) => setWhatsapp({ ...whatsapp, token: e.target.value })}
              placeholder="Permanent access token"
              className="rounded-md border border-[#e6e6ec] px-3 py-2 text-xs outline-none focus:border-[#5956d6]"
            />
            <button
              onClick={() => connect('whatsapp')}
              disabled={busy || !whatsapp.token}
              className="mt-1 flex items-center justify-center gap-2 rounded-lg bg-[#5956d6] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <KeyRound className="size-3.5" />
              {busy ? 'Saving…' : 'Save credentials'}
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-[#eeeef2] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="size-4 text-[#5956d6]" />
              <p className="text-xs font-semibold">Paystack</p>
            </div>
            <ConnectionBadge row={statuses.paystack} />
          </div>
          <div className="mt-4 flex flex-col gap-3">
            <input
              type="password"
              value={paystack}
              onChange={(e) => setPaystack(e.target.value)}
              placeholder="Secret key"
              className="rounded-md border border-[#e6e6ec] px-3 py-2 text-xs outline-none focus:border-[#5956d6]"
            />
            <button
              onClick={() => connect('paystack')}
              disabled={busy || !paystack}
              className="mt-1 flex items-center justify-center gap-2 rounded-lg bg-[#5956d6] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <KeyRound className="size-3.5" />
              {busy ? 'Saving…' : 'Save credentials'}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}

function ConnectionBadge({ row }: { row: ConnectionRow | undefined }) {
  if (row?.status === 'connected') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-[#ecf8f3] px-2 py-1 text-[10px] font-semibold text-[#4e9e83]">
        <CheckCircle2 className="size-3" />
        Connected
      </span>
    )
  }

  if (row?.status === 'error') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-[#fff3f0] px-2 py-1 text-[10px] font-semibold text-[#b4553f]">
        <CircleAlert className="size-3" />
        Error
      </span>
    )
  }

  return <span className="rounded-md bg-[#fff6e8] px-2 py-1 text-[10px] font-semibold text-[#bd813f]">Not connected</span>
}
