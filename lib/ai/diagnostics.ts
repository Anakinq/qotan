/**
 * In-memory AI diagnostics store — Phase 19 Stage 1 observability.
 *
 * Holds a bounded ring buffer of recent AI requests (deterministic + AI).
 * Process-local only (single-instance diagnostics). No persistence, no PII.
 * Safe to import in server code only.
 */

export type AiDiagnosticRoute = 'deterministic' | 'ai' | 'teach' | 'action' | 'handover'
export type AiDiagnosticStatus = 'success' | 'failed'

export interface AiDiagnosticRecord {
  requestId: string
  timestamp: string
  businessId: string
  conversationId: string
  route: AiDiagnosticRoute
  provider: string | null
  model: string | null
  totalMs: number
  stages: Record<string, number>
  status: AiDiagnosticStatus
  errorCode?: string
  queryType?: string
}

const MAX_RECORDS = 200
const store: AiDiagnosticRecord[] = []

export function recordAiDiagnostic(record: AiDiagnosticRecord): void {
  store.unshift(record)
  if (store.length > MAX_RECORDS) store.length = MAX_RECORDS
}

export function getRecentDiagnostics(limit = 50): AiDiagnosticRecord[] {
  return store.slice(0, Math.max(1, Math.min(limit, MAX_RECORDS)))
}

export function getDiagnosticsStats(): {
  total: number
  successful: number
  failed: number
  timeouts: number
  deterministic: number
  ai: number
  avgLatencyMs: number | null
  p50Ms: number | null
  p95Ms: number | null
  avgFirstTokenMs: number | null
} {
  const total = store.length
  if (total === 0) {
    return { total: 0, successful: 0, failed: 0, timeouts: 0, deterministic: 0, ai: 0, avgLatencyMs: null, p50Ms: null, p95Ms: null, avgFirstTokenMs: null }
  }
  const successful = store.filter(r => r.status === 'success').length
  const failed = total - successful
  const timeouts = store.filter(r => r.errorCode === 'AI_TIMEOUT' || r.errorCode === 'timeout').length
  const deterministic = store.filter(r => r.route === 'deterministic').length
  const ai = store.filter(r => r.route === 'ai').length

  const latencies = store.map(r => r.totalMs).sort((a, b) => a - b)
  const avgLatencyMs = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
  const p50Ms = latencies[Math.floor(latencies.length * 0.5)] ?? null
  const p95Ms = latencies[Math.floor(latencies.length * 0.95)] ?? null

  const firstTokens = store.filter(r => r.stages.firstToken != null).map(r => r.stages.firstToken as number)
  const avgFirstTokenMs = firstTokens.length > 0 ? Math.round(firstTokens.reduce((a, b) => a + b, 0) / firstTokens.length) : null

  return { total, successful, failed, timeouts, deterministic, ai, avgLatencyMs, p50Ms, p95Ms, avgFirstTokenMs }
}

export function clearDiagnostics(): void {
  store.length = 0
}
