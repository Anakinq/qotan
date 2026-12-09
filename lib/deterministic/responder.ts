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
  buildCatalogListResponse,
  buildFilteredProductsResponse,
  buildCalculationResponse,
  buildAmbiguousProductClarification,
} from './templates'
import { detectPriceConstraint, detectQuantity } from '@/lib/retrieval/product-subintent'

type Supabase = SupabaseClient

export async function respondDeterministically(
  admin: Supabase,
  input: DeterministicResponderInput
): Promise<DeterministicResponse> {
  const { businessId, conversationId, customerId, message, intent, context, productSubIntent } = input

  logger.debug('Deterministic responder processing', { businessId, conversationId, intent, productSubIntent, hasCustomer: Boolean(customerId) })

  try {
    // Product sub-intent dispatch (takes precedence over generic intent for product queries)
    if (productSubIntent) {
      switch (productSubIntent) {
        case 'CATALOG_BROWSE':
          return buildCatalogListResponse(context.products)

        case 'FILTER': {
          const priceConstraint = detectPriceConstraint(message)
          if (priceConstraint) {
            let filtered = filterProductsByPrice(context.products, priceConstraint)
            // For superlatives: sort by price and take the first result
            if (priceConstraint.type === 'superlative' && filtered.length > 1) {
              const sorted = [...filtered].sort((a, b) => a.price - b.price)
              filtered = [sorted[0]]
            }
            return buildFilteredProductsResponse(filtered, priceConstraint)
          }
          // No price constraint detected — fall through to generic
          break
        }

        case 'CALCULATION': {
          // For now, show product price. Quantity display is informational;
          // the template layer shows "X item(s) would be ₦Y".
          if (context.products.length > 0) {
            const quantity = detectQuantity(message)
            if (quantity && context.products.length === 1) {
              return buildCalculationResponse([{ product: context.products[0], quantity }])
            }
            // Multiple products or no quantity — fall through to price response
          }
          break
        }

        case 'AMBIGUOUS':
          return buildAmbiguousProductClarification()

        case 'SPECIFIC_LOOKUP':
        default:
          // Fall through to existing intent-based dispatch
          break
      }
    }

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

function filterProductsByPrice<T extends { price: number }>(
  products: T[],
  constraint: { type: string; value?: number },
): T[] {
  switch (constraint.type) {
    case 'under':
      return products.filter((p) => p.price < (constraint.value ?? Infinity))
    case 'over':
      return products.filter((p) => p.price > (constraint.value ?? 0))
    case 'exact':
      return products.filter((p) => p.price === constraint.value)
    case 'superlative':
      return products
    default:
      return products
  }
}

export async function runDeterministicEngine(
  admin: Supabase,
  businessId: string,
  conversationId: string,
  customerId: string | null,
  message: string
): Promise<DeterministicResponse & { productSubIntent?: import('@/lib/retrieval/product-subintent').ProductSubIntent }> {
  const intent = classifyQuery(message)

  if (intent === 'GREETING') {
    const { data } = await admin
      .from('businesses')
      .select('name')
      .eq('id', businessId)
      .maybeSingle()
    return respondDeterministically(admin, {
      businessId,
      conversationId,
      customerId,
      message,
      intent,
      context: {
        businessId,
        businessName: data?.name ?? '',
        businessSlug: null,
        businessDescription: null,
        query: message,
        intent,
        currentTimeIso: new Date().toISOString(),
        timezone: null,
        profile: null,
        hours: [],
        isOpenNow: null,
        delivery: null,
        deliveryZones: [],
        payment: null,
        faqs: [],
        policies: [],
        knowledge: [],
        products: [],
        orders: [],
        customer: null,
        recommendations: [],
        customerIntelligence: null,
        topicRules: [],
        scopeGuard: null,
        provenance: [],
      },
      productSubIntent: undefined,
    }).then((result) => ({ ...result, productSubIntent: undefined }))
  }

  const context = await retrieveBusinessContext({
    supabase: admin,
    businessId,
    query: message,
    customerId,
    includeOptionalAiConfig: false,
  })

  const productSubIntent = context.productSubIntent

  return {
    ...await respondDeterministically(admin, {
      businessId,
      conversationId,
      customerId,
      message,
      intent,
      context,
      productSubIntent,
    }),
    productSubIntent,
  }
}

