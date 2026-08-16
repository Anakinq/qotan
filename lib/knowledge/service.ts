/**
 * Qotan Knowledge Service — the clean internal interface a future AI layer can
 * use to answer business questions. THIS IS NOT THE AI. It is the reliable,
 * authorization-enforcing data layer beneath it.
 *
 * SOURCE OF TRUTH RULES (enforced by construction, not by prompting):
 *
 *   CURRENT PRODUCT PRICE     -> getProducts() reads products (never documents)
 *   CURRENT INVENTORY         -> getInventory() reads inventory (live quantity)
 *   ORDER STATUS              -> getOrder() reads orders
 *   CUSTOMER ORDER HISTORY    -> getOrder()/orders + order_items
 *   BUSINESS HOURS            -> getBusinessHours()/isBusinessOpen() reads business_hours
 *   DELIVERY FEES             -> getDeliveryInformation() reads business_delivery/zones
 *   REFUND POLICY             -> getBusinessPolicies() returns the ACTIVE policy
 *   GENERAL COMPANY INFO      -> getBusinessProfile()/knowledge search
 *
 * Every method requires an authenticated session AND business membership, so a
 * caller can never reach another tenant's data.
 */

import { createServerSupabaseClient, getCurrentUser } from '@/lib/auth/supabase-server'
import { ensureBusinessAccess } from '@/lib/auth/tenant'
import { searchBusinessKnowledge as runKnowledgeSearch } from '@/lib/knowledge/search'
import type {
  BusinessDelivery,
  BusinessDeliveryZone,
  BusinessFaq,
  BusinessHours,
  BusinessOpenStatus,
  BusinessPaymentInfo,
  BusinessPolicy,
  BusinessProfile,
  Customer,
  Inventory,
  KnowledgeSearchResult,
  Order,
  OrderItem,
  Product,
} from '@/lib/types/database'

export class KnowledgeAccessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KnowledgeAccessError'
  }
}

async function requireAccess(businessId: string): Promise<string> {
  const user = await getCurrentUser()
  if (!user) {
    throw new KnowledgeAccessError('Authentication required')
  }
  await ensureBusinessAccess(user.id, businessId)
  return user.id
}

async function client() {
  return createServerSupabaseClient()
}

export interface BusinessProfileView {
  business: {
    id: string
    name: string
    slug: string | null
    description: string | null
    logo: string | null
    status: string
  } | null
  profile: BusinessProfile | null
}

export async function getBusinessProfile(businessId: string): Promise<BusinessProfileView> {
  const supabase = await client()
  await requireAccess(businessId)

  const [businessRes, profileRes] = await Promise.all([
    supabase
      .from('businesses')
      .select('id, name, slug, description, logo, status')
      .eq('id', businessId)
      .single(),
    supabase.from('business_profiles').select('*').eq('business_id', businessId).maybeSingle(),
  ])

  return {
    business: businessRes.data ?? null,
    profile: profileRes.data ?? null,
  }
}

export async function getBusinessHours(businessId: string): Promise<BusinessHours[]> {
  const supabase = await client()
  await requireAccess(businessId)

  const { data } = await supabase
    .from('business_hours')
    .select('*')
    .eq('business_id', businessId)
    .order('day_of_week', { ascending: true })
    .order('open_time', { ascending: true })

  return data ?? []
}

export async function getBusinessPolicies(businessId: string, activeOnly = true): Promise<BusinessPolicy[]> {
  const supabase = await client()
  await requireAccess(businessId)

  let query = supabase.from('business_policies').select('*').eq('business_id', businessId)
  if (activeOnly) query = query.eq('is_active', true)
  const { data } = await query.order('updated_at', { ascending: false })

  return data ?? []
}

export async function getBusinessFaqs(businessId: string, activeOnly = true): Promise<BusinessFaq[]> {
  const supabase = await client()
  await requireAccess(businessId)

  let query = supabase.from('business_faqs').select('*').eq('business_id', businessId)
  if (activeOnly) query = query.eq('is_active', true)
  const { data } = await query.order('position', { ascending: true })

  return data ?? []
}

export interface DeliveryInformation {
  delivery: BusinessDelivery | null
  zones: BusinessDeliveryZone[]
}

