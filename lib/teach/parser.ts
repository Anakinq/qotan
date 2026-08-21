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
    in_stock: z.boolean().optional(),
    low_stock_threshold: z.number().int().min(0).optional(),
  })
  .strict()

const hoursFieldsSchema = z
  .object({
    day_of_week: z.number().int().min(1).max(7),
    open_time: z.string().regex(/^\d{2}:\d{2}$/),
    close_time: z.string().regex(/^\d{2}:\d{2}$/),
    is_closed: z.boolean().optional(),
  })
  .strict()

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
  })
  .strict()

const paymentFieldsSchema = z
  .object({
    accepted_methods: z.array(z.string()).optional(),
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
3. Do NOT fabricate information. If the instruction is ambiguous, return an error.
4. Do NOT include any fields that are not in the schema.
5. Use the exact knowledge_area and operation values from the allowed list.
6. Provide a clear, human-readable explanation of the change.

KNOWLEDGE AREAS:
- products: Product information (name, description, price, SKU)
- prices: Price updates only
- inventory: Stock levels and availability
- hours: Business opening hours
- location: Business address and contact info
- delivery: Delivery configuration
- payment: Payment methods and instructions
- faqs: Frequently asked questions
- policies: Business policies (return, refund, cancellation, etc.)

OPERATIONS:
- create: Add new knowledge (e.g., new product, new FAQ)
- update: Modify existing knowledge (e.g., change price, update hours)
- delete: Remove knowledge (e.g., remove product, deactivate FAQ)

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

/**
 * Parse a natural-language teaching instruction into a structured proposal.
 * Uses the AI provider for NL interpretation, then validates against strict schemas.
 */
export async function parseTeachingInstruction(
  message: string,
  provider: AiProvider,
  model: string,
): Promise<ParseResult> {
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
      return { ok: false, error: 'Could not parse AI response', code: 'INVALID_INSTRUCTION' }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(jsonMatch[0])
    } catch {
      return { ok: false, error: 'Invalid JSON in AI response', code: 'INVALID_INSTRUCTION' }
    }

    // Check for error response
    if (typeof parsed === 'object' && parsed !== null && 'error' in parsed && (parsed as { error: boolean }).error) {
      return {
        ok: false,
        error: typeof parsed === 'object' && parsed !== null && 'reason' in parsed ? String((parsed as Record<string, unknown>).reason || 'Instruction could not be interpreted') : 'Instruction could not be interpreted',
        code: 'AMBIGUOUS_INSTRUCTION',
      }
    }

    // Validate against schema
    const result = teachingInstructionSchema.safeParse(parsed)
    if (!result.success) {
      return { ok: false, error: `Invalid instruction format: ${result.error.errors.map(e => e.message).join(', ')}`, code: 'INVALID_INSTRUCTION' }
    }

    const instruction = result.data as ParsedTeachingInstruction

    // Validate fields for the specific knowledge area
    const fieldSchema = fieldSchemas[instruction.knowledge_area]
    const fieldResult = fieldSchema.safeParse(instruction.fields)
    if (!fieldResult.success) {
      return {
        ok: false,
        error: `Invalid fields for ${instruction.knowledge_area}: ${fieldResult.error.errors.map(e => e.message).join(', ')}`,
        code: 'INVALID_INSTRUCTION',
      }
    }

    return { ok: true, instruction }
  } catch (error) {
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
