/**
 * Server-side validation of AI action proposals.
 *
 * Model output is UNTRUSTED INPUT. Everything is validated with strict zod
 * schemas: unknown keys (price, total, business_id, customer_id, order_id,
 * discount, …) are rejected outright, so the model cannot smuggle authoritative
 * values into parameters — the engine derives them from the database.
 */

import { z } from 'zod'

import type { ActionName, ActionParameters, ActionProposal } from './types'
import { ACTION_NAMES } from './types'
import { ActionError } from './errors'

export const ORDER_NUMBER_RE = /^QTN-\d{8}-\d{5}$/i

export const createOrderItemSchema = z
  .object({
    sku: z.string().trim().min(1).max(64),
    quantity: z.number().int().min(1).max(9999),
  })
  .strict()

export const createOrderParametersSchema = z
  .object({
    items: z.array(createOrderItemSchema).min(1).max(50),
    notes: z.string().trim().max(500).optional(),
  })
  .strict()

export const cancelOrderParametersSchema = z
  .object({
    order_number: z.string().trim().regex(ORDER_NUMBER_RE, 'Order number must look like QTN-YYYYMMDD-XXXXX'),
  })
  .strict()

export const updateOrderParametersSchema = z
  .object({
    order_number: z.string().trim().regex(ORDER_NUMBER_RE, 'Order number must look like QTN-YYYYMMDD-XXXXX'),
    notes: z.string().trim().min(1).max(500),
  })
  .strict()

export const actionParametersSchema = {
  CREATE_ORDER: createOrderParametersSchema,
  CANCEL_ORDER: cancelOrderParametersSchema,
  UPDATE_ORDER: updateOrderParametersSchema,
} as const

export function normalizeOrderNumber(orderNumber: string): string {
  return orderNumber.trim().toUpperCase()
}

export type ParametersParseResult = { ok: true; parameters: ActionParameters } | { ok: false; code: 'INVALID_PARAMETERS' }

export function parseActionParameters(action: ActionName, raw: unknown): ParametersParseResult {
  const schema = actionParametersSchema[action]
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, code: 'INVALID_PARAMETERS' }
  }
  return { ok: true, parameters: parsed.data as ActionParameters }
}

const ACTION_BLOCK_RE = /<action>([\s\S]*?)<\/action>/i

function extractActionBlock(text: string): string | null {
  const match = text.match(ACTION_BLOCK_RE)
  return match?.[1] ?? null
}

/**
 * Best-effort fallback: locate a top-level JSON object with `action` +
 * `parameters` keys anywhere in the model text. Returns the object text, or
 * null when nothing looks like an action proposal.
 */
function findActionObject(text: string): string | null {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '{') continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let cursor = index; cursor < text.length; cursor += 1) {
      const char = text[cursor]
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') inString = false
        continue
      }
      if (char === '"') inString = true
      else if (char === '{') depth += 1
      else if (char === '}') {
        depth -= 1
        if (depth === 0) {
          const candidate = text.slice(index, cursor + 1)
          try {
            const parsed = JSON.parse(candidate) as Record<string, unknown>
            if (parsed && typeof parsed === 'object' && 'action' in parsed && 'parameters' in parsed) {
              return candidate
            }
          } catch {
            // not valid JSON — keep scanning
          }
          break
        }
      }
    }
  }
  return null
}

export type ActionProposalParseResult = { proposal: ActionProposal } | { invalid: 'UNKNOWN_ACTION' | 'INVALID_PARAMETERS' } | null

/**
 * Parse a model response into an action proposal.
 *
 * Returns:
 *   - `{ proposal }`          a valid, fully validated proposal
 *   - `{ invalid }`           the text contained an action marker / action-shaped
 *                             object but it was malformed or unknown — the reply
 *                             MUST NOT be trusted (it may claim a success that
 *                             never happened)
 *   - `null`                  no action intent in the text (plain chat)
 */
export function parseActionProposal(text: string): ActionProposalParseResult {
  const block = extractActionBlock(text) ?? findActionObject(text)
  if (block === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(block)
  } catch {
    return { invalid: 'INVALID_PARAMETERS' }
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return { invalid: 'INVALID_PARAMETERS' }
  }

  const record = parsed as Record<string, unknown>
  const action = record.action
  if (typeof action !== 'string' || !(ACTION_NAMES as readonly string[]).includes(action)) {
    return { invalid: 'UNKNOWN_ACTION' }
  }

  const actionName = action as ActionName
  const parameters = parseActionParameters(actionName, record.parameters)
  if (!parameters.ok) {
    return { invalid: 'INVALID_PARAMETERS' }
  }

  return { proposal: { action: actionName, parameters: parameters.parameters } }
}

/** Throw a typed INVALID_PARAMETERS error (used by executors re-checking). */
export function assertValidParameters(action: ActionName, raw: unknown): ActionParameters {
  const result = parseActionParameters(action, raw)
  if (!result.ok) {
    throw new ActionError('INVALID_PARAMETERS', 'The action parameters were not valid.')
  }
  return result.parameters
}
