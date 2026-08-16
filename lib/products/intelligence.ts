/**
 * Product intelligence helpers (Phase 6).
 *
 * Deterministic, tenant-safe composition of the Phase 6 model into derived
 * DTOs: effective prices (variant fallback), cost/margin and variant-aware
 * stock. Purely derived data — nothing here mutates canonical tables.
 *
 * Cost price is business-sensitive: these DTOs are for the dashboard and
 * business-facing API only, never for customer-facing AI context.
 */

import { deriveMargin, effectiveVariantPrice, type Margin } from './margin'

export interface ProductCostView {
  costPrice: number | null
  margin: Margin
}

export interface ProductIntelligenceView extends ProductCostView {
  variantCount: number
  hasVariants: boolean
  totalStock: number
  variantStock: Record<string, number>
}

export interface VariantCostView {
  id: string
  sku: string | null
  name: string | null
  price: number | null
  effectivePrice: number
  costPrice: number | null
  margin: Margin
  options: Record<string, string>
  status: string
  quantity: number | null
}

export function buildProductCostView(product: {
  price: number
  cost_price: number | null | undefined
}): ProductCostView {
  const cost = product.cost_price === undefined ? null : product.cost_price
  return { costPrice: cost, margin: deriveMargin(cost, product.price) }
}

export function buildProductIntelligenceView(
  product: { price: number; cost_price: number | null | undefined },
  variants: { id: string; quantity: number | null | undefined }[],
): ProductIntelligenceView {
  const costView = buildProductCostView(product)
  const totalStock = variants.reduce((sum, variant) => sum + (variant.quantity ?? 0), 0)
  const variantStock: Record<string, number> = {}
  for (const variant of variants) {
    variantStock[variant.id] = variant.quantity ?? 0
  }
  return {
    ...costView,
    variantCount: variants.length,
    hasVariants: variants.length > 0,
    totalStock,
    variantStock,
  }
}

export function buildVariantCostView(
  variant: {
    id: string
    sku: string | null
    name: string | null
    price: number | null
    cost_price: number | null | undefined
    options: Record<string, string> | null | undefined
    status: string
    quantity?: number | null
  },
  parentPrice: number,
): VariantCostView {
  const effectivePrice = effectiveVariantPrice(variant, parentPrice)
  const cost = variant.cost_price === undefined ? null : variant.cost_price
  return {
    id: variant.id,
    sku: variant.sku,
    name: variant.name,
    price: variant.price,
    effectivePrice,
    costPrice: cost,
    margin: deriveMargin(cost, effectivePrice),
    options: variant.options ?? {},
    status: variant.status,
    quantity: variant.quantity ?? null,
  }
}
