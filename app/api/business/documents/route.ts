import { randomUUID } from 'node:crypto'

import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { documentListQuerySchema } from '@/lib/validation/schemas'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { ALLOWED_DOCUMENT_MIME_TYPES, MAX_FILE_SIZE, chunkText, detectMimeType, extractText, normalizeExtractedText, sanitizeFileName } from '@/lib/knowledge/extract'
import { logger } from '@/lib/logger'

const DOCUMENTS_BUCKET = 'business-documents'

export async function GET(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const query = documentListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))

    if (!query.success) {
      return NextResponse.json({ error: 'Invalid query parameters', details: query.error.flatten() }, { status: 400 })
    }

    const { status, page, pageSize } = query.data

    const supabase = await createServerSupabaseClient()

    const base = supabase.from('knowledge_documents').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
    if (status) base.eq('status', status)

    const { count, error: countError } = await base

    if (countError) {
      logger.error('Document count failed', { businessId, error: countError.message })
      return NextResponse.json({ error: 'Unable to fetch documents' }, { status: 500 })
    }

    let dataQuery = supabase
      .from('knowledge_documents')
      .select('*')
      .eq('business_id', businessId)

    if (status) dataQuery = dataQuery.eq('status', status)

    const offset = (page - 1) * pageSize
    const { data, error } = await dataQuery.order('created_at', { ascending: false }).range(offset, offset + pageSize - 1)

    if (error) {
      logger.error('Document list failed', { businessId, error: error.message })
      return NextResponse.json({ error: 'Unable to fetch documents' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: data ?? [], total: count ?? 0, page, pageSize })
  } catch (err) {
    logger.error('Get documents error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch documents' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return NextResponse.json({ error: 'Invalid multipart form data' }, { status: 400 })
    }

    const file = form.get('file')

    if (!(file instanceof File) || !file.name) {
      return NextResponse.json({ error: 'A file is required' }, { status: 400 })
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'File is empty' }, { status: 400 })
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: `File exceeds the ${Math.round(MAX_FILE_SIZE / 1024 / 1024)} MB limit` }, { status: 413 })
    }

    const mimeType = detectMimeType(file.name, file.type)

    if (!mimeType || !ALLOWED_DOCUMENT_MIME_TYPES.has(mimeType)) {
      return NextResponse.json({ error: 'File type is not supported' }, { status: 415 })
    }

    const fileName = sanitizeFileName(file.name)
    const rawTitle = form.get('title')
    const title = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : null
    const storagePath = `${businessId}/${randomUUID()}-${fileName}`
    const buffer = new Uint8Array(await file.arrayBuffer())

    const admin = createAdminSupabaseClient()

    const { error: uploadError } = await admin.storage.from(DOCUMENTS_BUCKET).upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,
    })

    if (uploadError) {
      logger.error('Document storage upload failed', { businessId, error: uploadError.message })
      return NextResponse.json({ error: 'Unable to store document' }, { status: 500 })
    }

    const { data: document, error: insertError } = await admin
      .from('knowledge_documents')
      .insert({
        business_id: businessId,
        file_name: fileName,
        storage_path: storagePath,
        mime_type: mimeType,
        size_bytes: file.size,
        status: 'processing',
        title,
      })
      .select('*')
      .single()

    if (insertError || !document) {
      logger.error('Document metadata insert failed', { businessId, error: insertError?.message })
      await admin.storage.from(DOCUMENTS_BUCKET).remove([storagePath])
      return NextResponse.json({ error: 'Unable to record document' }, { status: 500 })
    }

    const extraction = extractText(buffer, mimeType)
    const normalized = normalizeExtractedText(extraction.text)
    const chunks = normalized && extraction.ok ? chunkText(normalized) : []

    if (!extraction.ok || normalized.length === 0) {
      await admin
        .from('knowledge_documents')
        .update({ status: 'failed', status_message: extraction.error ?? 'No readable text found in document' })
        .eq('id', document.id)

      await writeAuditLog(
        {
          userId: auth.userId,
          businessId,
          action: 'knowledge.documents.failed',
          tableName: 'knowledge_documents',
          recordId: document.id,
          newData: { file_name: document.file_name, status_message: extraction.error ?? 'No readable text found in document' },
        },
        auditContextFromRequest(request),
      )

      return NextResponse.json({ ok: true, message: 'Document stored but extraction failed', data: { ...document, status: 'failed' as const } }, { status: 201 })
    }

    const chunkRows = chunks.map((chunk, index) => ({
      business_id: businessId,
      document_id: document.id,
      chunk_index: index,
      content: chunk.content,
      source_title: title ?? fileName,
      source_location: null,
    }))

    if (chunkRows.length > 0) {
      const { error: chunkError } = await admin.from('knowledge_chunks').insert(chunkRows)

      if (chunkError) {
        logger.error('Knowledge chunk insert failed', { businessId, documentId: document.id, error: chunkError.message })
        await admin
          .from('knowledge_documents')
          .update({ status: 'failed', status_message: 'Document stored but indexing failed' })
          .eq('id', document.id)
        return NextResponse.json({ ok: true, message: 'Document stored but indexing failed', data: { ...document, status: 'failed' as const } }, { status: 201 })
      }
    }

    const { data: readyDocument, error: readyError } = await admin
      .from('knowledge_documents')
      .update({ status: 'ready', chunk_count: chunkRows.length, extracted_at: new Date().toISOString() })
      .eq('id', document.id)
      .select('*')
      .single()

    if (readyError || !readyDocument) {
      logger.error('Document status update failed', { businessId, documentId: document.id, error: readyError?.message })
      return NextResponse.json({ error: 'Unable to finalize document' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.documents.uploaded',
        tableName: 'knowledge_documents',
        recordId: readyDocument.id,
        newData: { file_name: readyDocument.file_name, mime_type: readyDocument.mime_type, size_bytes: readyDocument.size_bytes, chunk_count: readyDocument.chunk_count },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Document uploaded and indexed', data: readyDocument }, { status: 201 })
  } catch (err) {
    logger.error('Upload document error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to upload document' }, { status: 500 })
  }
}