export async function getDeliveryInformation(businessId: string): Promise<DeliveryInformation> {
  const supabase = await client()
  await requireAccess(businessId)

  const [deliveryRes, zonesRes] = await Promise.all([
    supabase.from('business_delivery').select('*').eq('business_id', businessId).maybeSingle(),
    supabase
      .from('business_delivery_zones')
      .select('*')
      .eq('business_id', businessId)
      .order('name', { ascending: true }),
  ])

  return { delivery: deliveryRes.data ?? null, zones: zonesRes.data ?? [] }
}

export async function getPaymentInformation(businessId: string): Promise<BusinessPaymentInfo | null> {
  const supabase = await client()
  await requireAccess(businessId)

  const { data } = await supabase
    .from('business_payment_info')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle()

  return data ?? null
}

export interface ProductWithStock {
  product: Product
  quantity: number
  stock_status: 'in_stock' | 'low_stock' | 'out_of_stock'
}

export async function getProducts(businessId: string, query?: string): Promise<ProductWithStock[]> {
  const supabase = await client()
  await requireAccess(businessId)

  let dataQuery = supabase
    .from('products')
    .select('*, inventory:product_id(quantity, low_stock_threshold)')
    .eq('business_id', businessId)
    .eq('status', 'active')
    .eq('availability', 'available')

  if (query?.trim()) {
    const pattern = `%${query.trim()}%`
    dataQuery = dataQuery.or(`name.ilike.${pattern},sku.ilike.${pattern}`)
  }

  const { data } = await dataQuery.order('name', { ascending: true }).limit(200)

  return (data ?? []).map((row) => {
    const quantity = row.inventory?.quantity ?? 0
    const threshold = row.inventory?.low_stock_threshold ?? 5
    const product: Product = {
      id: row.id,
      business_id: row.business_id,
      category_id: row.category_id,
      name: row.name,
      description: row.description,
      sku: row.sku,
      price: row.price,
      currency: row.currency,
      images: row.images,
      cost_price: row.cost_price ?? null,
      status: row.status,
      availability: row.availability,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }
    return {
      product,
      quantity,
      stock_status: quantity === 0 ? 'out_of_stock' : quantity <= threshold ? 'low_stock' : 'in_stock',
    }
  })
}

export async function getInventory(businessId: string, productId: string): Promise<Inventory | null> {
  const supabase = await client()
  await requireAccess(businessId)

  const { data } = await supabase
    .from('inventory')
    .select('*')
    .eq('business_id', businessId)
    .eq('product_id', productId)
    .maybeSingle()

  return data ?? null
}

export async function getCustomer(businessId: string, customerId: string): Promise<Customer | null> {
  const supabase = await client()
  await requireAccess(businessId)

  const { data } = await supabase
    .from('customers')
    .select('*')
    .eq('business_id', businessId)
    .eq('id', customerId)
    .maybeSingle()

  return data ?? null
}

export interface OrderWithItems extends Order {
  customer_name: string | null
  items: OrderItem[]
}

export async function getOrder(businessId: string, orderId: string): Promise<OrderWithItems | null> {
  const supabase = await client()
  await requireAccess(businessId)

  const [orderRes, itemsRes] = await Promise.all([
    supabase
      .from('orders')
      .select('*, customers:customer_id(name)')
      .eq('business_id', businessId)
      .eq('id', orderId)
      .maybeSingle(),
    supabase
      .from('order_items')
      .select('*')
      .eq('business_id', businessId)
      .eq('order_id', orderId)
      .order('created_at', { ascending: true }),
  ])

  const order = orderRes.data
  if (!order) return null

  const row = order as unknown as { customers: { name: string } | null } & Order
  const orderData: Order = {
    id: row.id,
    business_id: row.business_id,
    customer_id: row.customer_id,
    order_number: row.order_number,
    status: row.status,
    payment_status: row.payment_status,
    subtotal: row.subtotal,
    discount: row.discount,
    total: row.total,
    currency: row.currency,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }

  return {
    ...orderData,
    customer_name: row.customers?.name ?? null,
    items: itemsRes.data ?? [],
  }
}

export async function searchBusinessKnowledge(
  businessId: string,
  query: string,
  limit = 10,
): Promise<KnowledgeSearchResult[]> {
  const supabase = await client()
  await requireAccess(businessId)
  return runKnowledgeSearch(supabase, { businessId, query, limit })
}

export async function isBusinessOpen(businessId: string): Promise<BusinessOpenStatus> {
  const supabase = await client()
  await requireAccess(businessId)

  const { data, error } = await supabase.rpc('is_business_open', { p_business_id: businessId })
  if (error) {
    throw error
  }
  return (data ?? { ok: false, error: 'unknown' }) as BusinessOpenStatus
}
