import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { isProtectedContext, requireBusinessAccess } from '@/lib/auth/route-protection'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

const PAGE_SIZE = 1000

interface RouteParams {
  params: Promise<{ businessId: string }>
}

const BUSINESS_TABLES = [
  ['business_members', 'id, business_id, user_id, role, status, created_at, updated_at'],
  ['categories', 'id, business_id, name, description, status, created_at, updated_at'],
  ['products', 'id, business_id, category_id, name, description, sku, price, currency, status, availability, created_at, updated_at'],
  ['inventory', 'id, business_id, product_id, quantity, low_stock_threshold, updated_at'],
  ['inventory_movements', 'id, business_id, product_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor, created_at'],
  ['customers', 'id, business_id, name, phone, email, address, notes, status, created_at, updated_at'],
  ['orders', 'id, business_id, customer_id, order_number, status, payment_status, subtotal, discount, total, currency, notes, created_at, updated_at'],
  ['order_items', 'id, business_id, order_id, product_id, product_name, unit_price, quantity, subtotal'],
  ['payments', 'id, business_id, order_id, amount, currency, status, paid_at, created_at, updated_at'],
  ['business_profiles', 'id, business_id, phone, email, address, city, state, country, timezone, currency, industry, support_email, support_phone, created_at, updated_at'],
  ['business_hours', 'id, business_id, day_of_week, open_time, close_time, is_closed, label, created_at, updated_at'],
  ['business_delivery', 'id, business_id, delivery_available, delivery_fee, free_delivery_threshold, estimated_minutes, notes, created_at, updated_at'],
  ['business_delivery_zones', 'id, business_id, name, fee, free_delivery_threshold, estimated_minutes, is_active, created_at, updated_at'],
  ['business_policies', 'id, business_id, type, title, content, is_active, created_at, updated_at'],
  ['business_faqs', 'id, business_id, question, answer, category, is_active, position, created_at, updated_at'],
  ['product_variants', 'id, business_id, product_id, sku, name, price, cost_price, options, status, created_at, updated_at'],
  ['product_attributes', 'id, business_id, product_id, variant_id, name, value, created_at, updated_at'],
  ['product_media', 'id, business_id, product_id, variant_id, media_type, alt_text, position, is_primary, created_at, updated_at'],
] as const

async function readBusinessRows(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  businessId: string,
  table: string,
  columns: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .eq('business_id', businessId)
      .range(offset, offset + PAGE_SIZE - 1)

    if (error) {
      throw new Error(`Unable to export ${table}: ${error.message}`)
    }

    const page = (data ?? []) as unknown as Record<string, unknown>[]
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
  }

  return rows
}

export async function GET(request: Request, context: RouteParams) {
  try {
    const { businessId } = await context.params
    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) return auth
    if (auth.role !== 'owner') {
      return NextResponse.json({ error: 'Only the business owner can export workspace data' }, { status: 403 })
    }

    const supabase = await createServerSupabaseClient()
    const { data: business, error } = await supabase
      .from('businesses')
      .select('id, name, slug, description, status, owner_id, created_at, updated_at')
      .eq('id', businessId)
      .maybeSingle()

    if (error) throw error
    if (!business) return NextResponse.json({ error: 'Business not found' }, { status: 404 })

    const tables = await Promise.all(
      BUSINESS_TABLES.map(async ([table, columns]) => [
        table,
        await readBusinessRows(supabase, businessId, table, columns),
      ] as const),
    )

    const data = Object.fromEntries(tables)
    const exportedAt = new Date().toISOString()

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'business.data_exported',
        tableName: 'businesses',
        recordId: businessId,
      },
      auditContextFromRequest(request),
    )

    return new NextResponse(JSON.stringify({
      format: 'qotan-business-export-v1',
      exported_at: exportedAt,
      business,
      data,
      exclusions: [
        'Authentication credentials, provider secrets, channel and connector configurations',
        'Conversation transcripts and arbitrary uploaded document contents',
        'Platform billing records and audit/legal records',
        'Payment account details, logos, and external media or profile URLs',
      ],
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="qotan-business-export-${businessId}.json"`,
        'Cache-Control': 'private, no-store, max-age=0',
      },
    })
  } catch (err) {
    logger.error('Business data export failed', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to export business data' }, { status: 500 })
  }
}
