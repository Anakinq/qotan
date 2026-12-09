import { NextResponse } from 'next/server'
import { z } from 'zod'

import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import {
  classifyProductImportRows,
  MAX_PRODUCT_CSV_BYTES,
  parseProductCsv,
  ProductCsvImportError,
  type ExistingProductRecord,
} from '@/lib/products/csv-import'
import { logger } from '@/lib/logger'

const requestSchema = z.object({
  action: z.enum(['preview', 'confirm']),
  csv: z.string().min(1),
  confirmed: z.boolean().optional(),
})

class RequestBodyTooLargeError extends Error {}
class InvalidUtf8Error extends Error {}

const MAX_IMPORT_REQUEST_BYTES = MAX_PRODUCT_CSV_BYTES * 6 + 16_384

async function readJsonBody(request: Request): Promise<unknown> {
  const contentLength = Number(request.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_REQUEST_BYTES) {
    throw new RequestBodyTooLargeError()
  }

  const reader = request.body?.getReader()
  if (!reader) throw new Error('Request body is required.')

  const chunks: Uint8Array[] = []
  let totalBytes = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    totalBytes += value.byteLength
    if (totalBytes > MAX_IMPORT_REQUEST_BYTES) {
      await reader.cancel()
      throw new RequestBodyTooLargeError()
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new InvalidUtf8Error()
  }
  return JSON.parse(text)
}

async function loadExistingProducts(
  businessId: string,
  products: NonNullable<ReturnType<typeof parseProductCsv>[number]['product']>[],
) {
  const supabase = await createServerSupabaseClient()
  const skus = [...new Set(products.map((product) => product.sku).filter((sku): sku is string => Boolean(sku)))]
  const namesWithoutSku = [...new Set(products.filter((product) => !product.sku).map((product) => product.name))]
  const existing: ExistingProductRecord[] = []

  if (skus.length > 0) {
    const { data, error } = await supabase
      .from('products')
      .select('name, description, sku, price, currency')
      .eq('business_id', businessId)
      .in('sku', skus)
    if (error) throw error
    existing.push(...((data ?? []) as ExistingProductRecord[]))
  }

  if (namesWithoutSku.length > 0) {
    const { data, error } = await supabase
      .from('products')
      .select('name, description, sku, price, currency')
      .eq('business_id', businessId)
      .in('name', namesWithoutSku)
    if (error) throw error
    existing.push(...((data ?? []) as ExistingProductRecord[]))
  }

  return existing
}

export async function POST(request: Request) {
  const businessId = new URL(request.url).searchParams.get('businessId')
  if (!businessId) {
    return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
  }

  const auth = await requireBusinessAccess(businessId)
  if (!isProtectedContext(auth)) return auth

  try {
    const body = await readJsonBody(request)
    const parsedRequest = requestSchema.safeParse(body)
    if (!parsedRequest.success) {
      return NextResponse.json({ error: 'Invalid import request', details: parsedRequest.error.flatten() }, { status: 400 })
    }
    if (parsedRequest.data.action === 'confirm' && parsedRequest.data.confirmed !== true) {
      return NextResponse.json({ error: 'Explicit confirmation is required before importing.' }, { status: 400 })
    }

    const rows = parseProductCsv(parsedRequest.data.csv)
    const existing = await loadExistingProducts(
      businessId,
      rows.flatMap((row) => (row.product ? [row.product] : [])),
    )
    const preview = classifyProductImportRows(rows, existing)
    const summary = {
      total: preview.length,
      ready: preview.filter((row) => row.status === 'ready').length,
      duplicates: preview.filter((row) => row.status === 'duplicate').length,
      invalid: preview.filter((row) => row.status === 'invalid').length,
    }

    if (parsedRequest.data.action === 'preview') {
      return NextResponse.json({ ok: true, rows: preview, summary })
    }

    const newProducts = preview
      .filter((row) => row.status === 'ready' && row.product)
      .map((row) => ({
        business_id: businessId,
        name: row.product!.name,
        description: row.product!.description ?? null,
        sku: row.product!.sku ?? null,
        price: row.product!.price,
        currency: row.product!.currency,
        images: [],
        status: 'active',
        availability: 'available',
      }))

    if (newProducts.length === 0) {
      return NextResponse.json({ ok: true, created: 0, duplicates: summary.duplicates, invalid: summary.invalid })
    }

    const supabase = await createServerSupabaseClient()
    const { data: inserted, error } = await supabase
      .from('products')
      .insert(newProducts)
      .select('id, name, sku, price, currency')

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'The catalog changed during import. Preview the CSV again before confirming.' },
          { status: 409 },
        )
      }
      logger.error('Product CSV import failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to import products' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'products.csv_imported',
        tableName: 'products',
        newData: { created: inserted?.length ?? 0, skippedDuplicates: summary.duplicates, invalidRows: summary.invalid },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({
      ok: true,
      created: inserted?.length ?? 0,
      duplicates: summary.duplicates,
      invalid: summary.invalid,
    })
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: 'CSV request exceeds the maximum allowed size.' }, { status: 413 })
    }
    if (error instanceof ProductCsvImportError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 })
    }
    if (error instanceof InvalidUtf8Error) {
      return NextResponse.json({ error: 'Request body must be valid UTF-8.' }, { status: 400 })
    }
    logger.error('Product CSV import request failed', {
      businessId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return NextResponse.json({ error: 'Unable to process product import' }, { status: 500 })
  }
}
