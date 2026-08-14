/**
 * Context-builder foundation (Phase 4.1).
 *
 * `loadAgentContext` assembles a small, bounded, tenant-scoped snapshot of
 * business facts that the model may know. It deliberately returns CONTENT ONLY
 * (profile, hours/open status, active FAQs and policies) — never live product
 * prices, inventory, or order data. Those become authoritative tool-backed
 * facts in a later phase; Phase 4.1's agent must not guess them.
 *
 * Every query runs through the authenticated member client, so RLS keeps the
 * snapshot inside the caller's business. Nothing here reads an entire table.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type {
  AiAgentSettings,
  BusinessFaq,
  BusinessOpenStatus,
  BusinessPolicy,
} from '@/lib/types/database'

export interface AgentProfileFacts {
  description: string | null
  phone: string | null
  email: string | null
  address: string | null
  currency: string | null
  timezone: string | null
}

export interface AgentSettingsView {
  enabled: boolean
  agentName: string
  greeting: string
  tone: string
  instructions: string | null
}

export const DEFAULT_AGENT_SETTINGS: AgentSettingsView = {
  enabled: true,
  agentName: 'Qotan Assistant',
  greeting: 'Hello! How can I help you today?',
  tone: 'friendly',
  instructions: null,
}

export function normalizeAgentSettings(row: AiAgentSettings | null): AgentSettingsView {
  if (!row) return DEFAULT_AGENT_SETTINGS
  return {
    enabled: row.enabled,
    agentName: row.agent_name || DEFAULT_AGENT_SETTINGS.agentName,
    greeting: row.greeting || DEFAULT_AGENT_SETTINGS.greeting,
    tone: row.tone || DEFAULT_AGENT_SETTINGS.tone,
    instructions: row.instructions,
  }
}

export interface AgentContextFacts {
  businessId: string
  businessName: string | null
  profile: AgentProfileFacts | null
  openStatus: BusinessOpenStatus | null
  faqs: BusinessFaq[]
  policies: BusinessPolicy[]
}

export const MAX_CONTEXT_FAQS = 8
export const MAX_CONTEXT_POLICIES = 8

export async function loadAgentContext(supabase: SupabaseClient, businessId: string): Promise<AgentContextFacts> {
  const [businessRes, profileRes, faqsRes, policiesRes, openRes] = await Promise.all([
    supabase.from('businesses').select('name').eq('id', businessId).maybeSingle(),
    supabase
      .from('business_profiles')
      .select('description, phone, email, address, currency, timezone')
      .eq('business_id', businessId)
      .maybeSingle(),
    supabase
      .from('business_faqs')
      .select('id, question, answer, category, is_active, position, created_at, updated_at')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .order('position', { ascending: true })
      .limit(MAX_CONTEXT_FAQS),
    supabase
      .from('business_policies')
      .select('*')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .order('updated_at', { ascending: false })
      .limit(MAX_CONTEXT_POLICIES),
    supabase.rpc('is_business_open', { p_business_id: businessId }),
  ])

  const profile = profileRes.data
    ? {
        description: profileRes.data.description ?? null,
        phone: profileRes.data.phone ?? null,
        email: profileRes.data.email ?? null,
        address: profileRes.data.address ?? null,
        currency: profileRes.data.currency ?? null,
        timezone: profileRes.data.timezone ?? null,
      }
    : null

  return {
    businessId,
    businessName: businessRes.data?.name ?? null,
    profile,
    openStatus: (openRes.data ?? null) as BusinessOpenStatus | null,
    faqs: (faqsRes.data ?? []).map((faq) => ({
      id: faq.id,
      business_id: businessId,
      question: faq.question,
      answer: faq.answer,
      category: faq.category,
      is_active: faq.is_active,
      position: faq.position,
      created_at: faq.created_at,
      updated_at: faq.updated_at,
    })),
    policies: (policiesRes.data ?? []).map((policy) => ({
      id: policy.id,
      business_id: businessId,
      type: policy.type,
      title: policy.title,
      content: policy.content,
      is_active: policy.is_active,
      created_at: policy.created_at,
      updated_at: policy.updated_at,
    })),
  }
}
