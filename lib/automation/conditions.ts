/**
 * Phase 9 — Automation condition evaluator.
 *
 * Pure function. No Supabase, no network, no filesystem, no side effects,
 * no dynamic code execution. Deterministic and whitelist-based.
 *
 * Zero conditions → true (always matches).
 * Multiple conditions → AND semantics (all must pass).
 */

import type { AutomationCondition } from './types'

/**
 * Evaluate an array of conditions against an enriched event context.
 * Returns true if all conditions pass, or if there are no conditions.
 */
export function evaluateConditions(
  conditions: AutomationCondition[],
  context: Record<string, unknown>,
): boolean {
  if (!conditions || conditions.length === 0) return true
  return conditions.every((c) => evaluateSingleCondition(c, context))
}

function evaluateSingleCondition(condition: AutomationCondition, context: Record<string, unknown>): boolean {
  const actual = resolveField(condition.field, context)
  const expected = condition.value

  switch (condition.operator) {
    case 'equals':
      return actual === expected
    case 'not_equals':
      return actual !== expected
    case 'greater_than':
      return typeof actual === 'number' && typeof expected === 'number' && actual > expected
    case 'less_than':
      return typeof actual === 'number' && typeof expected === 'number' && actual < expected
    case 'contains':
      if (Array.isArray(actual)) return actual.includes(expected)
      if (typeof actual === 'string' && typeof expected === 'string') return actual.includes(expected)
      return false
    case 'in':
      if (Array.isArray(expected)) return expected.includes(actual as never)
      return false
    default:
      return false
  }
}

/**
 * Resolve a dotted field path from the context object.
 * e.g. "customer.segment" → context.customer.segment
 */
function resolveField(field: string, context: Record<string, unknown>): unknown {
  const parts = field.split('.')
  let current: unknown = context
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}
