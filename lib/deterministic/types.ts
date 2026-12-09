import type { BusinessContext } from '@/lib/retrieval/types'
import type { ProductSubIntent } from '@/lib/retrieval/product-subintent'

export interface DeterministicResponse {
  handled: boolean
  response?: string
  intent?: string
  confidence: 'high' | 'medium' | 'low'
  source: string
  reason?: string
}

export interface DeterministicResponderInput {
  businessId: string
  conversationId: string
  customerId: string | null
  message: string
  intent: string
  context: BusinessContext
  productSubIntent?: ProductSubIntent
}

export type DeterministicResponder = (input: DeterministicResponderInput) => Promise<DeterministicResponse>