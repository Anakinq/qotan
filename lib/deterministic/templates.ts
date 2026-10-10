import type { RetrievedProduct, RetrievedHoursDay } from '@/lib/retrieval/types'
import type { DeterministicResponse } from './types'

interface LooseProfile {
  address?: string | null
  city?: string | null
  state?: string | null
  phone?: string | null
  email?: string | null
  website?: string | null
  name?: string | null
  description?: string | null
}

interface LooseDelivery {
  delivery_available?: boolean
  delivery_fee?: number | null
  free_delivery_threshold?: number | null
  estimated_minutes?: number | null
  notes?: string | null
}

interface LoosePayment {
  accepted_methods?: string[]
  payment_instructions?: string | null
}

function formatCurrency(amount: number, currency = 'NGN'): string {
  if (currency === 'NGN') {
    return `₦${amount.toLocaleString()}`
  }
  return `${currency} ${amount.toLocaleString()}`
}

function formatHours(hours: RetrievedHoursDay[]): string {
  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  const openDays = hours.filter((h) => !h.isClosed)
  if (openDays.length === 0) {
    return 'We are currently closed.'
  }
  const groups: Record<string, { open: string; close: string; names: string[] }> = {}
  for (const day of openDays) {
    const name = dayNames[day.dayOfWeek - 1]
    const key = `${day.openTime}-${day.closeTime}`
    if (!groups[key]) groups[key] = { open: day.openTime!, close: day.closeTime!, names: [] }
    groups[key].names.push(name)
  }
  const parts: string[] = []
  for (const [, group] of Object.entries(groups)) {
    const dayNamesList = group.names.join(', ')
    parts.push(`${dayNamesList}: ${formatTime(group.open)} - ${formatTime(group.close)}`)
  }
  return `We're open ${parts.join('; ')}.`
}

function formatTime(time: string): string {
  const [hour, minute] = time.split(':')
  const h = parseInt(hour, 10)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const displayHour = h % 12 === 0 ? 12 : h % 12
  return `${displayHour}:${minute} ${ampm}`
}

export function buildOpeningHoursResponse(hours: RetrievedHoursDay[], isOpenNow: boolean | null): DeterministicResponse {
  if (hours.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_hours',
      reason: 'No business hours configured',
    }
  }
  const openText = formatHours(hours)
  const nowText = isOpenNow === true ? 'We are currently open.' : isOpenNow === false ? 'We are currently closed.' : ''
  const response = `${openText} ${nowText}`.trim()
  return {
    handled: true,
    response,
    intent: 'BUSINESS_HOURS',
    confidence: 'high',
    source: 'business_hours',
  }
}

export function buildBusinessOpenStatusResponse(isOpenNow: boolean | null, hours: RetrievedHoursDay[]): DeterministicResponse {
  if (hours.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_hours',
      reason: 'No business hours configured',
    }
  }
  if (isOpenNow === null) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_hours',
      reason: 'Unable to determine open status',
    }
  }
  const response = isOpenNow ? 'Yes, we are open right now.' : 'No, we are currently closed.'
  return {
    handled: true,
    response,
    intent: 'BUSINESS_OPEN_STATUS',
    confidence: 'high',
    source: 'business_hours',
  }
}

export function buildLocationResponse(profile: LooseProfile | null): DeterministicResponse {
  if (!profile?.address) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_profile',
      reason: 'No address configured',
    }
  }
  const parts = [profile.address, profile.city, profile.state].filter(Boolean)
  const response = `We are located at ${parts.join(', ')}.`
  return {
    handled: true,
    response,
    intent: 'LOCATION',
    confidence: 'high',
    source: 'business_profile',
  }
}

export function buildContactInformationResponse(profile: LooseProfile | null): DeterministicResponse {
  const contacts: string[] = []
  if (profile?.phone) contacts.push(`Phone: ${profile.phone}`)
  if (profile?.email) contacts.push(`Email: ${profile.email}`)
  if (profile?.website) contacts.push(`Website: ${profile.website}`)
  if (contacts.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_profile',
      reason: 'No contact information configured',
    }
  }
  return {
    handled: true,
    response: `You can reach us at: ${contacts.join('; ')}.`,
    intent: 'CONTACT_INFORMATION',
    confidence: 'high',
    source: 'business_profile',
  }
}

