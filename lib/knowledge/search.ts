/**
 * Business-scoped knowledge search.
 *
 * Search is deliberately simple and reliable: PostgreSQL trigram indexes + ILIKE
 * over the active knowledge surfaces. Every query is forced through
 * `business_id`, so search can never cross tenant boundaries even if a caller
 * is sloppy.
 *
 * RESULTS ARE KNOWLEDGE CONTENT ONLY. Live facts (product price, inventory,
 * order status) are never returned here — they are served by their own
 * authoritative APIs, and the knowledge service exposes typed getters so a
 * future AI layer prefers live data over static documents.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { KnowledgeSearchResult } from '@/lib/types/database'

export interface KnowledgeSearchParams {
  businessId: string
  query: string
  limit?: number
}

type Supabase = SupabaseClient

export function buildLikePattern(query: string): string {
  const escaped = query.trim().replace(/[%_\\]/g, '')
  return `%${escaped}%`
}

export function makeSnippet(text: string, query: string, radius = 60): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return ''

  const lower = clean.toLowerCase()
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return clean.length > radius * 2 ? `${clean.slice(0, radius * 2)}…` : clean
  }

  const index = lower.indexOf(needle)
  if (index === -1) {
    return clean.length > radius * 2 ? `${clean.slice(0, radius * 2)}…` : clean
  }

  const start = Math.max(0, index - radius)
  const end = Math.min(clean.length, index + needle.length + radius)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < clean.length ? '…' : ''
  return `${prefix}${clean.slice(start, end)}${suffix}`
}

export async function searchBusinessKnowledge(
  supabase: Supabase,
  params: KnowledgeSearchParams,
): Promise<KnowledgeSearchResult[]> {
  const { businessId, query } = params
  const limit = params.limit ?? 10
  const pattern = buildLikePattern(query)
  const results: KnowledgeSearchResult[] = []

  const [faqs, policies, chunks] = await Promise.all([
    supabase
      .from('business_faqs')
      .select('id, question, answer, category')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .or(`question.ilike.${pattern},answer.ilike.${pattern}`)
      .order('position', { ascending: true })
      .limit(limit),
    supabase
      .from('business_policies')
      .select('id, type, title, content')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .or(`title.ilike.${pattern},content.ilike.${pattern}`)
      .order('updated_at', { ascending: false })
      .limit(limit),
    supabase
      .from('knowledge_chunks')
      .select(
        'id, chunk_index, content, source_title, document_id, knowledge_documents!inner(status, archived_at, file_name, title)',
      )
      .eq('business_id', businessId)
      .eq('knowledge_documents.status', 'ready')
      .is('knowledge_documents.archived_at', null)
      .or(`content.ilike.${pattern},source_title.ilike.${pattern}`)
      .limit(limit),
  ])

  for (const faq of faqs.data ?? []) {
    results.push({
      sourceType: 'faq',
      id: faq.id,
      title: faq.question,
      snippet: makeSnippet(faq.answer, query),
      category: faq.category,
      isActive: true,
    })
  }

  for (const policy of policies.data ?? []) {
    results.push({
      sourceType: 'policy',
      id: policy.id,
      title: policy.title,
      snippet: makeSnippet(policy.content, query),
      policyType: policy.type,
      isActive: true,
    })
  }

  for (const chunk of chunks.data ?? []) {
    const document = chunk.knowledge_documents as unknown as {
      file_name: string
      title: string | null
    } | null
    results.push({
      sourceType: 'document',
      id: chunk.id,
      title: chunk.source_title || document?.title || document?.file_name || 'Document',
      snippet: makeSnippet(chunk.content, query),
      documentId: chunk.document_id,
      documentName: document?.title || document?.file_name || null,
    })
  }

  return results
}
