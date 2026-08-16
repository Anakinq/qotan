/**
 * Customer intelligence (Phase 6) — deterministic metrics derived from order
 * history.
 *
 * Canonical order rows are NEVER mutated. Everything here is a pure function
 * over fetched order data, so results are reproducible and safe to render
 * anywhere. Cancelled orders are excluded from all metrics.
 */

/** Minimal shape of an order as consumed by the metric functions. */
export interface OrderInput {
  id: string
  status: string
  total: number
  currency: string
  created_at: string
  items: {
    product_id: string | null
    product_name: string
    quantity: number
  }[]
}

export interface CustomerIntelligenceMetrics {
  customerId: string | null
  orderCount: number
  totalSpend: number
  averageOrderValue: number | null
  firstPurchaseAt: string | null
  lastPurchaseAt: string | null
  daysSinceFirstPurchase: number | null
  daysSinceLastPurchase: number | null
  totalUnits: number
  distinctProducts: number
  preferredProducts: PreferredProduct[]
}

export interface PreferredProduct {
  productId: string | null
  productName: string
  quantity: number
  lastPurchasedAt: string | null
}

/** Cancelled orders are excluded from intelligence (a sale that did not happen). */
export function isCountedOrder(status: string): boolean {
  return status !== 'cancelled'
}

function daysBetween(fromIso: string, now: Date): number {
  const ms = now.getTime() - new Date(fromIso).getTime()
  if (Number.isNaN(ms) || ms < 0) return 0
  return Math.floor(ms / 86_400_000)
}

export function computeCustomerIntelligence(
  customerId: string | null,
  orders: OrderInput[],
  now: Date = new Date(),
): CustomerIntelligenceMetrics {
  const counted = orders.filter((order) => isCountedOrder(order.status))

  const orderCount = counted.length
  const totalSpend = counted.reduce((sum, order) => sum + order.total, 0)
  const totalUnits = counted.reduce(
    (sum, order) => sum + order.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  )

  const timestamps = counted.map((order) => order.created_at).filter(Boolean).sort()
  const firstPurchaseAt = timestamps.length > 0 ? timestamps[0] : null
  const lastPurchaseAt = timestamps.length > 0 ? timestamps[timestamps.length - 1] : null

  const distinctProductIds = new Set<string>()
  const quantityByProduct = new Map<string, { productId: string | null; productName: string; quantity: number; lastPurchasedAt: string | null }>()
  for (const order of counted) {
    for (const item of order.items) {
      const key = item.product_id ?? `__name__:${item.product_name}`
      distinctProductIds.add(key)
      const entry = quantityByProduct.get(key) ?? {
        productId: item.product_id,
        productName: item.product_name,
        quantity: 0,
        lastPurchasedAt: null,
      }
      entry.quantity += item.quantity
      if (!entry.lastPurchasedAt || order.created_at > entry.lastPurchasedAt) {
        entry.lastPurchasedAt = order.created_at
      }
      quantityByProduct.set(key, entry)
    }
  }

  const preferredProducts: PreferredProduct[] = [...quantityByProduct.values()]
    .sort((a, b) => b.quantity - a.quantity)
    .map(({ productId, productName, quantity, lastPurchasedAt }) => ({
      productId,
      productName,
      quantity,
      lastPurchasedAt,
    }))

  return {
    customerId,
    orderCount,
    totalSpend,
    averageOrderValue: orderCount > 0 ? totalSpend / orderCount : null,
    firstPurchaseAt,
    lastPurchaseAt,
    daysSinceFirstPurchase: firstPurchaseAt ? daysBetween(firstPurchaseAt, now) : null,
    daysSinceLastPurchase: lastPurchaseAt ? daysBetween(lastPurchaseAt, now) : null,
    totalUnits,
    distinctProducts: distinctProductIds.size,
    preferredProducts,
  }
}

/** Products the customer has already purchased (by id or fallback name). */
export function purchasedProductKeys(metrics: CustomerIntelligenceMetrics): Set<string> {
  const keys = new Set<string>()
  for (const product of metrics.preferredProducts) {
    if (product.productId) keys.add(product.productId)
    else keys.add(`__name__:${product.productName}`)
  }
  return keys
}