export function buildGreetingResponse(message: string, businessName: string | null | undefined): DeterministicResponse {
  const normalized = String(message ?? '').toLowerCase()
  const isFarewell = /\b(bye|goodbye)\b/.test(normalized)
  const isThanks = /\bthank/.test(normalized)

  let response: string
  if (isFarewell) {
    response = businessName
      ? `Thank you for visiting ${businessName}. Goodbye!`
      : 'Goodbye! Feel free to reach out anytime.'
  } else if (isThanks) {
    response = "You're welcome! Is there anything else I can help you with?"
  } else {
    response = businessName
      ? `Hello and welcome to ${businessName}! How can I help you today?`
      : 'Hello! How can I help you today?'
  }

  return {
    handled: true,
    response,
    intent: 'GREETING',
    confidence: 'high',
    source: 'greeting',
  }
}

function buildProductClarification(products: RetrievedProduct[], intent: string, source: string): DeterministicResponse {
  const names = products
    .slice(0, 3)
    .map((p) => p.name)
    .filter(Boolean)
    .join(', ')
  const suffix = products.length > 3 ? ` (and ${products.length - 3} more)` : ''
  return {
    handled: true,
    response: `I found ${products.length === 2 ? 'two products' : 'several products'} matching your question: ${names}${suffix}. Which one do you mean?`,
    intent,
    confidence: 'high',
    source,
    reason: `Ambiguous product match (${products.length} candidates) — asking customer to specify instead of guessing`,
  }
}

export function buildProductPriceResponse(products: RetrievedProduct[], query: string): DeterministicResponse {
  if (products.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'products',
      reason: 'No matching product found',
    }
  }
  if (products.length > 1) {
    return buildProductClarification(products, 'PRODUCT_PRICE', 'products')
  }
  const product = products[0]
  const response = `${product.name} costs ${formatCurrency(product.price, product.currency)}.`
  return {
    handled: true,
    response,
    intent: 'PRODUCT_PRICE',
    confidence: 'high',
    source: 'products',
  }
}

export function buildProductAvailabilityResponse(products: RetrievedProduct[], query: string): DeterministicResponse {
  if (products.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'products',
      reason: 'No matching product found',
    }
  }
  if (products.length > 1) {
    return buildProductClarification(products, 'PRODUCT_AVAILABILITY', 'products')
  }
  const product = products[0]
  const stockText = product.stock.verified
    ? product.stock.state === 'in_stock'
      ? `in stock (${product.stock.quantity} available)`
      : product.stock.state === 'low_stock'
      ? `low stock (${product.stock.quantity} left)`
      : 'out of stock'
    : 'availability unknown'
  const response = `${product.name} is ${stockText}.`
  return {
    handled: true,
    response,
    intent: 'PRODUCT_AVAILABILITY',
    confidence: product.stock.verified ? 'high' : 'medium',
    source: 'products',
  }
}

export function buildProductInformationResponse(products: RetrievedProduct[], query: string): DeterministicResponse {
  if (products.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'products',
      reason: 'No matching product found',
    }
  }
  if (products.length > 1) {
    return buildProductClarification(products, 'PRODUCT_INFORMATION', 'products')
  }
  const product = products[0]
  const parts = [product.name]
  if (product.description) parts.push(product.description)
  parts.push(`Price: ${formatCurrency(product.price, product.currency)}`)
  if (product.stock.verified) {
    parts.push(`Availability: ${product.stock.state === 'in_stock' ? 'In stock' : product.stock.state === 'low_stock' ? 'Low stock' : 'Out of stock'}`)
  }
  return {
    handled: true,
    response: parts.join('. '),
    intent: 'PRODUCT_INFORMATION',
    confidence: 'high',
    source: 'products',
  }
}

