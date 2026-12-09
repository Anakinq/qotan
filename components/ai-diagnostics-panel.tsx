'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle, Cpu, Database, ShieldAlert, Zap } from 'lucide-react'

import type { AiConfigIssue } from '@/lib/ai/safety'

interface DiagnosticRecord {
  requestId: string
  timestamp: string
  businessId: string
  conversationId: string
  route: string
  provider: string | null
  model: string | null
  totalMs: number
  stages: Record<string, number>
  status: string
  errorCode?: string
  queryType?: string
}

interface Config {
  provider: string
  fallbackProviders: string[]
  model: string
  timeoutMs: number
  maxTokens: number
  temperature: number
  retryCount: number
  historyLimit: number
  hasOpenAiKey: boolean
  hasOpenRouterKey: boolean
  hasGeminiKey: boolean
}

export function AiDiagnosticsPanel({ businessId }: { businessId: string }) {
  const [recent, setRecent] = useState<DiagnosticRecord[]>([])
  const [stats, setStats] = useState<Record<string, number> | null>(null)
  const [config, setConfig] = useState<Config | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<DiagnosticRecord | null>(null)
  const [health, setHealth] = useState<Record<string, unknown> | null>(null)
  const [healthLoading, setHealthLoading] = useState(false)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [safety, setSafety] = useState<AiConfigIssue[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/ai/diagnostics?businessId=${businessId}`)
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Unable to load diagnostics')
        return
      }
      setRecent(data.data.recent ?? [])
      setStats(data.data.stats ?? null)
      setConfig(data.data.config ?? null)
      setSafety(data.data.safety ?? [])
    } catch {
      setError('Unable to load diagnostics')
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    load()
  }, [load])

  async function runTest() {
    setHealthLoading(true)
    setHealthError(null)
    setHealth(null)
    try {
      const res = await fetch(`/api/ai/diagnostics/test?businessId=${businessId}`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok && !data.data) {
        setHealthError(data.error ?? 'Test failed')
        return
      }
      setHealth(data.data ?? data)
      await load()
    } catch {
      setHealthError('Test request failed')
    } finally {
      setHealthLoading(false)
    }
  }

  return (
    <section className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg bg-primary/12">
              <Activity className="size-4.5 text-primary" />
            </div>
            <div>
              <p className="text-sm font-semibold">AI Health</p>
              <p className="text-[11px] text-muted-foreground/80">Observability for AI requests · Stage 1</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={load}
              disabled={loading}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-60"
            >
              Refresh
            </button>
            <button
              onClick={runTest}
              disabled={healthLoading}
              className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {healthLoading ? 'Testing…' : 'Test AI Connection'}
            </button>
          </div>
        </div>
        {error && <div className="mt-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{error}</div>}
      </div>

      {/* Config */}
      {config && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="text-xs font-semibold">Runtime Configuration</h3>
          <div className="mt-3 grid gap-2 text-[11px] sm:grid-cols-2">
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Provider</span><span className="font-mono font-medium">{config.provider}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Fallback order</span><span className="font-mono font-medium">{config.fallbackProviders?.join(' → ') || 'none'}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Model</span><span className="font-mono font-medium">{config.model}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Timeout</span><span className="font-mono">{config.timeoutMs}ms</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Max tokens</span><span className="font-mono">{config.maxTokens}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Temperature</span><span className="font-mono">{config.temperature}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">Retry count</span><span className="font-mono">{config.retryCount}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">History limit</span><span className="font-mono">{config.historyLimit}</span></div>
            <div className="flex justify-between border-b border-border/60 py-1.5"><span className="text-muted-foreground">OPENAI_API_KEY</span><span className={config.hasOpenAiKey ? 'text-success font-medium' : 'text-destructive font-medium'}>{config.hasOpenAiKey ? 'present' : 'missing'}</span></div>
            <div className="flex justify-between py-1.5"><span className="text-muted-foreground">OPENROUTER_API_KEY</span><span className={config.hasOpenRouterKey ? 'text-success font-medium' : 'text-destructive font-medium'}>{config.hasOpenRouterKey ? 'present' : 'missing'}</span></div>
            <div className="flex justify-between py-1.5"><span className="text-muted-foreground">GEMINI_API_KEY</span><span className={config.hasGeminiKey ? 'text-success font-medium' : 'text-destructive font-medium'}>{config.hasGeminiKey ? 'present' : 'missing'}</span></div>
          </div>
          <p className="mt-3 text-[11px] leading-4 text-muted-foreground/80">Streaming: not implemented (non-streaming only). Frontend has no AbortController timeout. Provider SDK timeout is {config.timeoutMs}ms with {config.retryCount} retries.</p>
        </div>
      )}

      {/* Configuration safety */}
      <div className={`rounded-xl border p-5 ${safety.length === 0 ? 'border-success/30 bg-success/10' : 'border-warning/40 bg-card'}`}>
        <div className="flex items-center gap-2">
          {safety.length === 0 ? <CheckCircle className="size-4 text-success" /> : <ShieldAlert className="size-4 text-warning" />}
          <p className="text-xs font-semibold">{safety.length === 0 ? '✓ Configuration looks safe' : `Configuration checks: ${safety.length} finding${safety.length === 1 ? '' : 's'}`}</p>
        </div>
        {safety.length > 0 && (
          <ul className="mt-3 space-y-2">
            {safety.map((issue, i) => (
              <li
                key={`${issue.code}-${i}`}
                className={`rounded-lg border px-3 py-2 text-[11px] leading-4 ${issue.severity === 'error' ? 'border-destructive/35 bg-destructive/10 text-destructive' : 'border-warning/40 bg-warning/10 text-warning'}`}
              >
                <span className="font-mono font-semibold">{issue.code}</span> <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Health result */}
      {health && (
        <div className={`rounded-xl border p-5 ${ (health as {ok?:boolean}).ok ? 'border-success/30 bg-success/10' : 'border-destructive/30 bg-destructive/10'}`}>
          <div className="flex items-center gap-2">
            {(health as {ok?:boolean}).ok ? <CheckCircle className="size-4 text-success" /> : <AlertTriangle className="size-4 text-destructive" />}
            <p className="text-xs font-semibold">{(health as {ok?:boolean}).ok ? '✓ Provider reachable' : '✕ Provider request failed'}</p>
          </div>
          <div className="mt-3 grid gap-1.5 text-[11px]">
            <div>Provider: <span className="font-mono">{String((health as Record<string,unknown>).provider ?? '-')}</span></div>
            <div>Model: <span className="font-mono">{String((health as Record<string,unknown>).model ?? '-')}</span></div>
            <div>Latency: <span className="font-mono">{String((health as Record<string,unknown>).latencyMs ?? '-')}ms</span></div>
            <div>Response: <span className="font-mono">{String((health as Record<string,unknown>).response ?? (health as Record<string,unknown>).error ?? '-')}</span></div>
            {Boolean((health as Record<string,unknown>).errorCode) && <div>Error: <span className="font-mono">{String((health as Record<string,unknown>).errorCode)}</span></div>}
          </div>
        </div>
      )}
      {healthError && <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{healthError}</div>}

      {/* Stats */}
      {stats && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="text-xs font-semibold">Requests</h3>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-[11px] text-muted-foreground">Total</p><p className="text-lg font-semibold">{stats.total ?? 0}</p></div>
            <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-[11px] text-muted-foreground">Successful</p><p className="text-lg font-semibold text-success">{stats.successful ?? 0}</p></div>
            <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-[11px] text-muted-foreground">Failed</p><p className="text-lg font-semibold text-destructive">{stats.failed ?? 0}</p></div>
            <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-[11px] text-muted-foreground">Timeouts</p><p className="text-lg font-semibold">{stats.timeouts ?? 0}</p></div>
          </div>
          <div className="mt-3 flex gap-2 text-[11px] text-muted-foreground/80">
            <span className="flex items-center gap-1"><Zap className="size-3" /> Deterministic: {stats.deterministic ?? 0}</span>
            <span className="flex items-center gap-1"><Cpu className="size-3" /> AI: {stats.ai ?? 0}</span>
          </div>
        </div>
      )}

      {/* Recent */}
      <div className="rounded-xl border border-border bg-card p-5">
        <h3 className="text-xs font-semibold">Recent Requests</h3>
        {loading ? (
          <p className="mt-3 text-xs text-muted-foreground">Loading…</p>
        ) : recent.length === 0 ? (
          <p className="mt-3 text-[11px] leading-5 text-muted-foreground/80">No requests yet. Send a message in Conversations to populate.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 pr-2">Time</th><th className="py-2 pr-2">Route</th><th className="py-2 pr-2">Provider</th><th className="py-2 pr-2">Model</th><th className="py-2 pr-2">Latency</th><th className="py-2">Status</th></tr></thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.requestId} onClick={() => setSelected(r)} className="cursor-pointer border-b border-border/60 hover:bg-muted/40">
                    <td className="py-2 pr-2 font-mono">{new Date(r.timestamp).toLocaleTimeString()}</td>
                    <td className="py-2 pr-2"><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${r.route === 'deterministic' ? 'bg-warning/15 text-warning' : 'bg-primary/12 text-primary'}`}>{r.route}</span></td>
                    <td className="py-2 pr-2 font-mono">{r.provider ?? '—'}</td>
                    <td className="py-2 pr-2 font-mono truncate max-w-[120px]">{r.model ?? '—'}</td>
                    <td className="py-2 pr-2 font-mono">{r.totalMs}ms</td>
                    <td className="py-2">{r.status === 'success' ? <CheckCircle className="size-3.5 text-success" /> : <AlertTriangle className="size-3.5 text-destructive" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold">Request {selected.requestId}</h3>
            <button onClick={() => setSelected(null)} className="text-[11px] text-muted-foreground hover:text-foreground">Close</button>
          </div>
          <div className="mt-3 grid gap-1.5 text-[11px]">
            <div>Route: <span className="font-mono">{selected.route}</span> · QueryType: <span className="font-mono">{selected.queryType ?? '-'}</span></div>
            <div>Provider: <span className="font-mono">{selected.provider ?? '-'}</span> · Model: <span className="font-mono">{selected.model ?? '-'}</span></div>
            <div>Status: <span className="font-mono">{selected.status}</span>{selected.errorCode ? ` · Error: ${selected.errorCode}` : ''}</div>
            <div className="mt-2">Lifecycle:</div>
            <div className="rounded-lg border border-border bg-muted/40 p-3 font-mono text-[11px] leading-5">
              {Object.entries(selected.stages).map(([k, v]) => <div key={k} className="flex justify-between"><span>{k}</span><span>{v}ms</span></div>)}
              <div className="mt-2 flex justify-between border-t border-border pt-2 font-semibold"><span>TOTAL</span><span>{selected.totalMs}ms</span></div>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-dashed border-border bg-muted/30 p-4 text-[11px] leading-5 text-muted-foreground/80">
        <p className="flex items-center gap-1.5 font-semibold text-foreground"><Database className="size-3.5" /> Notes</p>
        <ul className="mt-1 list-disc pl-4">
          <li>All timings are server-measured. Frontend has no AbortController timeout — browser default applies.</li>
          <li>Deterministic path never calls provider (verified). AI path always logs provider latency separately.</li>
          <li>Store is process-local and bounded to 200 entries; no persistence across restarts.</li>
          <li>No PII logged — only metadata and error codes.</li>
        </ul>
      </div>
    </section>
  )
}
