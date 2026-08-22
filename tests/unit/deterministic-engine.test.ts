import { describe, expect, it } from 'vitest'

import { classifyQuery } from '@/lib/retrieval/intents'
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
} from '@/lib/deterministic/templates'
import { respondDeterministically } from '@/lib/deterministic/responder'
import type { BusinessContext } from '@/lib/retrieval/types'
import type { DeterministicResponderInput } from '@/lib/deterministic/types'
import { createFakeSupabase } from '@/tests/helpers/fake-supabase-actions'

function baseContext(overrides: Partial<BusinessContext> = {}): BusinessContext {
  return {
    businessId: 'b-1',
    businessName: 'Test Business',
    businessSlug: 'test-business',
    businessDescription: 'A test business',
    query: '',
    intent: 'UNKNOWN',
    currentTimeIso: new Date().toISOString(),
    timezone: 'Africa/Lagos',
    profile: null,
    hours: [],
    isOpenNow: null,
    delivery: null,
    payment: null,
    faqs: [],
    policies: [],
    knowledge: [],
    products: [],
    orders: [],
    customer: null,
    recommendations: [],
    customerIntelligence: null,
    provenance: [],
    ...overrides,
  }
}

describe('Intent Classification', () => {
  it('classifies opening hours queries', () => {
    expect(classifyQuery('What time do you open?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('What are your opening hours?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('When do you close?')).toBe('BUSINESS_HOURS')
    expect(classifyQuery('Are you open today?')).toBe('BUSINESS_HOURS')
  })

  it('classifies location queries', () => {
    expect(classifyQuery('Where are you located?')).toBe('GENERAL_BUSINESS_INFORMATION')
    expect(classifyQuery('What is your address?')).toBe('GENERAL_BUSINESS_INFORMATION')
  })

  it('classifies product queries', () => {
    expect(classifyQuery('How much is the spicy suya?')).toBe('PRODUCT_PRICE')
    expect(classifyQuery('Is the spicy suya in stock?')).toBe('PRODUCT_AVAILABILITY')
    expect(classifyQuery('Tell me about your jollof rice')).toBe('PRODUCT_INFORMATION')
  })

  it('classifies delivery queries', () => {
    expect(classifyQuery('Do you deliver?')).toBe('DELIVERY')
    expect(classifyQuery('How much is delivery?')).toBe('DELIVERY')
    expect(classifyQuery('What is the delivery fee?')).toBe('DELIVERY')
  })

  it('classifies payment queries', () => {
    expect(classifyQuery('What payment methods do you accept?')).toBe('PAYMENT')
    expect(classifyQuery('Can I pay with card?')).toBe('PAYMENT')
  })

  it('classifies policy queries', () => {
    expect(classifyQuery('Can I return this?')).toBe('RETURN_POLICY')
    expect(classifyQuery('What is your refund policy?')).toBe('RETURN_POLICY')
  })

  it('classifies order queries', () => {
    expect(classifyQuery('Where is my order?')).toBe('ORDER_STATUS')
    expect(classifyQuery('Order status')).toBe('ORDER_STATUS')
    expect(classifyQuery('QTN-20260701-00001')).toBe('ORDER_INFORMATION')
  })

  it('classifies general business queries', () => {
    expect(classifyQuery('Tell me about your business')).toBe('GENERAL_BUSINESS_INFORMATION')
    expect(classifyQuery('Where are you located?')).toBe('GENERAL_BUSINESS_INFORMATION')
  })
})

describe('Opening Hours Template', () => {
  it('returns high confidence when hours are configured', () => {
    const hours = [
      { dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
      { dayOfWeek: 2, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
      { dayOfWeek: 3, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
      { dayOfWeek: 4, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
      { dayOfWeek: 5, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
    ]
    const result = buildOpeningHoursResponse(hours, true)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain("We're open")
    expect(result.response).toContain('Monday')
    expect(result.response).toContain('Friday')
    expect(result.response).toContain('8:00 AM')
    expect(result.response).toContain('6:00 PM')
  })

  it('returns unhandled when no hours configured', () => {
    const result = buildOpeningHoursResponse([], null)
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })

  it('includes open/closed status when available', () => {
    const hours = [
      { dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
    ]
    const resultOpen = buildOpeningHoursResponse(hours, true)
    expect(resultOpen.response).toContain('We are currently open.')
    
    const resultClosed = buildOpeningHoursResponse(hours, false)
    expect(resultClosed.response).toContain('We are currently closed.')
  })
})

describe('Business Open Status Template', () => {
  it('returns high confidence when open status is known', () => {
    const hours = [
      { dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
    ]
    const resultOpen = buildBusinessOpenStatusResponse(true, hours)
    expect(resultOpen.handled).toBe(true)
    expect(resultOpen.confidence).toBe('high')
    expect(resultOpen.response).toBe('Yes, we are open right now.')
    
    const resultClosed = buildBusinessOpenStatusResponse(false, hours)
    expect(resultClosed.handled).toBe(true)
    expect(resultClosed.response).toBe('No, we are currently closed.')
  })

  it('returns unhandled when open status is unknown', () => {
    const hours = [
      { dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
    ]
    const result = buildBusinessOpenStatusResponse(null, hours)
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})

describe('Location Template', () => {
  it('returns high confidence when address is configured', () => {
    const profile = { id: 'p-1', name: 'Test', address: '123 Main St', city: 'Lagos', state: 'Lagos', phone: null, email: null, website: null, timezone: 'Africa/Lagos', description: null }
    const result = buildLocationResponse(profile)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('123 Main St')
    expect(result.response).toContain('Lagos')
  })

  it('returns unhandled when no address configured', () => {
    const result = buildLocationResponse(null)
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})

describe('Contact Information Template', () => {
  it('returns high confidence when contact info is configured', () => {
    const profile = { id: 'p-1', name: 'Test', address: null, city: null, state: null, phone: '+2348012345678', email: 'test@example.com', website: 'https://example.com', timezone: 'Africa/Lagos', description: null }
    const result = buildContactInformationResponse(profile)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('+2348012345678')
    expect(result.response).toContain('test@example.com')
    expect(result.response).toContain('https://example.com')
  })

  it('returns unhandled when no contact info configured', () => {
    const result = buildContactInformationResponse(null)
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})

describe('Product Price Template', () => {
  it('returns high confidence when single product matches', () => {
    const products = [
      { id: 'p-1', name: 'Spicy Suya', description: null, sku: 'SUYA-01', price: 2500, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'in_stock' as const, quantity: 10, verified: true }, matchedBy: 'name' as const }
    ]
    const result = buildProductPriceResponse(products, 'How much is spicy suya?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('Spicy Suya')
    expect(result.response).toContain('₦2,500')
  })

  it('returns unhandled when no products match', () => {
    const result = buildProductPriceResponse([], 'How much is spicy suya?')
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })

  it('asks a terminal clarification when multiple products match', () => {
    const products = [
      { id: 'p-1', name: 'Spicy Suya', description: null, sku: 'SUYA-01', price: 2500, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'in_stock' as const, quantity: 10, verified: true }, matchedBy: 'name' as const },
      { id: 'p-2', name: 'Chicken Suya', description: null, sku: 'SUYA-02', price: 3000, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'in_stock' as const, quantity: 5, verified: true }, matchedBy: 'name' as const },
    ]
    const result = buildProductPriceResponse(products, 'How much is suya?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('Which one do you mean?')
    expect(result.response).toContain('Spicy Suya')
    expect(result.response).toContain('Chicken Suya')
  })
})

describe('Product Availability Template', () => {
  it('returns high confidence when product is in stock', () => {
    const products = [
      { id: 'p-1', name: 'Spicy Suya', description: null, sku: 'SUYA-01', price: 2500, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'in_stock' as const, quantity: 10, verified: true }, matchedBy: 'name' as const }
    ]
    const result = buildProductAvailabilityResponse(products, 'Do you have spicy suya?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('Spicy Suya')
    expect(result.response).toContain('in stock')
    expect(result.response).toContain('10 available')
  })

  it('returns high confidence when product is out of stock', () => {
    const products = [
      { id: 'p-1', name: 'Spicy Suya', description: null, sku: 'SUYA-01', price: 2500, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'out_of_stock' as const, quantity: 0, verified: true }, matchedBy: 'name' as const }
    ]
    const result = buildProductAvailabilityResponse(products, 'Do you have spicy suya?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('out of stock')
  })

  it('returns medium confidence when stock is unknown', () => {
    const products = [
      { id: 'p-1', name: 'Spicy Suya', description: null, sku: 'SUYA-01', price: 2500, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'unknown' as const, quantity: null, verified: false }, matchedBy: 'name' as const }
    ]
    const result = buildProductAvailabilityResponse(products, 'Do you have spicy suya?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('medium')
    expect(result.response).toContain('availability unknown')
  })
})

describe('Delivery Availability Template', () => {
  it('returns high confidence when delivery is available', () => {
    const delivery = { id: 'd-1', delivery_available: true, delivery_fee: 1000, free_delivery_threshold: null, estimated_minutes: 30, notes: null }
    const result = buildDeliveryAvailabilityResponse(delivery)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toBe('Yes, we offer delivery.')
  })

  it('returns high confidence when delivery is not available', () => {
    const delivery = { id: 'd-1', delivery_available: false, delivery_fee: 0, free_delivery_threshold: null, estimated_minutes: null, notes: null }
    const result = buildDeliveryAvailabilityResponse(delivery)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toBe('We do not currently offer delivery.')
  })
})

describe('Delivery Fee Template', () => {
  it('returns high confidence with delivery fee', () => {
    const delivery = { id: 'd-1', delivery_available: true, delivery_fee: 1000, free_delivery_threshold: 5000, estimated_minutes: 30, notes: null }
    const result = buildDeliveryFeeResponse(delivery, 'How much is delivery?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('₦1,000')
    expect(result.response).toContain('₦5,000')
  })

  it('returns high confidence with free delivery', () => {
    const delivery = { id: 'd-1', delivery_available: true, delivery_fee: 0, free_delivery_threshold: null, estimated_minutes: 30, notes: null }
    const result = buildDeliveryFeeResponse(delivery, 'How much is delivery?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toBe('Delivery is free.')
  })
})

describe('Payment Methods Template', () => {
  it('returns high confidence when payment methods are configured', () => {
    const payment = { id: 'pay-1', accepted_methods: ['bank_transfer', 'cash', 'POS'], bank_name: 'GTBank', account_name: 'Test Business', account_number: '1234567890', payment_instructions: 'Please send receipt after payment' }
    const result = buildPaymentMethodsResponse(payment)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('bank_transfer')
    expect(result.response).toContain('cash')
    expect(result.response).toContain('POS')
    expect(result.response).toContain('Please send receipt after payment')
  })

  it('returns unhandled when no payment methods configured', () => {
    const result = buildPaymentMethodsResponse(null)
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})

describe('Policy Template', () => {
  it('returns high confidence when matching policy found', () => {
    const policies = [
      { id: 'pol-1', title: 'Refund Policy', snippet: 'We offer full refunds within 7 days of purchase.' }
    ]
    const result = buildPolicyResponse(policies, 'What is your refund policy?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('Refund Policy')
    expect(result.response).toContain('full refunds within 7 days')
  })

  it('returns unhandled when no matching policy found', () => {
    const result = buildPolicyResponse([], 'What is your refund policy?')
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})

describe('FAQ Template', () => {
  it('returns high confidence when FAQ exists', () => {
    const faqs = [
      { id: 'faq-1', title: 'Parking', snippet: 'We have free parking available for customers.' }
    ]
    const result = buildFaqResponse(faqs, 'Do you have parking?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('free parking available')
  })

  it('returns unhandled when no FAQ exists', () => {
    const result = buildFaqResponse([], 'Do you have parking?')
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})

describe('Order Status Template', () => {
  it('returns high confidence when customer has orders', () => {
    const orders = [
      { id: 'o-1', orderNumber: 'QTN-20260701-00001', status: 'pending', paymentStatus: 'unpaid', total: 5000, currency: 'NGN' }
    ]
    const result = buildOrderStatusResponse(orders, 'c-1', 'Where is my order?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('QTN-20260701-00001')
    expect(result.response).toContain('pending')
    expect(result.response).toContain('₦5,000')
  })

  it('returns unhandled when customer is not verified', () => {
    const orders = [
      { id: 'o-1', orderNumber: 'QTN-20260701-00001', status: 'pending', paymentStatus: 'unpaid', total: 5000, currency: 'NGN' }
    ]
    const result = buildOrderStatusResponse(orders, null, 'Where is my order?')
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })

  it('returns high confidence when no orders found', () => {
    const result = buildOrderStatusResponse([], 'c-1', 'Where is my order?')
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain("don't see any orders")
  })
})

describe('Deterministic Responder Integration', () => {
  it('handles greetings deterministically without any retrieval', async () => {
    const admin = createFakeSupabase({ action_requests: [] })

    const input: DeterministicResponderInput = {
      businessId: 'b-1',
      conversationId: 'conv-1',
      customerId: null,
      message: 'hello',
      intent: 'GREETING',
      context: baseContext(),
    }

    const result = await respondDeterministically(admin, input)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.intent).toBe('GREETING')
    expect(result.source).toBe('greeting')
    expect(result.response).toContain('Hello')
  })

  it('builds tailored greeting responses for thanks and farewells', () => {
    const hello = buildGreetingResponse('hi', null)
    expect(hello.handled).toBe(true)
    expect(hello.response).toContain('How can I help you today?')

    const thanks = buildGreetingResponse('thanks', null)
    expect(thanks.response).toContain("You're welcome")

    const bye = buildGreetingResponse('goodbye', null)
    expect(bye.response).toContain('Goodbye')

    const named = buildGreetingResponse('hi', "Mama's Kitchen")
    expect(named.response).toContain("Mama's Kitchen")
  })

  it('handles opening hours query', async () => {
    const admin = createFakeSupabase({
      businesses: [{ id: 'b-1', name: 'Test Business', slug: null, description: null }],
      business_hours: [
        { id: 'h-1', business_id: 'b-1', day_of_week: 1, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
        { id: 'h-2', business_id: 'b-1', day_of_week: 2, open_time: '08:00', close_time: '18:00', is_closed: false, label: null },
      ],
      products: [],
      categories: [],
      business_profiles: [],
      business_delivery: [],
      business_payment_info: [],
      customers: [],
      orders: [],
      faqs: [],
      policies: [],
      knowledge_documents: [],
      action_requests: [],
    }, (name) => {
      if (name === 'is_business_open') {
        return { data: { ok: true, open: true, timezone: 'Africa/Lagos', day_of_week: 1, local_time: '10:00', day_closed: false }, error: null }
      }
      return { data: { ok: true }, error: null }
    })

    const input: DeterministicResponderInput = {
      businessId: 'b-1',
      conversationId: 'conv-1',
      customerId: null,
      message: 'What are your opening hours?',
      intent: 'BUSINESS_HOURS',
      context: baseContext({
        hours: [
          { dayOfWeek: 1, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
          { dayOfWeek: 2, openTime: '08:00', closeTime: '18:00', isClosed: false, label: null },
        ],
        isOpenNow: true,
      }),
    }

    const result = await respondDeterministically(admin, input)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain("We're open")
  })

  it('handles product price query', async () => {
    const admin = createFakeSupabase({
      businesses: [{ id: 'b-1', name: 'Test Business', slug: null, description: null }],
      business_hours: [],
      products: [
        { id: 'p-1', business_id: 'b-1', name: 'Spicy Suya', price: 2500, currency: 'NGN', status: 'active', availability: 'available', sku: 'SUYA-01', description: null, cost_price: 1500 },
      ],
      categories: [],
      business_profiles: [],
      business_delivery: [],
      business_payment_info: [],
      customers: [],
      orders: [],
      faqs: [],
      policies: [],
      knowledge_documents: [],
      action_requests: [],
    })

    const input: DeterministicResponderInput = {
      businessId: 'b-1',
      conversationId: 'conv-1',
      customerId: null,
      message: 'How much is spicy suya?',
      intent: 'PRODUCT_PRICE',
      context: baseContext({
        products: [
          { id: 'p-1', name: 'Spicy Suya', description: null, sku: 'SUYA-01', price: 2500, currency: 'NGN', availability: 'available', status: 'active', categoryName: null, stock: { state: 'in_stock', quantity: 10, verified: true }, matchedBy: 'name' }
        ],
      }),
    }

    const result = await respondDeterministically(admin, input)
    expect(result.handled).toBe(true)
    expect(result.confidence).toBe('high')
    expect(result.response).toContain('Spicy Suya')
    expect(result.response).toContain('₦2,500')
  })

  it('returns unhandled for unknown intent', async () => {
    const admin = createFakeSupabase({
      businesses: [{ id: 'b-1', name: 'Test Business', slug: null, description: null }],
      business_hours: [],
      products: [],
      categories: [],
      business_profiles: [],
      business_delivery: [],
      business_payment_info: [],
      customers: [],
      orders: [],
      faqs: [],
      policies: [],
      knowledge_documents: [],
      action_requests: [],
    })

    const input: DeterministicResponderInput = {
      businessId: 'b-1',
      conversationId: 'conv-1',
      customerId: null,
      message: 'Hello, how are you?',
      intent: 'UNKNOWN',
      context: baseContext(),
    }

    const result = await respondDeterministically(admin, input)
    expect(result.handled).toBe(false)
    expect(result.confidence).toBe('low')
  })
})
