/**
 * Deterministic customer-facing replies for the action engine.
 *
 * Every reply is built from server-verified data (order numbers, totals,
 * resolved products, error codes) — never from raw model text. This guarantees
 * the assistant never "claims" an action that did not happen, and that failure
 * messages are truthful and actionable.
 */

import type { ActionContext, ActionExecuteOutcome, ActionName, CreateOrderParameters, CancelOrderParameters, UpdateOrderParameters } from './types'
import { ActionError } from './errors'
import { resolveOrderByNumber, resolveOrderLines } from './executor'

function formatMoney(amount: number, currency: string): string {
  return `${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })} ${currency}`
}

function unknownProductMessage(error: ActionError): string {
  if (error.code === 'PRODUCT_NOT_FOUND') {
    return `I'm sorry, we could not find a matching product (${String(error.details.sku ?? '')}). Please double-check and try again.`
  }
  return "I'm sorry, a product in that order is not available right now. Would you like something else?"
}

function stockMessage(error: ActionError): string {
  const product = String(error.details.product ?? 'the item')
  const available = typeof error.details.available === 'number' ? ` Only ${error.details.available} is left.` : ''
  return `I'm sorry, ${product} is out of stock.${available} Would you like to try a different quantity or another product?`
}

export function failureReply(action: ActionName, error: ActionError): string {
  switch (error.code) {
    case 'INVALID_PARAMETERS':
      return "I'm sorry, I couldn't process that request. Please try again with the details shown in the menu."
    case 'CUSTOMER_NOT_VERIFIED':
      return "I'm sorry, I need to verify your identity before I can do that. Please share the phone number on your account."
    case 'UNAUTHORIZED':
      return "I'm sorry, that action isn't permitted for this business."
    case 'PRODUCT_NOT_FOUND':
      return unknownProductMessage(error)
    case 'PRODUCT_UNAVAILABLE':
      return unknownProductMessage(error)
    case 'INSUFFICIENT_STOCK':
      return stockMessage(error)
    case 'ORDER_NOT_FOUND':
      return "I couldn't find that order. Please double-check the order number."
    case 'INVALID_ORDER_STATE':
      return error.message || "I'm sorry, that order can't be changed right now."
    case 'CONFIRMATION_EXPIRED':
      return 'That request has expired. If you still want to proceed, just ask again.'
    case 'CONFIRMATION_NOT_FOUND':
      return "I'm sorry, I no longer see that request. Please ask again."
    case 'DUPLICATE_REQUEST':
      return 'That request has already been processed. I won\'t run it a second time.'
    case 'IN_PROGRESS':
      return 'That request is already being processed.'
    case 'SUPERSEDED':
      return 'I have replaced your previous request with a newer one.'
    case 'INTERNAL':
      return "I'm sorry, something went wrong on our side. Please try again or contact the business."
    default:
      return "I'm sorry, I couldn't complete that. Please try again."
  }
}

export function approvalReply(action: ActionName, outcome: ActionExecuteOutcome): string {
  const result = outcome.result
  switch (action) {
    case 'CREATE_ORDER': {
      const orderNumber = String(result.orderNumber ?? '')
      const total = typeof result.total === 'number' ? formatMoney(result.total, String(result.currency ?? 'NGN')) : ''
      return `Great — your order ${orderNumber} is confirmed. Order total: ${total}. The business will confirm payment and pickup/delivery details.`
    }
    case 'CANCEL_ORDER': {
      const orderNumber = String(result.orderNumber ?? '')
      const base = `Your order ${orderNumber} has been cancelled.`
      return result.wasPaid === true
        ? `${base} If you already paid, please contact the business about your refund.`
        : base
    }
    case 'UPDATE_ORDER': {
      return `I've updated the notes on order ${String(result.orderNumber ?? '')}. Is there anything else you'd like to add?`
    }
    default:
      return "Done. Is there anything else you'd like?"
  }
}

/** Confirmation prompt shown when a proposal needs the customer's approval. */
export async function buildConfirmationPrompt(ctx: ActionContext, action: ActionName, parameters: CreateOrderParameters | CancelOrderParameters | UpdateOrderParameters): Promise<string> {
  switch (action) {
    case 'CREATE_ORDER': {
      const params = parameters as CreateOrderParameters
      const lines = await resolveOrderLines(ctx, params)
      const estimate = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
      const currency = lines[0]?.currency ?? 'NGN'
      const itemLines = lines.map((line) => `• ${line.name} x ${line.quantity} — ${formatMoney(line.quantity * line.unitPrice, currency)}`)
      const notes = params.notes?.trim() ? `\nNotes: ${params.notes.trim()}` : ''
      return `I can place this order for you:\n${itemLines.join('\n')}\nEstimated total: ${formatMoney(estimate, currency)}${notes}\n\nShall I go ahead? Reply "yes" to confirm.`
    }
    case 'CANCEL_ORDER': {
      const params = parameters as CancelOrderParameters
      const order = await resolveOrderByNumber(ctx.supabase, { businessId: ctx.businessId, customerId: ctx.customerId ?? '', orderNumber: params.order_number })
      if (!order) throw new ActionError('ORDER_NOT_FOUND', 'That order could not be found.')
      return `I can cancel order ${order.orderNumber} (currently ${order.status}).\n\nShall I go ahead? Reply "yes" to confirm.`
    }
    case 'UPDATE_ORDER': {
      const params = parameters as UpdateOrderParameters
      const order = await resolveOrderByNumber(ctx.supabase, { businessId: ctx.businessId, customerId: ctx.customerId ?? '', orderNumber: params.order_number })
      if (!order) throw new ActionError('ORDER_NOT_FOUND', 'That order could not be found.')
      return `I can add a note to order ${order.orderNumber}: "${params.notes.trim()}".\n\nShall I go ahead? Reply "yes" to confirm.`
    }
    default:
      return 'Please confirm so I can proceed.'
  }
}

export function rejectedReply(): string {
  return "No problem — I've dropped that. Let me know if there's anything else I can help with."
}

export function expiredReply(): string {
  return 'That request has expired. If you still want to proceed, just ask again and I\'ll set it up.'
}

export function supersededReply(): string {
  return "I've replaced the previous request with this new one."
}

export function duplicateReply(): string {
  return 'That request has already been received and is being handled.'
}

export function invalidProposalReply(kind: 'UNKNOWN_ACTION' | 'INVALID_PARAMETERS'): string {
  if (kind === 'UNKNOWN_ACTION') {
    return "I'm sorry, I can't do that right now. I can place an order, cancel an order, or add a note to an existing order."
  }
  return "I'm sorry, I couldn't understand that request. Please check the details and try again."
}