export function buildDeliveryAvailabilityResponse(delivery: LooseDelivery | null, query?: string, zones?: Array<{ name: string; is_active: boolean }>): DeterministicResponse {
  // Zone-specific query: "Do you deliver to Ikeja?"
  if (query && zones && zones.length > 0) {
    const q = query.toLowerCase()
    // Extract location after "to" if present
    const toMatch = q.match(/\bto\s+([a-z\s]+)\??$/i)
    if (toMatch) {
      const loc = toMatch[1].trim().replace(/[.?!].*/, '').trim()
      const found = zones.find((z) => z.name.toLowerCase() === loc.toLowerCase() || z.name.toLowerCase().includes(loc.toLowerCase()) || loc.toLowerCase().includes(z.name.toLowerCase()))
      if (found) {
        return { handled: true, response: `Yes, we deliver to ${found.name}.`, intent: 'DELIVERY_AVAILABILITY', confidence: 'high', source: 'business_delivery' }
      }
      // If zones exist but none match, answer no
      const activeNames = zones.map((z) => z.name).join(', ')
      return { handled: true, response: `We currently deliver to ${activeNames}. We don't deliver to ${loc.charAt(0).toUpperCase() + loc.slice(1)}.`, intent: 'DELIVERY_AVAILABILITY', confidence: 'high', source: 'business_delivery' }
    }
    // No specific location, just list zones if available
    if (/deliver to/i.test(query)) {
      // fall through to generic
    }
  }
  if (zones && zones.length > 0) {
    const names = zones.map((z) => z.name).join(', ')
    if (!delivery?.delivery_available) {
      // still list zones but note delivery available false — zones imply available
      return { handled: true, response: `We deliver to ${names}.`, intent: 'DELIVERY_AVAILABILITY', confidence: 'high', source: 'business_delivery' }
    }
    return { handled: true, response: `Yes, we deliver to ${names}.`, intent: 'DELIVERY_AVAILABILITY', confidence: 'high', source: 'business_delivery' }
  }
  if (!delivery?.delivery_available) {
    return { handled: true, response: 'We do not currently offer delivery.', intent: 'DELIVERY_AVAILABILITY', confidence: 'high', source: 'business_delivery' }
  }
  return { handled: true, response: 'Yes, we offer delivery.', intent: 'DELIVERY_AVAILABILITY', confidence: 'high', source: 'business_delivery' }
}

export function buildDeliveryFeeResponse(delivery: LooseDelivery | null, query: string): DeterministicResponse {
  if (!delivery?.delivery_available) {
    return {
      handled: true,
      response: 'We do not currently offer delivery.',
      intent: 'DELIVERY_FEE',
      confidence: 'high',
      source: 'business_delivery',
    }
  }
  const fee = delivery.delivery_fee ?? 0
  if (fee === 0 && delivery.free_delivery_threshold) {
    return {
      handled: true,
      response: `Delivery is free for orders over ${formatCurrency(delivery.free_delivery_threshold)}.`,
      intent: 'DELIVERY_FEE',
      confidence: 'high',
      source: 'business_delivery',
    }
  }
  if (fee === 0) {
    return {
      handled: true,
      response: 'Delivery is free.',
      intent: 'DELIVERY_FEE',
      confidence: 'high',
      source: 'business_delivery',
    }
  }
  const parts = [`Delivery costs ${formatCurrency(fee)}.`]
  if (delivery.free_delivery_threshold) {
    parts.push(`Free delivery on orders over ${formatCurrency(delivery.free_delivery_threshold)}.`)
  }
  if (delivery.estimated_minutes) {
    parts.push(`Estimated delivery time: ${delivery.estimated_minutes} minutes.`)
  }
  return {
    handled: true,
    response: parts.join(' '),
    intent: 'DELIVERY_FEE',
    confidence: 'high',
    source: 'business_delivery',
  }
}

export function buildDeliveryTimeResponse(delivery: LooseDelivery | null): DeterministicResponse {
  if (!delivery?.delivery_available) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_delivery',
      reason: 'Delivery not available',
    }
  }
  if (!delivery.estimated_minutes) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_delivery',
      reason: 'No delivery time estimate configured',
    }
  }
  const hours = Math.floor(delivery.estimated_minutes / 60)
  const minutes = delivery.estimated_minutes % 60
  let timeText = ''
  if (hours > 0) timeText += `${hours} hour${hours > 1 ? 's' : ''}`
  if (minutes > 0) timeText += `${hours > 0 ? ' ' : ''}${minutes} minute${minutes > 1 ? 's' : ''}`
  return {
    handled: true,
    response: `Estimated delivery time: ${timeText}.`,
    intent: 'DELIVERY',
    confidence: 'high',
    source: 'business_delivery',
  }
}

export function buildPaymentMethodsResponse(payment: LoosePayment | null): DeterministicResponse {
  if (!payment?.accepted_methods?.length) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_payment_info',
      reason: 'No payment methods configured',
    }
  }
  const methods = payment.accepted_methods.join(', ')
  const parts = [`We accept: ${methods}.`]
  if (payment.payment_instructions) {
    parts.push(payment.payment_instructions)
  }
  return {
    handled: true,
    response: parts.join(' '),
    intent: 'PAYMENT',
    confidence: 'high',
    source: 'business_payment_info',
  }
}

