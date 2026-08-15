'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, CircleAlert, PlugZap, Plus, ShieldCheck } from 'lucide-react'

import type { BusinessRole, ChannelType } from '@/lib/types/database'

interface ChannelRow {
  id: string
  channel: ChannelType
  display_name: string
  external_account_id: string | null
  status: 'connected' | 'disconnected' | 'error'
  enabled: boolean
}

const CHANNEL_LABELS: Record<ChannelType, string> = {
  web: 'Web',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X (Twitter)',
  tiktok: 'TikTok',
  email: 'Email',
}

export function IntegrationsPanel({ businessId, role }: { businessId: string; role?: BusinessRole }) {
  const canManage = role === 'owner' || role === 'admin'
  const [channels, setChannels] = useState<ChannelRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newChannel, setNewChannel] = useState<ChannelType>('whatsapp')
  const [newDisplayName, setNewDisplayName] = useState('')

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const response = await fetch(`/api/business/channels?businessId=${encodeURIComponent(businessId)}`)
      const data = await response.json()
      if (!response.ok) {
        setLoadError(data.error ?? 'Unable to load channels')
        return
      }
      setChannels((data.data ?? []) as ChannelRow[])
    } catch {
      setLoadError('Unable to load channels')
    }
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function createChannel() {
    setBusy(true)
    setActionError(null)
    try {
      const response = await fetch(`/api/business/channels?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel: newChannel, displayName: newDisplayName.trim() || null }),
      })
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to add channel')
        return
      }
      setNewDisplayName('')
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function toggleChannel(channel: ChannelRow) {
    setBusy(true)
    setActionError(null)
    try {
      const response = await fetch(`/api/business/channels/${channel.id}?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: !channel.enabled }),
      })
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to update channel')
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
            <h3 className="text-sm font-semibold">Channels</h3>
          </div>
          <p className="mt-1 max-w-xl text-xs leading-5 text-[#898a96]">
            Connect the channels Qotan can talk to customers through. Each channel is generic — provider adapters, webhooks
            and delivery arrive in a later phase. Secrets are stored encrypted in Supabase Vault and never returned to the
            browser.
          </p>
        </div>
        <div className="hidden items-center gap-1.5 rounded-full bg-[#effaf6] px-2.5 py-1 text-[10px] font-semibold text-[#4b9b81] sm:flex">
          <ShieldCheck className="size-3.5" />
          Vault protected
        </div>
      </div>

      {loadError && <div className="mt-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{loadError}</div>}
      {actionError && <div className="mt-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{actionError}</div>}

      {channels.length === 0 ? (
        <p className="mt-6 text-xs text-[#898a96]">No channels connected yet.</p>
      ) : (
        <div className="mt-6 flex flex-col gap-3">
          {channels.map((channel) => (
            <div key={channel.id} className="flex items-center justify-between gap-4 rounded-lg border border-[#eeeef2] px-4 py-3">
              <div className="flex items-center gap-3">
                <p className="text-xs font-semibold">{CHANNEL_LABELS[channel.channel] ?? channel.channel}</p>
                {channel.display_name && channel.display_name !== channel.channel && (
                  <p className="text-xs text-[#898a96]">{channel.display_name}</p>
                )}
                {channel.external_account_id && <p className="hidden text-[10px] text-[#b3b4bd] sm:block">{channel.external_account_id}</p>}
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={channel.status} />
                {canManage && (
                  <button
                    onClick={() => toggleChannel(channel)}
                    disabled={busy}
                    className={`relative h-5 w-9 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      channel.enabled ? 'bg-[#37a987]' : 'bg-[#d5d5dd]'
                    }`}
                    aria-pressed={channel.enabled}
                    aria-label={`${channel.enabled ? 'Disable' : 'Enable'} ${channel.channel} channel`}
                  >
                    <span
                      className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform ${
                        channel.enabled ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {canManage && (
        <div className="mt-6 flex flex-col gap-3 rounded-lg border border-[#eeeef2] p-4 sm:flex-row sm:items-center">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row">
            <select
              value={newChannel}
              onChange={(e) => setNewChannel(e.target.value as ChannelType)}
              className="rounded-md border border-[#e6e6ec] px-3 py-2 text-xs outline-none focus:border-[#5956d6]"
            >
              {Object.entries(CHANNEL_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <input
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="Display name (optional)"
              className="rounded-md border border-[#e6e6ec] px-3 py-2 text-xs outline-none focus:border-[#5956d6]"
            />
          </div>
          <button
            onClick={createChannel}
            disabled={busy}
            className="flex items-center justify-center gap-2 rounded-lg bg-[#5956d6] px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            {busy ? 'Adding…' : 'Add channel'}
          </button>
        </div>
      )}
    </section>
  )
}

function StatusBadge({ status }: { status: ChannelRow['status'] }) {
  if (status === 'connected') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-[#ecf8f3] px-2 py-1 text-[10px] font-semibold text-[#4e9e83]">
        <CheckCircle2 className="size-3" />
        Connected
      </span>
    )
  }

  if (status === 'error') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-[#fff3f0] px-2 py-1 text-[10px] font-semibold text-[#b4553f]">
        <CircleAlert className="size-3" />
        Error
      </span>
    )
  }

  return <span className="rounded-md bg-[#fff6e8] px-2 py-1 text-[10px] font-semibold text-[#bd813f]">Not connected</span>
}
