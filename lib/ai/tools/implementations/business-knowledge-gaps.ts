/**
 * Tool: get_business_knowledge_gaps
 *
 * Analyzes the business's current knowledge state and identifies what information
 * is missing that would make QOTAN more helpful. This is the core tool that
 * answers "what should I update?" — it reasons from actual business state,
 * not hard-coded responses.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'

async function execute(ctx: ToolContext, _params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx

  const [profileRes, hoursRes, deliveryRes, paymentRes, productsRes, policiesRes, faqsRes, knowledgeRes] =
    await Promise.all([
      supabase.from('business_profiles').select('name, description, address, city, phone, email').eq('business_id', businessId).maybeSingle(),
      supabase.from('business_hours').select('day_of_week, is_closed').eq('business_id', businessId),
      supabase.from('business_delivery').select('delivery_available, delivery_fee').eq('business_id', businessId).maybeSingle(),
      supabase.from('business_payment_info').select('accepted_methods').eq('business_id', businessId).maybeSingle(),
      supabase.from('products').select('id, name, description, price').eq('business_id', businessId).eq('status', 'active'),
      supabase.from('business_policies').select('id').eq('business_id', businessId),
      supabase.from('business_faqs').select('id').eq('business_id', businessId),
      supabase.from('knowledge_documents').select('id').eq('business_id', businessId),
    ])

  const profile = profileRes.data
  const hours = hoursRes.data ?? []
  const delivery = deliveryRes.data
  const payment = paymentRes.data
  const products = productsRes.data ?? []
  const policies = policiesRes.data ?? []
  const faqs = faqsRes.data ?? []
  const knowledge = knowledgeRes.data ?? []

  const known: string[] = []
  const missing: string[] = []
  const recommendations: Array<{ area: string; priority: number; suggestion: string }> = []

  // Business identity
  if (profile?.name) {
    known.push(`Business name: ${profile.name}`)
  } else {
    missing.push('Business name')
    recommendations.push({ area: 'profile', priority: 8, suggestion: 'Set your business name so customers know who they are talking to.' })
  }
  if (profile?.description) {
    known.push(`Business description: ${profile.description}`)
  } else {
    missing.push('Business description')
    recommendations.push({ area: 'profile', priority: 5, suggestion: 'Add a short description of what your business does.' })
  }
  if (profile?.address || profile?.city) {
    known.push(`Location: ${[profile?.address, profile?.city].filter(Boolean).join(', ')}`)
  } else {
    missing.push('Business address/location')
    recommendations.push({ area: 'location', priority: 7, suggestion: 'Add your business address so I can tell customers where you are located.' })
  }
  if (profile?.phone || profile?.email) {
    known.push(`Contact: ${[profile?.phone, profile?.email].filter(Boolean).join(', ')}`)
  } else {
    missing.push('Contact information')
    recommendations.push({ area: 'contact', priority: 6, suggestion: 'Add a phone number or email so customers can reach you.' })
  }

  // Products
  if (products.length > 0) {
    known.push(`${products.length} product(s) in catalog`)
    const productsWithoutDesc = products.filter((p) => !p.description)
    if (productsWithoutDesc.length > 0) {
      missing.push(`Descriptions for ${productsWithoutDesc.length} product(s)`)
      recommendations.push({ area: 'products', priority: 6, suggestion: 'Add descriptions to your products so customers know what they are buying.' })
    }
  } else {
    missing.push('Products')
    recommendations.push({ area: 'products', priority: 10, suggestion: 'Add your products with names and prices — this is the most important information for me to help customers.' })
  }

  // Hours
  if (hours.length > 0) {
    const openDays = hours.filter((h) => !h.is_closed)
    known.push(`Opening hours configured for ${openDays.length} day(s)`)
  } else {
    missing.push('Opening hours')
    recommendations.push({ area: 'hours', priority: 9, suggestion: 'Tell me your opening hours (e.g. "We are open Monday to Saturday from 9am to 7pm") so I can answer "when are you open?" questions.' })
  }

  // Delivery
  if (delivery?.delivery_available !== undefined || deliveryRes.data) {
    known.push(`Delivery info configured (fee: ${delivery?.delivery_fee ?? 'not set'})`)
  } else {
    missing.push('Delivery information')
    recommendations.push({ area: 'delivery', priority: 8, suggestion: 'Add your delivery areas and fees (e.g. "We deliver around Ikeja for ₦1,500") so I can answer delivery questions.' })
  }

  // Payment
  if (payment?.accepted_methods && payment.accepted_methods.length > 0) {
    known.push(`Payment methods: ${payment.accepted_methods.join(', ')}`)
  } else {
    missing.push('Payment methods')
    recommendations.push({ area: 'payment', priority: 7, suggestion: 'Tell me your accepted payment methods (e.g. "We accept bank transfer and cash") so I can guide customers on payment.' })
  }

  // Policies
  if (policies.length > 0) {
    known.push(`${policies.length} policy/policies`)
  } else {
    missing.push('Business policies')
    recommendations.push({ area: 'policies', priority: 5, suggestion: 'Add return/refund policies so I can answer policy questions accurately.' })
  }

  // FAQs
  if (faqs.length > 0) {
    known.push(`${faqs.length} FAQ(s)`)
  } else {
    missing.push('FAQs')
    recommendations.push({ area: 'faqs', priority: 4, suggestion: 'Add frequently asked questions and answers for common customer inquiries.' })
  }

  if (knowledge.length > 0) {
    known.push(`${knowledge.length} knowledge document(s)`)
  }

  // Sort recommendations by priority (highest first)
  recommendations.sort((a, b) => b.priority - a.priority)

  return {
    success: true,
    data: {
      businessName: profile?.name || 'your business',
      known,
      missing,
      recommendations,
      completenessScore: Math.round((known.length / Math.max(known.length + missing.length, 1)) * 100),
    },
  }
}

export const getBusinessKnowledgeGaps: ToolDefinition = {
  name: 'get_business_knowledge_gaps',
  description: 'Analyzes what business information is available and what is missing. Use this when the business owner asks what they should update, what information would make you more useful, or when they want to know what is incomplete about their business setup.',
  category: 'business',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
  execute,
}