export function buildPolicyResponse(
  policies: Array<{ id: string; title: string; snippet: string }>,
  query: string
): DeterministicResponse {
  const intent = classifyPolicyIntent(query)
  const matches = policies.filter((p) => p.title.toLowerCase().includes(intent.toLowerCase()) || p.snippet.toLowerCase().includes(intent.toLowerCase()))
  if (matches.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_policies',
      reason: 'No matching policy found',
    }
  }
  const policy = matches[0]
  return {
    handled: true,
    response: `${policy.title}: ${policy.snippet}`,
    intent: intent.toUpperCase().replace(' ', '_'),
    confidence: 'high',
    source: 'business_policies',
  }
}

function classifyPolicyIntent(query: string): string {
  const q = query.toLowerCase()
  if (q.includes('refund') || q.includes('money back')) return 'refund'
  if (q.includes('return') || q.includes('exchange')) return 'return'
  if (q.includes('cancel')) return 'cancellation'
  if (q.includes('delivery') || q.includes('shipping')) return 'delivery'
  if (q.includes('payment')) return 'payment'
  if (q.includes('privacy')) return 'privacy'
  if (q.includes('customer service') || q.includes('support')) return 'customer_service'
  return 'policy'
}

export function buildFaqResponse(
  faqs: Array<{ id: string; title: string; snippet: string }>,
  query: string
): DeterministicResponse {
  if (faqs.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_faqs',
      reason: 'No matching FAQ found',
    }
  }
  const faq = faqs[0]
  return {
    handled: true,
    response: faq.snippet,
    intent: 'FAQ',
    confidence: 'high',
    source: 'business_faqs',
  }
}

export function buildOrderStatusResponse(
  orders: Array<{ id: string; orderNumber: string; status: string; paymentStatus: string; total: number; currency: string }>,
  customerId: string | null,
  query: string
): DeterministicResponse {
  if (!customerId) {
    return {
      handled: false,
      confidence: 'low',
      source: 'orders',
      reason: 'Customer not verified - cannot retrieve order information',
    }
  }
  if (orders.length === 0) {
    return {
      handled: true,
      response: "I don't see any orders for your account. Could you provide your order number?",
      intent: 'ORDER_STATUS',
      confidence: 'high',
      source: 'orders',
    }
  }
  const order = orders[0]
  const statusText = order.status.charAt(0).toUpperCase() + order.status.slice(1)
  const response = `Your order ${order.orderNumber} is ${statusText.toLowerCase()}. Total: ${formatCurrency(order.total, order.currency)}.`
  return {
    handled: true,
    response,
    intent: 'ORDER_STATUS',
    confidence: 'high',
    source: 'orders',
  }
}

export function buildOrderInformationResponse(
  orders: Array<{ id: string; orderNumber: string; status: string; paymentStatus: string; total: number; currency: string }>,
  customerId: string | null,
  query: string
): DeterministicResponse {
  if (!customerId) {
    return {
      handled: false,
      confidence: 'low',
      source: 'orders',
      reason: 'Customer not verified - cannot retrieve order information',
    }
  }
  if (orders.length === 0) {
    return {
      handled: true,
      response: "I don't see any orders for your account. Could you provide your order number?",
      intent: 'ORDER_INFORMATION',
      confidence: 'high',
      source: 'orders',
    }
  }
  const order = orders[0]
  const parts = [
    `Order: ${order.orderNumber}`,
    `Status: ${order.status}`,
    `Payment: ${order.paymentStatus}`,
    `Total: ${formatCurrency(order.total, order.currency)}`,
  ]
  return {
    handled: true,
    response: parts.join('. '),
    intent: 'ORDER_INFORMATION',
    confidence: 'high',
    source: 'orders',
  }
}

