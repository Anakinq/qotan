import { z } from 'zod'

export const MessageTypeSchema = z.enum([
  'greeting',
  'business_query',
  'business_knowledge',
  'business_action',
  'meta_question',
  'general_conversation',
  'ambiguous',
])

export const FactSchema = z.object({
  subject: z.string().min(1).max(100),
  attribute: z.string().min(1).max(100),
  value: z.string(),
  operation: z.enum(['create', 'update', 'delete', 'deactivate', 'query']),
  targetReference: z.string().max(200).optional(),
})

export const EntitySchema = z.object({
  type: z.enum(['product', 'category', 'faq', 'policy', 'hours', 'location', 'delivery_zone', 'payment_method', 'business', 'unknown']),
  name: z.string().min(1).max(200),
  referenceId: z.string().uuid().optional(),
})

export const RequestedInformationSchema = z.object({
  domain: z.enum(['products', 'prices', 'inventory', 'hours', 'location', 'delivery', 'payment', 'faqs', 'policies', 'business_completeness', 'orders', 'customers']),
  attribute: z.string().max(100).optional(),
  entityReference: z.string().max(200).optional(),
  isCompletenessCheck: z.boolean().default(false),
})

export const RequestedActionSchema = z.object({
  operation: z.enum(['create', 'update', 'delete', 'deactivate']),
  domain: z.enum(['products', 'prices', 'inventory', 'hours', 'location', 'delivery', 'payment', 'faqs', 'policies']),
  entityReference: z.string().max(200),
  requestedChange: z.string().max(500).optional(),
})

export const AmbiguitySchema = z.object({
  type: z.enum(['entity_resolution', 'missing_field', 'conflicting_facts', 'unclear_intent']),
  description: z.string().max(500),
  candidates: z.array(z.string()).optional(),
  missingFields: z.array(z.string()).optional(),
})

export const SemanticUnderstandingSchema = z.object({
  messageType: MessageTypeSchema,
  facts: z.array(FactSchema).default([]),
  entities: z.array(EntitySchema).default([]),
  requestedInformation: z.array(RequestedInformationSchema).default([]),
  requestedActions: z.array(RequestedActionSchema).default([]),
  ambiguities: z.array(AmbiguitySchema).default([]),
  confidence: z.number().min(0).max(1),
  reasoning: z.string().max(1000),
})

export type SemanticUnderstanding = z.infer<typeof SemanticUnderstandingSchema>
export type MessageType = z.infer<typeof MessageTypeSchema>
export type Fact = z.infer<typeof FactSchema>
export type Entity = z.infer<typeof EntitySchema>
export type RequestedInformation = z.infer<typeof RequestedInformationSchema>
export type RequestedAction = z.infer<typeof RequestedActionSchema>
export type Ambiguity = z.infer<typeof AmbiguitySchema>

export interface SemanticResult {
  ok: true
  understanding: SemanticUnderstanding
  telemetry: {
    model: string
    provider: string
    latencyMs: number
  }
}

export interface SemanticError {
  ok: false
  code: 'PROVIDER_UNAVAILABLE' | 'PROVIDER_ERROR' | 'TIMEOUT' | 'INVALID_OUTPUT' | 'VALIDATION_FAILED'
  message: string
  telemetry?: {
    model: string | null
    provider: string | null
    latencyMs: number
  }
}

export type SemanticUnderstandingResult = SemanticResult | SemanticError