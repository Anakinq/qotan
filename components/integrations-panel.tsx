'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  CircleAlert,
  KeyRound,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  Webhook,
} from 'lucide-react'

import type { BusinessRole, ChannelType } from '@/lib/types/database'

interface ChannelRow {
  id: string
  channel: ChannelType
  displayName: string
  externalAccountId: string | null
  status: 'connected' | 'disconnected' | 'error' | 'configuring' | 'disconnecting'
  enabled: boolean
  inboundEnabled: boolean
  outboundEnabled: boolean
  healthStatus: 'healthy' | 'degraded' | 'error' | 'unknown'
  lastHealthCheckAt: string | null
  webhookSecretId: string | null
  metaAppSecretId: string | null
  outboundSecretId: string | null
  lastError: string | null
  lastErrorAt: string | null
  lastWebhookAt: string | null
  lastOutboundAt: string | null
  connectedAt: string | null
}

interface WebhookRegisterResult {
  registered: boolean
  channel: ChannelType
  webhookUrl: string
  secretConfigured: boolean
  metaAppSecretConfigured?: boolean
  details?: string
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
  whapi: 'WhatsApp (Whapi)',
}

export function IntegrationsPanel({ businessId, role }: { businessId: string; role?: BusinessRole }) {
  const canManage = role === 'owner' || role === 'admin'
  const [channels, setChannels] = useState<ChannelRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [newChannel, setNewChannel] = useState<ChannelType>('whatsapp')
  const [newDisplayName, setNewDisplayName] = useState('')
  const [inboundSecret, setInboundSecret] = useState('')
  const [metaAppSecret, setMetaAppSecret] = useState('')
  const [outboundSecret, setOutboundSecret] = useState('')
  const [externalAccountId, setExternalAccountId] = useState('')
  const [webhookResult, setWebhookResult] = useState<WebhookRegisterResult | null>(null)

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

  async function runAction(label: string, fn: () => Promise<boolean>) {
    setBusyAction(label)
    setActionError(null)
    setWebhookResult(null)
    try {
      const ok = await fn()
      if (ok) {
        await load()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function createChannel() {
    await runAction('create', async () => {
      const response = await fetch(`/api/business/channels?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel: newChannel, displayName: newDisplayName.trim() || null }),
      })
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to add channel')
        return false
      }
      setNewDisplayName('')
      return true
    })
  }

  async function storeSecrets(channelId: string) {
    await runAction(`secrets:${channelId}`, async () => {
      const response = await fetch(
        `/api/business/channels/${channelId}/secrets?businessId=${encodeURIComponent(businessId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            inboundSecret: inboundSecret.trim() || null,
            metaAppSecret: metaAppSecret.trim() || null,
            outboundSecret: outboundSecret.trim() || null,
          }),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to store secrets')
        return false
      }
      setInboundSecret('')
      setMetaAppSecret('')
      setOutboundSecret('')
      return true
    })
  }

  async function verifyChannel(channelId: string) {
    await runAction(`verify:${channelId}`, async () => {
      const response = await fetch(
        `/api/business/channels/${channelId}/verify?businessId=${encodeURIComponent(businessId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ externalAccountId: externalAccountId.trim() || null }),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to verify channel')
        return false
      }
      setExternalAccountId('')
      return true
    })
  }

  async function registerWebhook(channelId: string) {
    await runAction(`webhook:${channelId}`, async () => {
      const response = await fetch(
        `/api/business/channels/${channelId}/webhook?businessId=${encodeURIComponent(businessId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to register webhook')
        return false
      }
      setWebhookResult(data.data as WebhookRegisterResult)
      return true
    })
  }

  async function toggleChannel(channel: ChannelRow) {
    await runAction(`toggle:${channel.id}`, async () => {
      const response = await fetch(`/api/business/channels/${channel.id}?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: !channel.enabled }),
      })
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to update channel')
        return false
      }
      return true
    })
  }

  async function toggleDirection(channel: ChannelRow, direction: 'inbound' | 'outbound') {
    const next = direction === 'inbound' ? !channel.inboundEnabled : !channel.outboundEnabled
    await runAction(`direction:${direction}:${channel.id}`, async () => {
      const response = await fetch(`/api/business/channels/${channel.id}?businessId=${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          direction === 'inbound' ? { inboundEnabled: next } : { outboundEnabled: next },
        ),
      })
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to update channel settings')
        return false
      }
      return true
    })
  }

  async function runHealthCheck(channelId: string) {
    await runAction(`health:${channelId}`, async () => {
      const response = await fetch(
        `/api/business/channels/${channelId}/health-check?businessId=${encodeURIComponent(businessId)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to run health check')
        return false
      }
      return true
    })
  }

  async function disconnectChannel(channelId: string) {
    await runAction(`disconnect:${channelId}`, async () => {
      const response = await fetch(
        `/api/business/channels/${channelId}/disconnect?businessId=${encodeURIComponent(businessId)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to disconnect channel')
        return false
      }
      return true
    })
  }

  const isBusy = (label: string) => busyAction === label

  return (
    <section className="mt-6 rounded-xl border border-border bg-card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <PlugZap className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">Channels</h3>
          </div>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
            Connect the channels Qotan can talk to customers through. Secrets are stored encrypted in Supabase Vault and
            never returned to the browser. Connect → verify → run a health check → register the webhook to go live.
          </p>
        </div>
        <div className="hidden items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-[10px] font-semibold text-success sm:flex">
          <ShieldCheck className="size-3.5" />
          Vault protected
        </div>
      </div>

      {loadError && <div className="mt-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{loadError}</div>}
      {actionError && <div className="mt-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{actionError}</div>}

      {channels.length === 0 ? (
        <p className="mt-6 text-xs text-muted-foreground">No channels connected yet.</p>
      ) : (
        <div className="mt-6 flex flex-col gap-3">
          {channels.map((channel) => (
            <div key={channel.id} className="rounded-lg border border-border">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <p className="text-xs font-semibold">{CHANNEL_LABELS[channel.channel] ?? channel.channel}</p>
                  {channel.displayName && channel.displayName !== channel.channel && (
                    <p className="truncate text-xs text-muted-foreground">{channel.displayName}</p>
                  )}
                  {channel.externalAccountId && (
                    <p className="hidden truncate text-[10px] text-muted-foreground/70 sm:block">{channel.externalAccountId}</p>
                  )}
                  {channel.lastError && channel.status === 'error' && (
                    <p className="hidden max-w-[180px] truncate text-[10px] text-destructive sm:block" title={channel.lastError}>
                      {channel.lastError}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusBadge status={channel.status} />
                  <HealthBadge status={channel.healthStatus} />
                  {canManage && (
                    <button
                      onClick={() => {
                        setExpanded(expanded === channel.id ? null : channel.id)
                        setWebhookResult(null)
                        setActionError(null)
                      }}
                      className="inline-flex min-h-9 items-center rounded-md border border-border px-3 text-[11px] font-semibold text-primary hover:border-ring"
                    >
                      {expanded === channel.id ? 'Close' : 'Manage'}
                    </button>
                  )}
                  {canManage && (
                    <button
                      onClick={() => toggleChannel(channel)}
                      disabled={isBusy(`toggle:${channel.id}`)}
                      className={`relative h-5 w-9 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        channel.enabled ? 'bg-success' : 'bg-muted-foreground/30'
                      }`}
                      aria-pressed={channel.enabled}
                      aria-label={`${channel.enabled ? 'Disable' : 'Enable'} ${channel.channel} channel`}
                    >
                      <span
                        className={`absolute top-0.5 size-4 rounded-full bg-card shadow transition-transform ${
                          channel.enabled ? 'translate-x-4' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  )}
                </div>
              </div>

              {expanded === channel.id && canManage && (
                <div className="flex flex-col gap-4 border-t border-border px-4 py-4">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[10px] text-muted-foreground">
                    <span>
                      {channel.channel === 'whatsapp' ? 'Meta verify token:' : 'Inbound secret:'}{' '}
                      <span className="font-semibold text-success">{channel.webhookSecretId ? 'stored' : 'not set'}</span>
                    </span>
                    {channel.channel === 'whatsapp' && (
                      <span>
                        Meta App Secret:{' '}
                        <span className="font-semibold text-success">
                          {channel.metaAppSecretId ? 'stored' : 'not set'}
                        </span>
                      </span>
                    )}
                    <span>
                      Outbound credential:{' '}
                      <span className="font-semibold text-success">
                        {channel.outboundSecretId ? 'stored' : 'not set'}
                      </span>
                    </span>
                    {channel.connectedAt && <span>Connected {formatWhen(channel.connectedAt)}</span>}
                    {channel.lastWebhookAt && <span>Last webhook {formatWhen(channel.lastWebhookAt)}</span>}
                    {channel.lastOutboundAt && <span>Last outbound {formatWhen(channel.lastOutboundAt)}</span>}
                    {channel.lastHealthCheckAt && <span>Last health check {formatWhen(channel.lastHealthCheckAt)}</span>}
                  </div>

                  <div className="flex flex-col gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <Activity className="size-3.5 text-primary" />
                      Delivery
                    </p>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[10px] text-muted-foreground">
                      <label className="flex items-center gap-2">
                        Inbound
                        <button
                          onClick={() => toggleDirection(channel, 'inbound')}
                          disabled={isBusy(`direction:inbound:${channel.id}`)}
                          className={`relative h-5 w-9 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                            channel.inboundEnabled ? 'bg-success' : 'bg-muted-foreground/30'
                          }`}
                          aria-pressed={channel.inboundEnabled}
                          aria-label={`${channel.inboundEnabled ? 'Disable' : 'Enable'} inbound delivery for ${channel.channel}`}
                        >
                          <span
                            className={`absolute top-0.5 size-4 rounded-full bg-card shadow transition-transform ${
                              channel.inboundEnabled ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </label>
                      <label className="flex items-center gap-2">
                        Outbound
                        <button
                          onClick={() => toggleDirection(channel, 'outbound')}
                          disabled={isBusy(`direction:outbound:${channel.id}`)}
                          className={`relative h-5 w-9 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                            channel.outboundEnabled ? 'bg-success' : 'bg-muted-foreground/30'
                          }`}
                          aria-pressed={channel.outboundEnabled}
                          aria-label={`${channel.outboundEnabled ? 'Disable' : 'Enable'} outbound delivery for ${channel.channel}`}
                        >
                          <span
                            className={`absolute top-0.5 size-4 rounded-full bg-card shadow transition-transform ${
                              channel.outboundEnabled ? 'translate-x-4' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </label>
                      <button
                        onClick={() => runHealthCheck(channel.id)}
                        disabled={isBusy(`health:${channel.id}`)}
                        className="flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-xs font-semibold text-primary hover:border-ring disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Activity className="size-3.5" />
                        {isBusy(`health:${channel.id}`) ? 'Checking…' : 'Run health check'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <KeyRound className="size-3.5 text-primary" />
                      Credentials
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="password"
                        value={inboundSecret}
                        onChange={(e) => setInboundSecret(e.target.value)}
                        placeholder={
                          channel.channel === 'whatsapp'
                            ? 'Meta webhook verify token (GET challenge)'
                            : 'Webhook secret (verifies inbound delivery)'
                        }
                        autoComplete="new-password"
                        className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
                      />
                      {channel.channel === 'whatsapp' && (
                        <input
                          type="password"
                          value={metaAppSecret}
                          onChange={(e) => setMetaAppSecret(e.target.value)}
                          placeholder="Meta App Secret (POST signature)"
                          autoComplete="new-password"
                          className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
                        />
                      )}
                      <input
                        type="password"
                        value={outboundSecret}
                        onChange={(e) => setOutboundSecret(e.target.value)}
                        placeholder={channel.channel === 'telegram' ? 'Bot token (outbound credential)' : 'Access token (outbound credential)'}
                        autoComplete="new-password"
                        className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => storeSecrets(channel.id)}
                        disabled={isBusy(`secrets:${channel.id}`)}
                        className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isBusy(`secrets:${channel.id}`) ? 'Storing…' : 'Store secrets'}
                      </button>
                      <button
                        onClick={() => verifyChannel(channel.id)}
                        disabled={isBusy(`verify:${channel.id}`)}
                        className="flex items-center gap-1.5 rounded-md bg-success px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RefreshCw className="size-3.5" />
                        {isBusy(`verify:${channel.id}`) ? 'Verifying…' : 'Verify connection'}
                      </button>
                    </div>
                    <input
                      value={externalAccountId}
                      onChange={(e) => setExternalAccountId(e.target.value)}
                      placeholder={channel.channel === 'telegram' ? 'Telegram bot id (optional — checked against the token)' : 'Account id (required to verify — checked against the token)'}
                      className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <Webhook className="size-3.5 text-primary" />
                      Webhook
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => registerWebhook(channel.id)}
                        disabled={isBusy(`webhook:${channel.id}`)}
                        className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-primary hover:border-ring disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isBusy(`webhook:${channel.id}`) ? 'Registering…' : 'Register webhook'}
                      </button>
                      <button
                        onClick={() => disconnectChannel(channel.id)}
                        disabled={isBusy(`disconnect:${channel.id}`)}
                        className="flex items-center gap-1.5 rounded-md border border-destructive/35 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <ShieldX className="size-3.5" />
                        {isBusy(`disconnect:${channel.id}`) ? 'Disconnecting…' : 'Disconnect'}
                      </button>
                    </div>
                    {webhookResult && (
                      <div className="rounded-md border border-border bg-muted/50 px-3 py-2.5 text-[11px] leading-5 text-foreground/75">
                        <p>
                          {webhookResult.registered ? 'Webhook registered with the provider.' : 'No provider API — configure in the dashboard.'}
                        </p>
                        <p className="mt-1 break-all text-muted-foreground">{webhookResult.webhookUrl}</p>
                        {webhookResult.details && <p className="mt-1 text-muted-foreground">{webhookResult.details}</p>}
                        <p className="mt-1 text-success">
                          {channel.channel === 'whatsapp' ? 'Verify token' : 'Webhook secret'}{' '}
                          {webhookResult.secretConfigured ? 'configured (Vault secret).' : 'missing — store an inbound secret first.'}
                        </p>
                        {channel.channel === 'whatsapp' && (
                          <p className="mt-1 text-success">
                            Meta App Secret {webhookResult.metaAppSecretConfigured ? 'configured (Vault secret).' : 'missing — POST signatures will be rejected until stored.'}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {canManage && (
        <div className="mt-6 flex flex-col gap-3 rounded-lg border border-border p-4 sm:flex-row sm:items-center">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row">
            <select
              value={newChannel}
              onChange={(e) => setNewChannel(e.target.value as ChannelType)}
              className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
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
              className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
            />
          </div>
          <button
            onClick={createChannel}
            disabled={isBusy('create')}
            className="flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            {isBusy('create') ? 'Adding…' : 'Add channel'}
          </button>
        </div>
      )}
    </section>
  )
}

function formatWhen(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

function StatusBadge({ status }: { status: ChannelRow['status'] }) {
  if (status === 'connected') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-success/12 px-2 py-1 text-[10px] font-semibold text-success">
        <CheckCircle2 className="size-3" />
        Connected
      </span>
    )
  }

  if (status === 'error') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-destructive/10 px-2 py-1 text-[10px] font-semibold text-destructive">
        <CircleAlert className="size-3" />
        Error
      </span>
    )
  }

  if (status === 'configuring' || status === 'disconnecting') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-warning/12 px-2 py-1 text-[10px] font-semibold text-warning">
        <RefreshCw className={`size-3 ${status === 'configuring' ? 'animate-spin' : ''}`} />
        {status === 'configuring' ? 'Configuring' : 'Disconnecting'}
      </span>
    )
  }

  return <span className="rounded-md bg-warning/12 px-2 py-1 text-[10px] font-semibold text-warning">Not connected</span>
}

function HealthBadge({ status }: { status: ChannelRow['healthStatus'] }) {
  if (status === 'healthy') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-success/10 px-2 py-1 text-[10px] font-semibold text-success">
        <CheckCircle2 className="size-3" />
        Healthy
      </span>
    )
  }

  if (status === 'degraded') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-warning/12 px-2 py-1 text-[10px] font-semibold text-warning">
        <Activity className="size-3" />
        Degraded
      </span>
    )
  }

  if (status === 'error') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-destructive/10 px-2 py-1 text-[10px] font-semibold text-destructive">
        <CircleAlert className="size-3" />
        Unhealthy
      </span>
    )
  }

  return (
    <span className="flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-[10px] font-semibold text-muted-foreground">
      <Activity className="size-3" />
      Not verified
    </span>
  )
}