export function buildGeneralBusinessResponse(
  profile: LooseProfile | null,
  query: string
): DeterministicResponse {
  if (!profile) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_profile',
      reason: 'No business profile configured',
    }
  }
  const parts = []
  if (profile.name) parts.push(`We are ${profile.name}.`)
  if (profile.description) parts.push(profile.description)
  if (profile.address || profile.city) {
    const loc = [profile.address, profile.city, profile.state].filter(Boolean).join(', ')
    if (loc) parts.push(`Located at ${loc}.`)
  }
  if (profile.phone) parts.push(`Phone: ${profile.phone}`)
  if (profile.email) parts.push(`Email: ${profile.email}`)
  if (profile.website) parts.push(`Website: ${profile.website}`)
  if (parts.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'business_profile',
      reason: 'No business information available',
    }
  }
  return {
    handled: true,
    response: parts.join(' '),
    intent: 'GENERAL_BUSINESS_INFORMATION',
    confidence: 'high',
    source: 'business_profile',
  }
}

// ---------------------------------------------------------------------------
// Product sub-intent templates
// ---------------------------------------------------------------------------

export interface PriceConstraint {
  type: 'under' | 'over' | 'exact' | 'superlative'
  value?: number
}

export function buildCatalogListResponse(products: RetrievedProduct[]): DeterministicResponse {
  if (products.length === 0) {
    return {
      handled: true,
      response: 'We currently don\'t have any products listed.',
      intent: 'PRODUCT_INFORMATION',
      confidence: 'high',
      source: 'products',
    }
  }
  const items = products
    .slice(0, 15)
    .map((p) => `${p.name} (${formatCurrency(p.price, p.currency)})`)
    .join(', ')
  const suffix = products.length > 15 ? ` (and ${products.length - 15} more)` : ''
  return {
    handled: true,
    response: `You currently sell: ${items}${suffix}.`,
    intent: 'PRODUCT_INFORMATION',
    confidence: 'high',
    source: 'products',
  }
}

export function buildFilteredProductsResponse(
  products: RetrievedProduct[],
  priceConstraint: PriceConstraint,
): DeterministicResponse {
  if (products.length === 0) {
    const label =
      priceConstraint.type === 'under' ? `Under ${formatCurrency(priceConstraint.value ?? 0)}`
      : priceConstraint.type === 'over' ? `Over ${formatCurrency(priceConstraint.value ?? 0)}`
      : priceConstraint.type === 'exact' ? `At ${formatCurrency(priceConstraint.value ?? 0)}`
      : 'Matching your criteria'
    return {
      handled: true,
      response: `Nothing ${priceConstraint.type === 'under' ? 'under' : priceConstraint.type === 'over' ? 'over' : 'at'} ${formatCurrency(priceConstraint.value ?? 0)} right now.`,
      intent: 'PRODUCT_PRICE',
      confidence: 'high',
      source: 'products',
    }
  }
  const items = products
    .map((p) => `${p.name} (${formatCurrency(p.price, p.currency)})`)
    .join(', ')
  const prefix =
    priceConstraint.type === 'under' ? `Under ${formatCurrency(priceConstraint.value ?? 0)}, you have`
    : priceConstraint.type === 'over' ? `Over ${formatCurrency(priceConstraint.value ?? 0)}, you have`
    : priceConstraint.type === 'exact' ? `At ${formatCurrency(priceConstraint.value ?? 0)}`
    : 'Matching your criteria'
  return {
    handled: true,
    response: `${prefix}: ${items}.`,
    intent: 'PRODUCT_PRICE',
    confidence: 'high',
    source: 'products',
  }
}

export function buildCalculationResponse(
  items: Array<{ product: RetrievedProduct; quantity: number }>,
): DeterministicResponse {
  if (items.length === 0) {
    return {
      handled: false,
      confidence: 'low',
      source: 'products',
      reason: 'No products to calculate',
    }
  }
  const lines = items.map((item) => {
    const total = item.product.price * item.quantity
    return `${item.quantity} ${item.product.name.toLowerCase()}${item.quantity > 1 ? 's' : ''} would be ${formatCurrency(total, item.product.currency)}`
  })
  const totalAll = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0)
  const currency = items[0].product.currency
  const response = items.length === 1
    ? `${lines[0]}.`
    : `${lines.join(', ')} — total: ${formatCurrency(totalAll, currency)}.`
  return {
    handled: true,
    response,
    intent: 'PRODUCT_PRICE',
    confidence: 'high',
    source: 'products',
  }
}

export function buildAmbiguousProductClarification(): DeterministicResponse {
  return {
    handled: true,
    response: 'Could you tell me what you\'re looking for? I can list what we sell, or help with something specific.',
    intent: 'PRODUCT_INFORMATION',
    confidence: 'medium',
    source: 'products',
    reason: 'Ambiguous product intent — no product term, no domain term',
  }
}