'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Cable,
  CheckCircle2,
  CircleAlert,
  FileUp,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShieldX,
} from 'lucide-react'

import type { BusinessRole } from '@/lib/types/database'

type ConnectorType = 'csv' | 'excel' | 'website' | 'shopify' | 'woocommerce'

interface ConnectorDefinition {
  providerType: string
  displayName: string
  description: string | null
  authKind: 'none' | 'api_key' | 'oauth' | 'basic'
  supportedEntities: string[]
  isActive: boolean
}

interface ConnectionRow {
  id: string
  connectorType: ConnectorType
  displayName: string
  status: 'configuring' | 'connected' | 'disconnected' | 'error' | 'disabled'
  enabled: boolean
  authSecretId: string | null
  lastSyncAt: string | null
  lastSyncStatus: string | null
  lastError: string | null
  lastErrorAt: string | null
}

interface JobRow {
  id: string
  connectionId: string
  connectorType: ConnectorType
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
  preview: boolean
  recordsDiscovered: number
  recordsAccepted: number
  recordsUpdated: number
  recordsRejected: number
  recordsReview: number
  error: { code?: string; message: string } | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

interface RecordSummary {
  id: string
  entityType: string
  status: 'accepted' | 'rejected' | 'review' | 'skipped'
  action: 'create' | 'update' | 'skip' | 'reject' | 'review'
  validationErrors: { field: string; message: string }[]
  conflicts: string[]
  canonicalTargetId: string | null
  createdAt: string
}

const TYPE_LABELS: Record<ConnectorType, string> = {
  csv: 'CSV / JSON',
  excel: 'Excel',
  website: 'Website',
  shopify: 'Shopify',
  woocommerce: 'WooCommerce',
}

export function ConnectorsPanel({ businessId, role }: { businessId: string; role?: BusinessRole }) {
  const canManage = role === 'owner' || role === 'admin'

  const [definitions, setDefinitions] = useState<ConnectorDefinition[]>([])
  const [connections, setConnections] = useState<ConnectionRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [expanded, setExpanded] = useState<string | null>(null)
  const [newType, setNewType] = useState<ConnectorType>('csv')
  const [newDisplayName, setNewDisplayName] = useState('')

  const [payload, setPayload] = useState('')
  const [payloadFormat, setPayloadFormat] = useState<'csv' | 'json'>('csv')
  const [syncResult, setSyncResult] = useState<{ job: JobRow; records: RecordSummary[] } | null>(null)
  const [jobs, setJobs] = useState<JobRow[]>([])
  const [jobsError, setJobsError] = useState<string | null>(null)

  const [credentialFields, setCredentialFields] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [defsResponse, connsResponse] = await Promise.all([
        fetch(`/api/business/connectors/definitions?businessId=${encodeURIComponent(businessId)}`),
        fetch(`/api/business/connectors?businessId=${encodeURIComponent(businessId)}`),
      ])
      const defs = await defsResponse.json()
      const conns = await connsResponse.json()
      if (!defsResponse.ok) {
        setLoadError(defs.error ?? 'Unable to load connectors')
        return
      }
      if (!connsResponse.ok) {
        setLoadError(conns.error ?? 'Unable to load connectors')
        return
      }
      setDefinitions((defs.data ?? []) as ConnectorDefinition[])
      setConnections((conns.data ?? []) as ConnectionRow[])
    } catch {
      setLoadError('Unable to load connectors')
    }
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function runAction(label: string, fn: () => Promise<boolean>) {
    setBusyAction(label)
    setActionError(null)
    try {
      const ok = await fn()
      if (ok) {
        await load()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function createConnection() {
    await runAction('create', async () => {
      const response = await fetch(`/api/business/connectors?businessId=${encodeURIComponent(businessId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ connectorType: newType, displayName: newDisplayName.trim() || null }),
      })
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to add connector')
        return false
      }
      setNewDisplayName('')
      return true
    })
  }

  async function toggleConnection(connection: ConnectionRow) {
    await runAction(`toggle:${connection.id}`, async () => {
      const response = await fetch(
        `/api/business/connectors/${connection.id}?businessId=${encodeURIComponent(businessId)}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ enabled: !connection.enabled }),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to update connector')
        return false
      }
      return true
    })
  }

  async function setStatus(connectionId: string, status: 'connected' | 'disconnected') {
    await runAction(`${status}:${connectionId}`, async () => {
      const response = await fetch(
        `/api/business/connectors/${connectionId}/${status}?businessId=${encodeURIComponent(businessId)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to update connector status')
        return false
      }
      return true
    })
  }

  async function storeCredentials(connectionId: string, authKind: string) {
    await runAction(`secrets:${connectionId}`, async () => {
      const body: Record<string, string | null> = {}
      for (const field of credentialFieldsFor(authKind)) {
        body[field] = (credentialFields[`${connectionId}:${field}`] ?? '').trim() || null
      }
      const response = await fetch(
        `/api/business/connectors/${connectionId}/secrets?businessId=${encodeURIComponent(businessId)}`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to store credentials')
        return false
      }
      setCredentialFields((prev) => {
        const next = { ...prev }
        for (const field of credentialFieldsFor(authKind)) {
          delete next[`${connectionId}:${field}`]
        }
        return next
      })
      return true
    })
  }

  async function runSync(connection: ConnectionRow, preview: boolean) {
    await runAction(`sync:${connection.id}`, async () => {
      const response = await fetch(
        `/api/business/connectors/${connection.id}/sync?businessId=${encodeURIComponent(businessId)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            source: { text: payload, format: payloadFormat },
            direction: 'source_to_qotan',
            preview,
          }),
        },
      )
      const data = await response.json()
      if (!response.ok) {
        setActionError(data.error ?? 'Unable to run connector sync')
        return false
      }
      setSyncResult(data.data as { job: JobRow; records: RecordSummary[] })
      return true
    })
  }

  async function loadJobs(connectionId: string) {
    setJobsError(null)
    try {
      const response = await fetch(
        `/api/business/connectors/${connectionId}/sync?businessId=${encodeURIComponent(businessId)}`,
      )
      const data = await response.json()
      if (!response.ok) {
        setJobsError(data.error ?? 'Unable to load sync history')
        return
      }
      setJobs((data.data ?? []) as JobRow[])
    } catch {
      setJobsError('Unable to load sync history')
    }
  }

  function expand(connectionId: string) {
    setExpanded(expanded === connectionId ? null : connectionId)
    setSyncResult(null)
    setActionError(null)
    if (expanded !== connectionId) {
      loadJobs(connectionId)
    }
  }

  const isBusy = (label: string) => busyAction === label
  const activeDefinitions = definitions.filter((definition) => definition.isActive)
  const plannedDefinitions = definitions.filter((definition) => !definition.isActive)

  return (
    <section className="mt-6 rounded-xl border border-border bg-card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Cable className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">Connectors</h3>
          </div>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
            Import products, customers, inventory and orders from external sources. Each sync is validated, previewed
            and recorded — nothing is ever written without your confirmation. Credentials are stored encrypted in
            Supabase Vault.
          </p>
        </div>
        <div className="hidden items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-[10px] font-semibold text-success sm:flex">
          <ShieldCheck className="size-3.5" />
          Vault protected
        </div>
      </div>

      {loadError && <div className="mt-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{loadError}</div>}
      {actionError && <div className="mt-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{actionError}</div>}

      {connections.length === 0 ? (
        <p className="mt-6 text-xs text-muted-foreground">No connectors configured yet.</p>
      ) : (
        <div className="mt-6 flex flex-col gap-3">
          {connections.map((connection) => {
            const definition = definitions.find((d) => d.providerType === connection.connectorType)
            return (
              <div key={connection.id} className="rounded-lg border border-border">
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <p className="text-xs font-semibold">{TYPE_LABELS[connection.connectorType] ?? connection.connectorType}</p>
                    {connection.displayName && connection.displayName !== connection.connectorType && (
                      <p className="truncate text-xs text-muted-foreground">{connection.displayName}</p>
                    )}
                    {connection.lastError && connection.status === 'error' && (
                      <p className="hidden max-w-[180px] truncate text-[10px] text-destructive sm:block" title={connection.lastError}>
                        {connection.lastError}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <StatusBadge status={connection.status} />
                    {canManage && (
                      <button
                        onClick={() => expand(connection.id)}
                        className="inline-flex min-h-9 items-center rounded-md border border-border px-3 text-[11px] font-semibold text-primary hover:border-ring"
                      >
                        {expanded === connection.id ? 'Close' : 'Manage'}
                      </button>
                    )}
                    {canManage && (
                      <button
                        onClick={() => toggleConnection(connection)}
                        disabled={isBusy(`toggle:${connection.id}`)}
                        className={`relative h-5 w-9 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                          connection.enabled ? 'bg-success' : 'bg-muted-foreground/30'
                        }`}
                        aria-pressed={connection.enabled}
                        aria-label={`${connection.enabled ? 'Disable' : 'Enable'} ${connection.connectorType} connector`}
                      >
                        <span
                          className={`absolute top-0.5 size-4 rounded-full bg-card shadow transition-transform ${
                            connection.enabled ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    )}
                  </div>
                </div>

                {expanded === connection.id && canManage && (
                  <div className="flex flex-col gap-4 border-t border-border px-4 py-4">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[10px] text-muted-foreground">
                      <span>
                        Credentials:{' '}
                        <span className="font-semibold text-success">{connection.authSecretId ? 'stored' : 'not set'}</span>
                      </span>
                      {connection.lastSyncAt && <span>Last sync {formatWhen(connection.lastSyncAt)}</span>}
                      {connection.lastSyncStatus && <span>Last status <span className="capitalize">{connection.lastSyncStatus}</span></span>}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {connection.status !== 'connected' && (
                        <button
                          onClick={() => setStatus(connection.id, 'connected')}
                          disabled={isBusy(`connected:${connection.id}`)}
                          className="flex items-center gap-1.5 rounded-md bg-success px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <ShieldCheck className="size-3.5" />
                          {isBusy(`connected:${connection.id}`) ? 'Connecting…' : 'Connect'}
                        </button>
                      )}
                      {connection.status === 'connected' && (
                        <button
                          onClick={() => setStatus(connection.id, 'disconnected')}
                          disabled={isBusy(`disconnected:${connection.id}`)}
                          className="flex items-center gap-1.5 rounded-md border border-destructive/35 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <ShieldX className="size-3.5" />
                          {isBusy(`disconnected:${connection.id}`) ? 'Disconnecting…' : 'Disconnect'}
                        </button>
                      )}
                    </div>

                    {definition && definition.authKind !== 'none' && (
                      <div className="flex flex-col gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-semibold">
                          <KeyRound className="size-3.5 text-primary" />
                          Credentials
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {credentialFieldsFor(definition.authKind).map((field) => (
                            <input
                              key={field}
                              type="password"
                              value={credentialFields[`${connection.id}:${field}`] ?? ''}
                              onChange={(e) =>
                                setCredentialFields((prev) => ({
                                  ...prev,
                                  [`${connection.id}:${field}`]: e.target.value,
                                }))
                              }
                              placeholder={credentialLabels[field] ?? field}
                              autoComplete="new-password"
                              className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
                            />
                          ))}
                        </div>
                        <button
                          onClick={() => storeCredentials(connection.id, definition.authKind)}
                          disabled={isBusy(`secrets:${connection.id}`)}
                          className="w-fit rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isBusy(`secrets:${connection.id}`) ? 'Storing…' : 'Store credentials'}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-col gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold">
                        <FileUp className="size-3.5 text-primary" />
                        Import
                      </p>
                      {connection.connectorType === 'csv' && (
                        <>
                          <textarea
                            value={payload}
                            onChange={(e) => setPayload(e.target.value)}
                            rows={5}
                            placeholder="Paste a CSV (or JSON) payload. Preview first — nothing is imported until you confirm."
                            className="w-full resize-none rounded-md border border-border px-3 py-2 font-mono text-[11px] leading-5 outline-none focus:border-ring"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={payloadFormat}
                              onChange={(e) => setPayloadFormat(e.target.value as 'csv' | 'json')}
                              className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
                            >
                              <option value="csv">CSV</option>
                              <option value="json">JSON</option>
                            </select>
                            <button
                              onClick={() => runSync(connection, true)}
                              disabled={isBusy(`sync:${connection.id}`)}
                              className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-primary hover:border-ring disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isBusy(`sync:${connection.id}`) ? 'Running…' : 'Preview'}
                            </button>
                            <button
                              onClick={() => runSync(connection, false)}
                              disabled={isBusy(`sync:${connection.id}`) || connection.status !== 'connected'}
                              className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isBusy(`sync:${connection.id}`) ? 'Importing…' : 'Import'}
                            </button>
                          </div>
                          <p className="text-[10px] text-muted-foreground/70">
                            Preview never writes data. Import only runs when the connection is connected, and every
                            outcome is recorded in the sync log below.
                          </p>
                        </>
                      )}
                      {connection.connectorType !== 'csv' && (
                        <p className="text-xs text-muted-foreground">
                          This connector is planned and not yet implemented. Only the CSV / JSON reference connector is
                          operational in this release.
                        </p>
                      )}
                    </div>

                    {syncResult && <SyncResultPanel result={syncResult} />}

                    <div className="flex flex-col gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold">
                        <RefreshCw className="size-3.5 text-primary" />
                        Sync history
                      </p>
                      {jobsError ? (
                        <p className="text-xs text-destructive">{jobsError}</p>
                      ) : jobs.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No syncs yet.</p>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {jobs.map((job) => (
                            <JobCard key={job.id} job={job} />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {canManage && activeDefinitions.length > 0 && (
        <div className="mt-6 flex flex-col gap-3 rounded-lg border border-border p-4 sm:flex-row sm:items-center">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row">
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as ConnectorType)}
              className="rounded-md border border-border px-3 py-2 text-xs outline-none focus:border-ring"
            >
              {activeDefinitions.map((definition) => (
                <option key={definition.providerType} value={definition.providerType}>
                  {definition.displayName}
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
            onClick={createConnection}
            disabled={isBusy('create')}
            className="flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            {isBusy('create') ? 'Adding…' : 'Add connector'}
          </button>
        </div>
      )}

      {plannedDefinitions.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-[.12em] text-muted-foreground/80">Planned</span>
          {plannedDefinitions.map((definition) => (
            <span key={definition.providerType} className="rounded-md bg-muted/60 px-2 py-1 text-[10px] font-medium text-muted-foreground">
              {definition.displayName}
            </span>
          ))}
        </div>
      )}
    </section>
  )
}

const credentialLabels: Record<string, string> = {
  apiKey: 'API key',
  accessToken: 'Access token',
  refreshToken: 'Refresh token',
  webhookSecret: 'Webhook secret',
  username: 'Username',
  password: 'Password',
}

function credentialFieldsFor(authKind: string): string[] {
  switch (authKind) {
    case 'api_key':
      return ['apiKey']
    case 'basic':
      return ['username', 'password']
    case 'oauth':
      return ['accessToken', 'refreshToken']
    default:
      return []
  }
}

function SyncResultPanel({ result }: { result: { job: JobRow; records: RecordSummary[] } }) {
  const { job, records } = result
  const skipped = job.recordsDiscovered - job.recordsAccepted - job.recordsUpdated - job.recordsRejected - job.recordsReview
  return (
    <div className="rounded-md border border-border bg-muted/50 p-3.5">
      <p className="text-xs font-semibold">
        {job.preview ? 'Preview result' : 'Import result'} —{' '}
        <span className="capitalize text-primary">{job.status}</span>
      </p>
      <p className="mt-1 text-[10px] text-muted-foreground">
        {job.recordsDiscovered} discovered · {job.recordsAccepted + job.recordsUpdated} imported · {job.recordsRejected}{' '}
        rejected · {job.recordsReview} review · {Math.max(skipped, 0)} skipped
      </p>
      {job.error && <p className="mt-1 text-[10px] text-destructive">{job.error.message}</p>}
      {records.length > 0 && (
        <div className="mt-3 max-h-56 overflow-auto rounded-md border border-border">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-muted/60 text-[10px] text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Entity</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-card">
              {records.map((record, index) => (
                <tr key={`${record.id}-${index}`}>
                  <td className="px-3 py-2 capitalize">{record.entityType}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${recordStatusClasses[record.status]}`}>
                      {record.status}
                    </span>
                  </td>
                  <td className="max-w-[240px] truncate px-3 py-2 text-muted-foreground">
                    {record.validationErrors.map((issue) => issue.message).join('; ') ||
                      record.conflicts.join('; ') ||
                      (record.action === 'create' ? 'Created' : record.action === 'update' ? 'Updated' : '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const recordStatusClasses: Record<string, string> = {
  accepted: 'bg-success/12 text-success',
  rejected: 'bg-destructive/10 text-destructive',
  review: 'bg-warning/12 text-warning',
  skipped: 'bg-muted/60 text-muted-foreground',
}

function JobCard({ job }: { job: JobRow }) {
  const skipped = job.recordsDiscovered - job.recordsAccepted - job.recordsUpdated - job.recordsRejected - job.recordsReview
  return (
    <div className="rounded-md border border-border px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-semibold">
          {job.preview ? 'Preview' : 'Import'}
          {job.error && <span className="ml-2 text-[10px] font-medium text-destructive">{job.error.message}</span>}
        </p>
        <p className="text-[10px] text-muted-foreground/80">{formatWhen(job.createdAt)}</p>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        {job.recordsDiscovered} discovered · {job.recordsAccepted + job.recordsUpdated} imported · {job.recordsRejected}{' '}
        rejected · {job.recordsReview} review · {Math.max(skipped, 0)} skipped
      </p>
    </div>
  )
}

function formatWhen(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

function StatusBadge({ status }: { status: ConnectionRow['status'] }) {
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

  if (status === 'configuring') {
    return (
      <span className="flex items-center gap-1.5 rounded-md bg-warning/12 px-2 py-1 text-[10px] font-semibold text-warning">
        <RefreshCw className="size-3 animate-spin" />
        Configuring
      </span>
    )
  }

  if (status === 'disabled') {
    return <span className="rounded-md bg-muted/60 px-2 py-1 text-[10px] font-semibold text-muted-foreground">Disabled</span>
  }

  return <span className="rounded-md bg-warning/12 px-2 py-1 text-[10px] font-semibold text-warning">Not connected</span>
}
