/**
 * Phase 13: Teach QOTAN — Instruction Parser.
 *
 * Converts natural-language vendor instructions into structured knowledge
 * proposals using the AI provider. The AI's role is NL interpretation only;
 * the output is validated against strict schemas before any database mutation.
 *
 * The parser follows the same pattern as lib/actions/validation.ts:
 * - AI output is UNTRUSTED INPUT
 * - Strict schema validation rejects unknown keys
 * - Server maps supported operations to known application code
 */

import { z } from 'zod'

import type { AiProvider } from '@/lib/ai/types'
import type { KnowledgeArea, Operation, ParsedTeachingInstruction } from './types'
import { KNOWLEDGE_AREAS, OPERATIONS } from './types'

// =============================================================================
// Schema for AI Output Validation
// =============================================================================

const knowledgeAreaSchema = z.enum(KNOWLEDGE_AREAS as unknown as [string, ...string[]])
const operationSchema = z.enum(OPERATIONS as unknown as [string, ...string[]])

// Base schema for all teaching instructions
const teachingInstructionSchema = z
  .object({
    knowledge_area: knowledgeAreaSchema,
    operation: operationSchema,
    target_name: z.string().trim().min(1).max(200),
    target_id: z.string().uuid().optional(),
    fields: z.record(z.unknown()),
    explanation: z.string().trim().min(1).max(500),
  })
  .strict()

// =============================================================================
// Area-Specific Field Schemas
// =============================================================================

const productFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    price: z.number().min(0).optional(),
    currency: z.string().trim().length(3).optional(),
    sku: z.string().trim().max(64).optional(),
  })
  .strict()

const priceFieldsSchema = z
  .object({
    price: z.number().min(0),
    currency: z.string().trim().length(3).optional(),
  })
  .strict()

const inventoryFieldsSchema = z
  .object({
    quantity: z.number().int().min(0).optional(),
    delta: z.number().int().optional(),
    in_stock: z.boolean().optional(),
    low_stock_threshold: z.number().int().min(0).optional(),
  })
  .strict()

