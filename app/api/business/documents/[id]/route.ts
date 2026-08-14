import { NextResponse } from 'next/server'

import { createAdminSupabaseClient, createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { requireBusinessAccess, isProtectedContext } from '@/lib/auth/route-protection'
import { auditContextFromRequest, writeAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'

const DOCUMENTS_BUCKET = 'business-documents'
const SIGNED_URL_EXPIRY = 300 // seconds

interface RouteContext {
  params: Promise<{ id: string }>
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    const supabase = await createServerSupabaseClient()

    const { data: document, error } = await supabase
      .from('knowledge_documents')
      .select('*')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (error || !document) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }

    const admin = createAdminSupabaseClient()

    const { data: signedUrl, error: urlError } = await admin.storage
      .from(DOCUMENTS_BUCKET)
      .createSignedUrl(document.storage_path, SIGNED_URL_EXPIRY)

    if (urlError || !signedUrl) {
      logger.error('Document signed URL generation failed', { businessId, documentId: id, error: urlError?.message })
      return NextResponse.json({ error: 'Unable to generate download link' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, data: { document, downloadUrl: signedUrl.signedUrl } })
  } catch (err) {
    logger.error('Get document error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to fetch document' }, { status: 500 })
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params
    const businessId = new URL(request.url).searchParams.get('businessId')

    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 })
    }

    const auth = await requireBusinessAccess(businessId)

    if (!isProtectedContext(auth)) {
      return auth
    }

    if (auth.role !== 'owner' && auth.role !== 'admin') {
      return NextResponse.json({ error: 'Only owners and admins can delete documents' }, { status: 403 })
    }

    const admin = createAdminSupabaseClient()

    const { data: document } = await admin
      .from('knowledge_documents')
      .select('id, file_name, storage_path, status, archived_at')
      .eq('id', id)
      .eq('business_id', businessId)
      .single()

    if (!document) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }

    if (document.archived_at) {
      return NextResponse.json({ ok: true, message: 'Document already archived' })
    }

    const { error: storageError } = await admin.storage.from(DOCUMENTS_BUCKET).remove([document.storage_path])

    if (storageError) {
      logger.error('Document storage delete failed', { businessId, documentId: id, error: storageError.message })
      return NextResponse.json({ error: 'Unable to delete document file' }, { status: 500 })
    }

    const { error: chunkError } = await admin.from('knowledge_chunks').delete().eq('document_id', id)

    if (chunkError) {
      logger.error('Document chunks delete failed', { businessId, documentId: id, error: chunkError.message })
      return NextResponse.json({ error: 'Unable to delete document index' }, { status: 500 })
    }

    const { error: archiveError } = await admin
      .from('knowledge_documents')
      .update({ archived_at: new Date().toISOString(), status: 'failed' })
      .eq('id', id)

    if (archiveError) {
      logger.error('Document archive failed', { businessId, documentId: id, error: archiveError.message })
      return NextResponse.json({ error: 'Unable to archive document' }, { status: 500 })
    }

    await writeAuditLog(
      {
        userId: auth.userId,
        businessId,
        action: 'knowledge.documents.deleted',
        tableName: 'knowledge_documents',
        recordId: id,
        oldData: { file_name: document.file_name, status: document.status },
      },
      auditContextFromRequest(request),
    )

    return NextResponse.json({ ok: true, message: 'Document deleted' })
  } catch (err) {
    logger.error('Delete document error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to delete document' }, { status: 500 })
  }
}
