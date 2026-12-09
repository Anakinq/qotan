/**
 * Tool: list_products / search_products
 *
 * Retrieves products from the business catalog. Supports listing all active
 * products or searching by name/description.
 */

import type { ToolDefinition, ToolContext, ToolResult } from '../types'
import { searchProducts } from '@/lib/retrieval/sources'

async function executeList(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx
  const limit = Math.min(Number(params.limit) || 20, 50)

  const { data } = await supabase
    .from('products')
    .select('id, name, description, sku, price, currency, status, availability')
    .eq('business_id', businessId)
    .eq('status', 'active')
    .order('name')
    .limit(limit)

  const products = (data ?? []).map((p) => ({
    name: p.name,
    description: p.description,
    sku: p.sku,
    price: p.price,
    currency: p.currency,
    available: p.availability === 'available',
  }))

  return { success: true, data: { products, count: products.length } }
}

async function executeSearch(ctx: ToolContext, params: Record<string, unknown>): Promise<ToolResult> {
  const { supabase, businessId } = ctx
  const query = String(params.query || '')
  if (!query.trim()) {
    return { success: true, data: { products: [], count: 0 } }
  }

  const result = await searchProducts(supabase, businessId, query, 10)

  const products = result.products.map((p) => ({
    name: p.name,
    description: p.description,
    sku: p.sku,
    price: p.price,
    currency: p.currency,
    available: p.availability === 'available',
    stock: p.stock.verified ? p.stock.state : 'unknown',
    stockQuantity: p.stock.quantity,
  }))

  return { success: true, data: { products, count: products.length } }
}

export const listProducts: ToolDefinition = {
  name: 'list_products',
  description: 'Lists all active products in the business catalog with their names, prices, and availability. Use when the customer asks what products are available or wants to see the catalog.',
  category: 'products',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      limit: { type: 'number', description: 'Maximum number of products to return (default 20, max 50)' },
    },
    required: [],
  },
  execute: executeList,
}

export const searchProductsTool: ToolDefinition = {
  name: 'search_products',
  description: 'Searches for products by name, description, or SKU. Use when the customer asks about a specific product by name.',
  category: 'products',
  requiresManager: false,
  parameterSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The product name, keyword, or description to search for' },
    },
    required: ['query'],
  },
  execute: executeSearch,
}
