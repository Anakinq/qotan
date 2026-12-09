/**
 * Tool: get_stock_status
 *
 * Returns stock/inventory information for a specific product or all products.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import { searchProducts } from '@/lib/retrieval/sources'

async function execute(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx
  const productQuery = params.product ? String(params.product) : null

  if (productQuery) {
    const result = await searchProducts(supabase, businessId, productQuery, 5)
    const products = result.products.map((p) => ({
      name: p.name,
      stock: p.stock.verified ? p.stock.state : 'unknown',
      quantity: p.stock.quantity,
      threshold: result.stockByProduct[p.id]?.low_stock_threshold,
    }))
    return { success: true, data: { products, count: products.length } }
  }

  const { data } = await supabase
    .from('inventory')
    .select('product_id, quantity, low_stock_threshold')
    .eq('business_id', businessId)

  return {
    success: true,
    data: {
      inventory: (data ?? []).map((i) => ({
        productId: i.product_id,
        quantity: i.quantity,
        lowStockThreshold: i.low_stock_threshold,
      })),
      count: (data ?? []).length,
    },
  }
}

export const getStockStatus: ToolDefinition = {
  name: 'get_stock_status',
  description: 'Returns stock/inventory status for products. Use when the customer asks about product availability, stock levels, or if something is in stock.',
  category: 'inventory',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      product: { type: 'string', description: 'Product name to check stock for' },
    },
    required: [],
  },
  execute,
}
