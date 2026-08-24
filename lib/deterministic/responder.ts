import { logger } from '@/lib/logger'
import { classifyQuery } from '@/lib/retrieval/intents'
import { retrieveBusinessContext } from '@/lib/retrieval/orchestrator'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { DeterministicResponderInput, DeterministicResponse } from './types'
import {
  buildOpeningHoursResponse,
  buildBusinessOpenStatusResponse,
  buildLocationResponse,
  buildContactInformationResponse,
  buildGreetingResponse,
  buildProductPriceResponse,
  buildProductAvailabilityResponse,
  buildProductInformationResponse,
  buildDeliveryAvailabilityResponse,
  buildDeliveryFeeResponse,
  buildDeliveryTimeResponse,
  buildPaymentMethodsResponse,
  buildPolicyResponse,
  buildFaqResponse,
  buildOrderStatusResponse,
  buildOrderInformationResponse,
  buildGeneralBusinessResponse,
} from './templates'

type Supabase = SupabaseClient

export async function respondDeterministically(
  admin: Supabase,
  input: DeterministicResponderInput
): Promise<DeterministicResponse> {
  const { businessId, conversationId, customerId, message, intent, context } = input

  logger.debug('Deterministic responder processing', { businessId, conversationId, intent, hasCustomer: Boolean(customerId) })

  try {
    switch (intent) {
      case 'BUSINESS_HOURS':
        return buildOpeningHoursResponse(context.hours, context.isOpenNow)

      case 'BUSINESS_OPEN_STATUS':
        return buildBusinessOpenStatusResponse(context.isOpenNow, context.hours)

      case 'LOCATION':
        return buildLocationResponse(context.profile)

      case 'CONTACT_INFORMATION':
        return buildContactInformationResponse(context.profile)

      case 'GREETING':
        return buildGreetingResponse(message, context.businessName ?? null)

      case 'PRODUCT_PRICE':
        return buildProductPriceResponse(context.products, message)

      case 'PRODUCT_AVAILABILITY':
        return buildProductAvailabilityResponse(context.products, message)

      case 'PRODUCT_INFORMATION':
        return buildProductInformationResponse(context.products, message)

      case 'DELIVERY':
      case 'DELIVERY_AVAILABILITY':
        return buildDeliveryAvailabilityResponse(context.delivery, message, (context as unknown as { deliveryZones?: Array<{ name: string; is_active: boolean }> }).deliveryZones)

      case 'DELIVERY_FEE':
        return buildDeliveryFeeResponse(context.delivery, message)

      case 'DELIVERY_TIME':
        return buildDeliveryTimeResponse(context.delivery)

      case 'PAYMENT':
        return buildPaymentMethodsResponse(context.payment)

      case 'RETURN_POLICY':
      case 'CANCELLATION_POLICY':
      case 'BUSINESS_POLICY':
        return buildPolicyResponse(context.policies, message)

      case 'FAQ':
        return buildFaqResponse(context.faqs, message)

      case 'ORDER_STATUS':
        return buildOrderStatusResponse(context.orders, customerId, message)

      case 'ORDER_INFORMATION':
        return buildOrderInformationResponse(context.orders, customerId, message)

      case 'GENERAL_BUSINESS_INFORMATION':
        return buildGeneralBusinessResponse(context.profile, message)

      case 'UNKNOWN':
      default:
        return {
          handled: false,
          confidence: 'low',
          source: 'intent_classifier',
          reason: 'Intent not recognized for deterministic response',
        }
    }
  } catch (error) {
    logger.error('Deterministic responder error', { businessId, conversationId, intent, error: error instanceof Error ? error.message : 'Unknown' })
    return {
      handled: false,
      confidence: 'low',
      source: 'deterministic_engine',
      reason: 'Internal error during deterministic response generation',
    }
  }
}

export async function runDeterministicEngine(
  admin: Supabase,
  businessId: string,
  conversationId: string,
  customerId: string | null,
  message: string
): Promise<DeterministicResponse> {
  const intent = classifyQuery(message)

  const context = await retrieveBusinessContext({
    supabase: admin,
    businessId,
    query: message,
    customerId,
  })

  return respondDeterministically(admin, {
    businessId,
    conversationId,
    customerId,
    message,
    intent,
    context,
  })
}