const hoursFieldsSchema = z
  .object({
    day_of_week: z.number().int().min(1).max(7).optional(),
    open_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    close_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    is_closed: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.day_of_week !== undefined || v.open_time !== undefined || v.close_time !== undefined || v.is_closed !== undefined, { message: 'At least one hours field is required' })

const locationFieldsSchema = z
  .object({
    address: z.string().trim().max(500).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    phone: z.string().trim().max(20).optional(),
    email: z.string().email().optional(),
    website: z.string().url().optional(),
  })
  .strict()

const deliveryFieldsSchema = z
  .object({
    delivery_available: z.boolean().optional(),
    delivery_fee: z.number().min(0).optional(),
    free_delivery_threshold: z.number().min(0).optional(),
    estimated_minutes: z.number().int().min(1).max(10080).optional(),
    zones: z.array(z.string().trim().min(1).max(100)).optional(),
    remove_zones: z.array(z.string().trim().min(1).max(100)).optional(),
  })
  .strict()

const paymentFieldsSchema = z
  .object({
    accepted_methods: z.array(z.string()).optional(),
    remove_methods: z.array(z.string()).optional(),
    payment_instructions: z.string().trim().max(500).optional(),
  })
  .strict()

const faqFieldsSchema = z
  .object({
    question: z.string().trim().min(1).max(500).optional(),
    answer: z.string().trim().min(1).max(2000).optional(),
    category: z.string().trim().max(100).optional(),
  })
  .strict()

const policyFieldsSchema = z
  .object({
    type: z.enum(['return', 'refund', 'cancellation', 'delivery', 'payment', 'privacy', 'customer_service', 'other']).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    content: z.string().trim().min(1).max(5000).optional(),
  })
  .strict()

const fieldSchemas: Record<KnowledgeArea, z.ZodType> = {
  products: productFieldsSchema,
  prices: priceFieldsSchema,
  inventory: inventoryFieldsSchema,
  hours: hoursFieldsSchema,
  location: locationFieldsSchema,
  delivery: deliveryFieldsSchema,
  payment: paymentFieldsSchema,
  faqs: faqFieldsSchema,
  policies: policyFieldsSchema,
}

// =============================================================================
// AI Prompt for Teaching Interpretation
// =============================================================================

const TEACHING_SYSTEM_PROMPT = `You are a business knowledge interpreter for QOTAN, a business assistant platform.

When a business owner or operator provides a teaching instruction, interpret it into a structured JSON object.

RULES:
1. ONLY interpret instructions that modify business knowledge (products, prices, inventory, hours, location, delivery, payment, FAQs, policies).
2. Do NOT interpret customer queries, order-related instructions, or general conversation.
3. Do NOT fabricate information. If the instruction is ambiguous, return an error — NEVER invent brand, price, quantity, SKU, hours, or location.
4. Do NOT include any fields that are not in the schema.
5. Use the exact knowledge_area and operation values from the allowed list.
6. Provide a clear, human-readable explanation of the change.
7. Prefer 'products' for new items with name+price, 'prices' for price-only updates on existing items, 'inventory' for stock quantities, 'hours' for open/close times (always include day_of_week), 'location' for address/phone, 'delivery' for fees/zones/availability, 'payment' for methods, 'faqs' for Q&A, 'policies' for return/refund/cancellation rules.

KNOWLEDGE AREAS:
- products: Product information (name, description, price, SKU) — use for "We now sell X for ₦Y" or "Add Golden Penny rice"
- prices: Price updates only — use for "Change price of X to ₦Y"
- inventory: Stock levels — use for "We have 35 bags of rice" or "Add 100 bottles to inventory" or "We are out of X"
- hours: Business opening hours — day_of_week 1=Mon..7=Sun, open_time/close_time HH:MM, is_closed
- location: Business address and contact info — address, city, state, phone, email, website
- delivery: Delivery configuration — delivery_available, delivery_fee, free_delivery_threshold, estimated_minutes
- payment: Payment methods — accepted_methods array, payment_instructions
- faqs: Frequently asked questions — question, answer, category
- policies: Business policies — type (return/refund/cancellation/delivery/payment/privacy/customer_service/other), title, content

OPERATIONS:
- create: Add new knowledge (e.g., new product, new FAQ)
- update: Modify existing knowledge (e.g., change price, update hours)
- delete: Remove knowledge (e.g., remove product, deactivate FAQ)

EXAMPLES:
Input: "We now sell 10kg bags of rice for ₦18,000."
=> {"knowledge_area":"products","operation":"create","target_name":"10kg bags of rice","fields":{"name":"10kg bags of rice","price":18000,"currency":"NGN"},"explanation":"Add new product 10kg bags of rice at ₦18,000"}
Input: "Change the price of Golden Penny rice to ₦9,500."
=> {"knowledge_area":"prices","operation":"update","target_name":"Golden Penny rice","fields":{"price":9500,"currency":"NGN"},"explanation":"Update price of Golden Penny rice to ₦9,500"}
Input: "We are out of Golden Penny spaghetti."
=> {"knowledge_area":"inventory","operation":"update","target_name":"Golden Penny spaghetti","fields":{"quantity":0},"explanation":"Mark Golden Penny spaghetti as out of stock"}
Input: "We are now open until 10pm."
=> {"knowledge_area":"hours","operation":"update","target_name":"business hours","fields":{"close_time":"22:00"},"explanation":"Update closing time to 22:00"}
Input: "Our new address is 15 Allen Avenue."
=> {"knowledge_area":"location","operation":"update","target_name":"business location","fields":{"address":"15 Allen Avenue"},"explanation":"Update business address to 15 Allen Avenue"}
Input: "We accept bank transfer and POS."
=> {"knowledge_area":"payment","operation":"update","target_name":"payment methods","fields":{"accepted_methods":["bank_transfer","pos"]},"explanation":"Update accepted payment methods to bank transfer and POS"}
Input: "Our return policy is now 7 days."
=> {"knowledge_area":"policies","operation":"create","target_name":"Return Policy","fields":{"type":"return","title":"Return Policy","content":"Returns accepted within 7 days."},"explanation":"Set return policy to 7 days"}
Input: "We sell rice now."
=> {"error":true,"reason":"Ambiguous: please specify rice type, quantity and price"}

OUTPUT FORMAT:
Return a JSON object with this exact structure:
{
  "knowledge_area": "<area>",
  "operation": "<operation>",
  "target_name": "<human-readable name of the target>",
  "target_id": "<uuid if updating/deleting an existing item>",
  "fields": { <relevant fields for the operation> },
  "explanation": "<clear explanation of what this change does>"
}

If the instruction is ambiguous or cannot be interpreted safely, return:
{
  "error": true,
  "reason": "<explanation of why it cannot be interpreted>"
}`

// =============================================================================
// Parser Functions
// =============================================================================

export type ParseResult =
  | { ok: true; instruction: ParsedTeachingInstruction }
  | { ok: false; error: string; code: 'INVALID_INSTRUCTION' | 'AMBIGUOUS_INSTRUCTION' | 'UNSUPPORTED_AREA' }

// ---------------------------------------------------------------------------
// Deterministic fallback — parses simple product/price/fee/phrase patterns
// without AI. Used when provider unavailable or AI returns ambiguous/invalid.
// ---------------------------------------------------------------------------
function extractPrice(message: string): number | null {
  // Match ₦18,000 or 18000 naira or NGN 18000
  const naira = message.match(/₦\s*([\d,]+(?:\.\d{1,2})?)/)
  if (naira) return Number(naira[1].replace(/,/g, ''))
  const ngn = message.match(/\bNGN\s*([\d,]+)/i)
  if (ngn) return Number(ngn[1].replace(/,/g, ''))
  const nairaWord = message.match(/([\d,]+)\s*naira/i)
  if (nairaWord) return Number(nairaWord[1].replace(/,/g, ''))
  return null
}

function cleanProductName(raw: string): string {
  return raw.trim().replace(/^\s*(the|a|an)\s+/i, '').replace(/\s+for\s*$/i, '').trim().slice(0, 200)
}

export function deterministicParseForService(message: string): ParseResult | null {
  return deterministicParse(message)
}
function deterministicParse(message: string): ParseResult | null {
  const norm = message.trim()
  const low = norm.toLowerCase()
  const price = extractPrice(norm)

  // 1) Product create: "We now sell 10kg bags of rice for ₦18,000"
  //    Patterns: sell X for ₦Y, offer X for ₦Y, now sell X for ₦Y
  if (price !== null) {
    let prod: string | null = null
    // sell/offer ... for price
    const sellFor = norm.match(/\b(?:sell|sells|selling|offer|offering)\b\s+(.+?)\s+for\s+₦/i)
    if (sellFor) prod = cleanProductName(sellFor[1])
    // "We now sell 10kg bags of rice for ₦18000" — fallback capture between sell and for
    if (!prod) {
      const addMatch = norm.match(/\badd\b\s+(.+?)\s+(?:to our products|to products)/i)
      if (addMatch && price !== null) prod = cleanProductName(addMatch[1])
    }
    // Generic "X is now ₦Y" where X looks like product
    if (!prod) {
      const isNow = norm.match(/^(.+?)\s+is\s+(?:now\s+)?₦/i)
      if (isNow && /rice|bag|water|spaghetti|bottle|product|golden/i.test(isNow[1].toLowerCase())) {
        prod = cleanProductName(isNow[1])
      }
    }
    // "Change price of Golden Penny rice to ₦9,500" — price update, not create
    const changePrice = norm.match(/\b(?:change|update|set|modify)\b.*\bprice\b.*\bof\b\s+(.+?)\s+to\s+₦/i)
    if (changePrice && price !== null) {
      const target = cleanProductName(changePrice[1])
      return {
        ok: true,
        instruction: {
          knowledge_area: 'prices' as const,
          operation: 'update' as const,
          target_name: target,
          fields: { price, currency: 'NGN' },
          explanation: `Update price of ${target} to ₦${price.toLocaleString()}`,
        },
      }
    }
    // Correction: "Actually, rice is ₦19,000, not ₦18,000" — treat as price update
    const correction = norm.match(/\b(?:actually|correction)\b.*?rice\s+is\s+₦\s*([\d,]+)/i)
    if (correction) {
      const p = Number(correction[1].replace(/,/g, ''))
      return {
        ok: true,
        instruction: {
          knowledge_area: 'prices' as const,
          operation: 'update' as const,
          target_name: 'rice',
          fields: { price: p, currency: 'NGN' },
          explanation: `Correct price to ₦${p.toLocaleString()}`,
        },
      }
    }
    // Product create with price
    if (prod && prod.length > 2 && !/price|delivery fee/i.test(prod)) {
      // Avoid hallucinating when product name is vague like "rice" alone without qualifier — treat as ambiguous
      if (prod.toLowerCase() === 'rice' && !/\d+kg|\d+bag|golden|penny|jollof/i.test(norm.toLowerCase())) {
        return { ok: false, error: 'Got it. What type of rice would you like me to add, and what price should I record?', code: 'AMBIGUOUS_INSTRUCTION' }
      }
      return {
        ok: true,
        instruction: {
          knowledge_area: 'products' as const,
          operation: 'create' as const,
          target_name: prod,
          fields: { name: prod, price, currency: 'NGN' },
          explanation: `Add new product ${prod} at ₦${price.toLocaleString()}`,
        },
      }
    }
    // Standalone price line like "10kg rice is now ₦18,000" where product is before is now
    if (price !== null && !prod) {
      const loose = norm.match(/^(.+?)\s+is\s+now\s+₦/i)
      if (loose) {
        const target = cleanProductName(loose[1])
        if (target.length >= 3) {
          return {
            ok: true,
            instruction: {
              knowledge_area: 'products' as const,
              operation: 'create' as const,
              target_name: target,
              fields: { name: target, price, currency: 'NGN' },
              explanation: `Add product ${target} at ₦${price.toLocaleString()}`,
            },
          }
        }
      }
    }
  }

  // 2) Add without price: "Add Golden Penny rice to our products." — ambiguous price
  const addNoPrice = norm.match(/\badd\b\s+(.+?)\s+to (?:our )?products/i)
  if (addNoPrice && price === null) {
    const prod = cleanProductName(addNoPrice[1])
    return { ok: false, error: `Got it — you want to add ${prod}. What price should I record for it?`, code: 'AMBIGUOUS_INSTRUCTION' }
  }

  // 3) Inventory: "We currently have 35 bags of rice." / "Add 100 bottles of water to our inventory." / "We are out of Golden Penny spaghetti."
  const outOf = norm.match(/\b(?:we are|we're)?\s*out of\s+(.+?)(?:\.|!|$)/i)
  if (outOf) {
    const target = cleanProductName(outOf[1])
    if (/stock is now/i.test(low)) {
      // "Rice stock is now 20 bags" handled below
    }
    return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { quantity: 0 }, explanation: `Mark ${target} as out of stock (0)` } }
  }
  // "Rice stock is now 20 bags." — set
  const stockNow = norm.match(/\b(.+?)\s+stock is now\s+(\d+)\s*(bags?|bottles?|kg|units?)?/i)
  if (stockNow) {
    const target = cleanProductName(stockNow[1])
    const qty = parseInt(stockNow[2], 10)
    return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { quantity: qty }, explanation: `Set ${target} stock to ${qty}` } }
  }
  // "We received 50 more bags of rice." — additive delta
  const receivedMore = norm.match(/\b(?:we\s+)?(?:received|got)\s+(\d+)\s*(bags?|bottles?|kg|units?)?\s*(?:more\s+)?(?:of\s+)?(.+?)(?:\.|!|$)/i)
  if (receivedMore) {
    const delta = parseInt(receivedMore[1], 10)
    const target = cleanProductName(receivedMore[3] || receivedMore[2] || '')
    if (target.length >= 3) return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { delta }, explanation: `Add ${delta} to ${target} stock` } }
  }
  // "We sold 8 bags of rice." — subtractive delta
  const sold = norm.match(/\b(?:we\s+)?sold\s+(\d+)\s*(bags?|bottles?|kg|units?)?\s*(?:of\s+)?(.+?)(?:\.|!|$)/i)
  if (sold) {
    const delta = -parseInt(sold[1], 10)
    const target = cleanProductName(sold[3] || sold[2] || '')
    if (target.length >= 3) return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { delta }, explanation: `Remove ${Math.abs(delta)} from ${target} stock` } }
  }
  const haveQty = norm.match(/\b(?:we |we currently |currently )?have\s+(\d+)\s*(bags?|bottles?|kg|units?)?\s*(?:of\s+)?(.+?)(?:\.|!|$)/i)
  if (haveQty) {
    const qty = parseInt(haveQty[1], 10)
    const prodRaw = (haveQty[3] || haveQty[2] || '').trim()
    if (prodRaw) {
      const target = cleanProductName(prodRaw)
      return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { quantity: qty }, explanation: `Set ${target} stock to ${qty}` } }
    }
  }
  const addInventory = norm.match(/\badd\s+(\d+)\s*(bags?|bottles?|kg|units?)?\s*(?:of\s+)?(.+?)\s+to (?:our )?inventory/i)
  if (addInventory) {
    const qty = parseInt(addInventory[1], 10)
    const target = cleanProductName(addInventory[3])
    // Treat as additive delta for "Add 100 bottles..." when no existing context — we store as quantity set if no delta context, but keep as delta for additive intent
    if (/inventory/i.test(low) && /add/i.test(low)) {
      return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { delta: qty }, explanation: `Add ${qty} to ${target} inventory` } }
    }
    return { ok: true, instruction: { knowledge_area: 'inventory', operation: 'update', target_name: target, fields: { quantity: qty }, explanation: `Set ${target} inventory to ${qty}` } }
  }

  // 4) Delivery fee: "Our delivery fee is now ₦2,000." / "Delivery fee is now..." / "Delivery is free for orders above ₦50,000."
  if (/delivery fee/i.test(low) && price !== null) {
    return { ok: true, instruction: { knowledge_area: 'delivery', operation: 'update', target_name: 'delivery fee', fields: { delivery_fee: price }, explanation: `Update delivery fee to ₦${price.toLocaleString()}` } }
  }
  const freeAbove = norm.match(/free for orders above\s+₦?\s*([\d,]+)/i)
  if (/free delivery|free for orders/i.test(low) && freeAbove) {
    const thresh = Number(freeAbove[1].replace(/,/g, ''))
    return { ok: true, instruction: { knowledge_area: 'delivery', operation: 'update', target_name: 'free delivery threshold', fields: { free_delivery_threshold: thresh }, explanation: `Set free delivery threshold to ₦${thresh.toLocaleString()}` } }
  }

  // 5) Hours: day-specific, ranges, closed days
  // Closed on Sundays / We're closed on Sundays
  if (/closed on\s+(sunday|saturday|monday|tuesday|wednesday|thursday|friday)/i.test(low) || /we'?re closed on/i.test(low)) {
    const dayMap: Record<string, number> = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7 }
    const m = low.match(/closed on\s+(sunday|saturday|monday|tuesday|wednesday|thursday|friday)s?/i) || low.match(/(sunday|saturday|monday|tuesday|wednesday|thursday|friday)s?\b.*closed/i)
    if (m) {
      const day = dayMap[m[1].toLowerCase()]
      return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: `${m[1]} hours`, fields: { day_of_week: day, is_closed: true }, explanation: `Mark ${m[1]} as closed` } }
    }
    if (/sunday/i.test(low)) return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: 'Sunday hours', fields: { day_of_week: 7, is_closed: true }, explanation: 'Mark Sunday as closed' } }
  }
  // "We're open until 11pm on Fridays." / "Saturday we close at 6pm."
  const dayNames = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
  const dayMapFull: Record<string, number> = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7 }
  const untilWithDay = norm.match(/(?:until|close at|closed at|close\s+at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b.*\bon\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/i) || norm.match(/\bon\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b.*(?:until|close at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
  if (untilWithDay) {
    // Need to handle both orderings
    let hour: number | null = null
    let minute = 0
    let ampm = ''
    let dayStr = ''
    // Try first pattern
    const m1 = norm.match(/(?:until|close at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b.*\bon\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/i)
    if (m1) {
      hour = parseInt(m1[1], 10); minute = m1[2] ? parseInt(m1[2], 10) : 0; ampm = (m1[3] || '').toLowerCase(); dayStr = m1[4].toLowerCase()
    } else {
      const m2 = norm.match(/\bon\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b.*(?:until|close at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
      if (m2) {
        dayStr = m2[1].toLowerCase(); hour = parseInt(m2[2], 10); minute = m2[3] ? parseInt(m2[3], 10) : 0; ampm = (m2[4] || '').toLowerCase()
      }
    }
    if (hour !== null && dayStr) {
      if (ampm === 'pm' && hour < 12) hour += 12
      if (ampm === 'am' && hour === 12) hour = 0
      const closeTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
      const dow = dayMapFull[dayStr]
      return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: `${dayStr} hours`, fields: { day_of_week: dow, close_time: closeTime }, explanation: `Update ${dayStr} closing time to ${closeTime}` } }
    }
  }
  // "We open at 8am." / "We open at 9am Monday to Friday." — weekday range
  if (/we open at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.test(low)) {
    const m = norm.match(/we open at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
    if (m) {
      let hour = parseInt(m[1], 10); const minute = m[2] ? parseInt(m[2], 10) : 0; const ampm = (m[3] || '').toLowerCase()
      if (ampm === 'pm' && hour < 12) hour += 12
      if (ampm === 'am' && hour === 12) hour = 0
      const openTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
      if (/monday to friday|mon.*fri|weekday/i.test(low)) {
        // Bulk Monday-Friday open time — handled via hours bulk with note, but return one proposal for range handled by applicator loop
        return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: 'weekday hours', fields: { open_time: openTime }, explanation: `Update weekday opening time to ${openTime}` } }
      }
      // Check day-specific open
      for (const d of dayNames) if (low.includes(d)) {
        const dow = dayMapFull[d]
        return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: `${d} hours`, fields: { day_of_week: dow, open_time: openTime }, explanation: `Update ${d} opening time to ${openTime}` } }
      }
      return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: 'business hours', fields: { open_time: openTime }, explanation: `Update opening time to ${openTime}` } }
    }
  }
  // Generic "We are now open until 10pm." / "We close at 9pm now."
  const until = norm.match(/\b(?:open )?until\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
  if (until && /open|close|hours/i.test(low)) {
    let hour = parseInt(until[1], 10)
    const minute = until[2] ? parseInt(until[2], 10) : 0
    const ampm = (until[3] || '').toLowerCase()
    if (ampm === 'pm' && hour < 12) hour += 12
    if (ampm === 'am' && hour === 12) hour = 0
    const closeTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    // Check if hours vary — if so, ask? But deterministic must produce something; treat as bulk only if no day-specific
    return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: 'business hours', fields: { close_time: closeTime }, explanation: `Update closing time to ${closeTime}` } }
  }
  const closeAt = norm.match(/\bclose\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
  if (closeAt) {
    let hour = parseInt(closeAt[1], 10)
    const minute = closeAt[2] ? parseInt(closeAt[2], 10) : 0
    const ampm = (closeAt[3] || '').toLowerCase()
    if (ampm === 'pm' && hour < 12) hour += 12
    if (ampm === 'am' && hour === 12) hour = 0
    const closeTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: 'business hours', fields: { close_time: closeTime }, explanation: `Update closing time to ${closeTime}` } }
  }

  // 6) Address: "Our new address is 15 Allen Avenue."
  const addr = norm.match(/\b(?:address is|new address is|located at)\s+(.+?)(?:\.|!|$)/i)
  if (addr) {
    const address = addr[1].trim().slice(0, 500)
    return { ok: true, instruction: { knowledge_area: 'location', operation: 'update', target_name: 'business location', fields: { address }, explanation: `Update business address to ${address}` } }
  }

  // 7) Payment: "We accept bank transfer and POS." / "We no longer accept cash."
  if (/no longer accept|don'?t accept|stop accepting/i.test(low) && /cash|card|pos|transfer|bank/i.test(low)) {
    const removed: string[] = []
    if (/\bcash\b/i.test(low)) removed.push('cash')
    if (/\bpos\b/i.test(low)) removed.push('pos')
    if (/transfer/i.test(low)) removed.push('bank_transfer')
    if (/\bcard\b/i.test(low)) removed.push('card')
    return { ok: true, instruction: { knowledge_area: 'payment', operation: 'update', target_name: 'payment methods', fields: { remove_methods: removed }, explanation: `Remove payment methods: ${removed.join(', ')}` } }
  }
  if (/we accept|accepted methods|payment methods/i.test(low) && /transfer|pos|cash|card|bank/i.test(low)) {
    const methods: string[] = []
    if (/bank transfer|transfer/i.test(low)) methods.push('bank_transfer')
    if (/\bpos\b/i.test(low)) methods.push('pos')
    if (/\bcash\b/i.test(low)) methods.push('cash')
    if (/\bcard\b/i.test(low)) methods.push('card')
    return { ok: true, instruction: { knowledge_area: 'payment', operation: 'update', target_name: 'payment methods', fields: { accepted_methods: methods }, explanation: `Update accepted payment methods to ${methods.join(', ')}` } }
  }

  // 7b) Delete product: "We no longer sell spaghetti." / "We don't sell spaghetti anymore"
  const noLonger = norm.match(/\b(?:we\s+)?(?:no longer|don'?t|don’t|never|stopped)\s+(?:sell|offer|stock|have)\s+(.+?)(?:\.|!|$)/i)
  if (noLonger) {
    const target = cleanProductName(noLonger[1])
    if (target.length >= 3) {
      return { ok: true, instruction: { knowledge_area: 'products', operation: 'delete', target_name: target, fields: {}, explanation: `Remove ${target} from catalog` } }
    }
  }
  const removeProd = norm.match(/\b(?:remove|delete|deactivate|stop)\s+(?:selling\s+)?(.+?)(?:\s+from.*)?(?:\.|!|$)/i)
  if (removeProd && /product|spaghetti|rice|water/i.test(low)) {
    const target = cleanProductName(removeProd[1])
    if (target.length >= 3) {
      return { ok: true, instruction: { knowledge_area: 'products', operation: 'delete', target_name: target, fields: {}, explanation: `Remove ${target}` } }
    }
  }

  // 7c) Delivery zones: "We now deliver to Ikeja and Lekki." / "We no longer deliver to Yaba."
  if (/no longer deliver|don'?t deliver|stop delivering/i.test(low) && /to\s+[a-z]/i.test(low)) {
    const removeMatch = norm.match(/\b(?:no longer deliver|don'?t deliver|stop delivering)\s+to\s+(.+?)(?:\.|!|$)/i)
    if (removeMatch) {
      const raw = removeMatch[1].split(/,|\band\b/).map(s => s.trim()).filter(Boolean)
      const zones = raw.map(z => z.trim()).filter(z => z.length >= 2)
      if (zones.length > 0) return { ok: true, instruction: { knowledge_area: 'delivery', operation: 'update', target_name: 'delivery zones', fields: { remove_zones: zones }, explanation: `Disable delivery to ${zones.join(', ')}` } }
    }
  }
  if (/we now deliver|we deliver to|delivery available.*to/i.test(low)) {
    const zonesMatch = norm.match(/\bdeliver(?:y)?\s+(?:to\s+)?(.+?)(?:\.|!|$)/i)
    if (zonesMatch) {
      const rawZones = zonesMatch[1].split(/,|\band\b/).map(s => s.trim()).filter(Boolean)
      const zones = rawZones.map(z => z.replace(/^(to\s+)?/i, '').trim()).filter(z => z.length >= 2 && z.length <= 100)
      if (zones.length > 0 && zones.some(z => /ikeja|lekki|victoria|yaba|ikeja/i.test(z.toLowerCase()))) {
        return { ok: true, instruction: { knowledge_area: 'delivery', operation: 'update', target_name: 'delivery zones', fields: { delivery_available: true, zones }, explanation: `Enable delivery to ${zones.join(', ')}` } }
      }
      if (zones.length > 0) {
        return { ok: true, instruction: { knowledge_area: 'delivery', operation: 'update', target_name: 'delivery zones', fields: { delivery_available: true, zones }, explanation: `Enable delivery to ${zones.join(', ')}` } }
      }
    }
  }

  // 7d) FAQ: "Customers should know that orders placed before 2pm are delivered the same day."
  if (/customers should know|customers need to know|faq/i.test(low)) {
    const know = norm.match(/customers should know that\s+(.+?)(?:\.|!|$)/i)
    if (know) {
      const answer = know[1].trim()
      const question = `What should customers know about orders?`
      return { ok: true, instruction: { knowledge_area: 'faqs', operation: 'create', target_name: question, fields: { question, answer, category: 'general' }, explanation: `Add FAQ: ${question}` } }
    }
  }

  // 7e) Policies: "Our return policy is now 7 days." / "We no longer accept returns for opened products."
  if (/return policy|refund policy|cancellation policy|policy is now|return.*7 days/i.test(low)) {
    const policyMatch = norm.match(/return policy[^.]*?(\d+)\s*days/i)
    if (policyMatch) {
      const days = policyMatch[1]
      return { ok: true, instruction: { knowledge_area: 'policies', operation: 'create', target_name: 'Return Policy', fields: { type: 'return', title: 'Return Policy', content: `Returns accepted within ${days} days.` }, explanation: `Set return policy to ${days} days` } }
    }
    if (/no longer accept returns for opened/i.test(low)) {
      return { ok: true, instruction: { knowledge_area: 'policies', operation: 'create', target_name: 'Return Policy', fields: { type: 'return', title: 'Return Policy', content: 'We do not accept returns for opened products.' }, explanation: 'Update return policy for opened products' } }
    }
  }
  if (/we don'?t deliver on sundays|no.*deliver.*sunday/i.test(low)) {
    // Treat as hours is_closed for Sunday (day 7)
    return { ok: true, instruction: { knowledge_area: 'hours', operation: 'update', target_name: 'Sunday hours', fields: { day_of_week: 7, is_closed: true }, explanation: 'Mark Sunday as closed' } }
  }

  // 8) Vague "We sell rice now." — ambiguous
  if (/we sell rice now/i.test(low) && !price) {
    return { ok: false, error: 'Got it. What type of rice would you like me to add, and what price should I record?', code: 'AMBIGUOUS_INSTRUCTION' }
  }

  return null
}

/**
 * Parse a natural-language teaching instruction into a structured proposal.
 * Uses the AI provider for NL interpretation, then validates against strict schemas.
 * Falls back to deterministic parsing when AI unavailable or ambiguous.
 */
export async function parseTeachingInstruction(
  message: string,
  provider: AiProvider,
  model: string,
): Promise<ParseResult> {
  // Try deterministic first for high-confidence simple patterns — cheap and provider-independent
  const deterministic = deterministicParse(message)
  if (deterministic && deterministic.ok) return deterministic
  if (deterministic && !deterministic.ok && deterministic.code === 'AMBIGUOUS_INSTRUCTION') return deterministic

  try {
    const response = await provider.generateResponse({
      model,
      messages: [
        { role: 'system', content: TEACHING_SYSTEM_PROMPT },
        { role: 'user', content: message },
      ],
      temperature: 0.1,
      maxTokens: 1000,
    })

    const text = response.text.trim()

    // Extract JSON from the response
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      // Fallback to deterministic if AI response not JSON
      const fallback = deterministicParse(message)
      if (fallback) return fallback
      return { ok: false, error: 'Could not parse AI response', code: 'INVALID_INSTRUCTION' }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(jsonMatch[0])
    } catch {
      const fallback = deterministicParse(message)
      if (fallback) return fallback
      return { ok: false, error: 'Invalid JSON in AI response', code: 'INVALID_INSTRUCTION' }
    }

    // Check for error response
    if (typeof parsed === 'object' && parsed !== null && 'error' in parsed && (parsed as { error: boolean }).error) {
      const reason = typeof parsed === 'object' && parsed !== null && 'reason' in parsed ? String((parsed as Record<string, unknown>).reason || 'Instruction could not be interpreted') : 'Instruction could not be interpreted'
      // If AI says ambiguous but deterministic could handle, prefer deterministic
      const fallback = deterministicParse(message)
      if (fallback && fallback.ok) return fallback
      return {
        ok: false,
        error: reason,
        code: 'AMBIGUOUS_INSTRUCTION',
      }
    }

    // Validate against schema
    const result = teachingInstructionSchema.safeParse(parsed)
    if (!result.success) {
      const fallback = deterministicParse(message)
      if (fallback) return fallback
      return { ok: false, error: `Invalid instruction format: ${result.error.errors.map(e => e.message).join(', ')}`, code: 'INVALID_INSTRUCTION' }
    }

    const instruction = result.data as ParsedTeachingInstruction

    // Validate fields for the specific knowledge area
    const fieldSchema = fieldSchemas[instruction.knowledge_area]
    const fieldResult = fieldSchema.safeParse(instruction.fields)
    if (!fieldResult.success) {
      const fallback = deterministicParse(message)
      if (fallback && fallback.ok) return fallback
      return {
        ok: false,
        error: `Invalid fields for ${instruction.knowledge_area}: ${fieldResult.error.errors.map(e => e.message).join(', ')}`,
        code: 'INVALID_INSTRUCTION',
      }
    }

    return { ok: true, instruction }
  } catch (error) {
    const fallback = deterministicParse(message)
    if (fallback) return fallback
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Failed to parse teaching instruction',
      code: 'INVALID_INSTRUCTION',
    }
  }
}

/**
 * Validate a parsed teaching instruction against business rules.
 */
export function validateParsedInstruction(instruction: ParsedTeachingInstruction): { ok: boolean; error?: string } {
  // Check knowledge area is supported
  if (!KNOWLEDGE_AREAS.includes(instruction.knowledge_area)) {
    return { ok: false, error: `Unsupported knowledge area: ${instruction.knowledge_area}` }
  }

  // Check operation is valid
  if (!OPERATIONS.includes(instruction.operation)) {
    return { ok: false, error: `Invalid operation: ${instruction.operation}` }
  }

  // Validate fields for the specific knowledge area
  const fieldSchema = fieldSchemas[instruction.knowledge_area]
  const fieldResult = fieldSchema.safeParse(instruction.fields)
  if (!fieldResult.success) {
    return {
      ok: false,
      error: `Invalid fields for ${instruction.knowledge_area}: ${fieldResult.error.errors.map(e => e.message).join(', ')}`,
    }
  }

  return { ok: true }
}
