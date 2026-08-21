import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// Correlation ID context (AsyncLocalStorage — zero-dependency, works in
// serverless / edge / single-process Next.js).  Falls back gracefully when
// called outside an async context (e.g. module-level initialisation).
// ---------------------------------------------------------------------------

export interface LogContext {
  [key: string]: unknown
}

interface CorrelationStore {
  correlationId: string
}

export const correlationStore = new AsyncLocalStorage<CorrelationStore>()

/**
 * Return the current correlation ID, or undefined when running outside an
 * async context (e.g. module-level code).
 */
export function getCorrelationId(): string | undefined {
  return correlationStore.getStore()?.correlationId
}

/**
 * Generate a new correlation ID (UUID v4).
 */
export function generateCorrelationId(): string {
  return randomUUID()
}

// ---------------------------------------------------------------------------
// Log level filtering
// ---------------------------------------------------------------------------

const LEVEL_ORDER: Record<string, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}

type LogLevel = 'debug' | 'info' | 'warn' | 'error'

function getConfiguredLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL ?? '').trim().toLowerCase()
  if (raw in LEVEL_ORDER) return raw as LogLevel
  return process.env.NODE_ENV === 'production' ? 'info' : 'debug'
}

let cachedLevel: LogLevel | undefined
let cachedLevelEnv: string | undefined

function getLevel(): LogLevel {
  const currentEnv = process.env.LOG_LEVEL
  if (cachedLevel !== undefined && currentEnv === cachedLevelEnv) return cachedLevel
  cachedLevelEnv = currentEnv
  cachedLevel = getConfiguredLevel()
  return cachedLevel
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_ORDER[level] >= LEVEL_ORDER[getLevel()]
}

// ---------------------------------------------------------------------------
// Core logger
// ---------------------------------------------------------------------------

export function log(level: LogLevel, message: string, context: LogContext = {}): void {
  if (!shouldLog(level)) return

  const correlationId = getCorrelationId()

  const payload: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...context,
  }

  if (correlationId) {
    payload.correlationId = correlationId
  }

  if (process.env.NODE_ENV === 'production') {
    const consoleLevel = level === 'debug' ? 'log' : level
    console[consoleLevel](JSON.stringify(payload))
    return
  }

  const consoleLevel = level === 'debug' ? 'log' : level
  console[consoleLevel](payload)
}

export const logger = {
  info: (message: string, context?: LogContext) => log('info', message, context),
  warn: (message: string, context?: LogContext) => log('warn', message, context),
  error: (message: string, context?: LogContext) => log('error', message, context),
  debug: (message: string, context?: LogContext) => log('debug', message, context),
}
