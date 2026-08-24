/**
 * QOTAN UI Context — small explicit contract for where the user is.
 * Never sends DOM, just section + optional entity.
 */

export type QotanUiSection =
  | 'home'
  | 'customers'
  | 'conversations'
  | 'orders'
  | 'products'
  | 'knowledge'
  | 'automations'
  | 'analytics'
  | 'marketing'
  | 'connectors'
  | 'settings'
  | 'integrations'
  | 'diagnostics'
  | 'ai'
  | 'unknown'

export interface QotanUiContext {
  section: QotanUiSection
  entityType?: 'customer' | 'product' | 'order' | 'automation' | 'knowledge'
  entityId?: string
  view?: string
  action?: string
}

export const SECTION_TO_UI: Record<string, QotanUiSection> = {
  Home: 'home',
  Customers: 'customers',
  Conversations: 'conversations',
  Orders: 'orders',
  Products: 'products',
  Knowledge: 'knowledge',
  Automations: 'automations',
  Analytics: 'analytics',
  Marketing: 'marketing',
  Connectors: 'connectors',
  Settings: 'settings',
  Integrations: 'integrations',
  Diagnostics: 'diagnostics',
  AI: 'ai',
}

// Canonical per-section knowledge — only real capabilities
export const QOTAN_SECTION_CONTEXT: Record<QotanUiSection, { name: string; purpose: string; capabilities: string[] }> = {
  home: {
    name: 'Command Center',
    purpose: 'Your overview of what QOTAN thinks you should know — health, activity, alerts and insights.',
    capabilities: ['View business health', 'See customer activity', 'Review alerts', 'Open AI insights'],
  },
  customers: {
    name: 'Customers',
    purpose: 'Manage the people who buy from you and see what they are asking.',
    capabilities: ['View customers', 'See conversation history', 'Review customer activity', 'Follow up with customers'],
  },
  conversations: {
    name: 'Conversations',
    purpose: 'Handle live customer conversations across channels.',
    capabilities: ['View open conversations', 'Reply to customers', 'See channel source', 'Hand over to human'],
  },
  orders: {
    name: 'Orders',
    purpose: 'Track sales and order progress.',
    capabilities: ['View orders', 'See order status', 'View order items', 'Track payments'],
  },
  products: {
    name: 'Products',
    purpose: 'Manage your catalog, prices and stock.',
    capabilities: ['View products', 'Create and edit products', 'Manage inventory', 'View categories'],
  },
  knowledge: {
    name: 'Knowledge',
    purpose: 'Teach QOTAN how your business works so it can help customers.',
    capabilities: ['Teach business information', 'Manage business knowledge', 'Review what QOTAN learned', 'Add FAQs and policies'],
  },
  automations: {
    name: 'Automations',
    purpose: 'Create rules that let QOTAN handle repetitive work automatically.',
    capabilities: ['Create automation rules', 'Configure triggers', 'Configure actions', 'View automation runs'],
  },
  analytics: {
    name: 'Analytics',
    purpose: 'Understand performance and customer behavior.',
    capabilities: ['View analytics', 'See advisor recommendations', 'Export data'],
  },
  marketing: {
    name: 'Marketing',
    purpose: 'Create and manage outreach and campaigns.',
    capabilities: ['View campaigns', 'Generate marketing content', 'Publish to channels'],
  },
  connectors: {
    name: 'Connectors',
    purpose: 'Import data from external systems.',
    capabilities: ['Connect data sources', 'Sync products and customers', 'View connector status'],
  },
  settings: {
    name: 'Settings',
    purpose: 'Configure your business profile and preferences.',
    capabilities: ['Update business profile', 'Manage members', 'Configure workspace'],
  },
  integrations: {
    name: 'Integrations',
    purpose: 'Connect channels and payment providers.',
    capabilities: ['Connect WhatsApp, Telegram, Instagram, etc.', 'Configure payment', 'View channel health'],
  },
  diagnostics: {
    name: 'AI Health',
    purpose: 'Monitor recent AI requests, provider health and latency.',
    capabilities: ['View AI request history', 'Test AI connection', 'See routing and latency'],
  },
  ai: {
    name: 'QOTAN AI',
    purpose: 'Chat with QOTAN — the AI assistant trained on your business memory.',
    capabilities: ['Start conversations', 'Ask questions', 'Test AI responses', 'Use business knowledge', 'Manage AI settings'],
  },
  unknown: {
    name: 'QOTAN',
    purpose: 'Your intelligent business assistant.',
    capabilities: [],
  },
}

// Lightweight heuristics for whether UI context helps
const CONTEXTUAL_PATTERNS: RegExp[] = [
  /how do i use this/i,
  /what is this/i,
  /what can i do here/i,
  /how does this work/i,
  /\bshow me\b/i,
  /\bhelp\b/i,
  /what should i do/i,
  /why is this here/i,
  /explain this/i,
  /how do i create/i,
  /how do i teach/i,
]

export function isContextualQuestion(query: string): boolean {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return false
  // Short deictic queries are almost always contextual
  if (/^(this|that|here|it)\??$/.test(q)) return true
  return CONTEXTUAL_PATTERNS.some((re) => re.test(q))
}

export function buildUiContextBlock(ctx: QotanUiContext | null | undefined): string | null {
  if (!ctx || ctx.section === 'unknown') return null
  const meta = QOTAN_SECTION_CONTEXT[ctx.section]
  if (!meta) return null
  const lines: string[] = []
  lines.push('CURRENT QOTAN UI CONTEXT')
  lines.push('')
  lines.push(`Section: ${meta.name}`)
  lines.push(`Purpose: ${meta.purpose}`)
  if (meta.capabilities.length) {
    lines.push('Available capabilities:')
    for (const c of meta.capabilities) lines.push(`- ${c}`)
  }
  if (ctx.entityType && ctx.entityId) {
    lines.push('')
    lines.push(`Focused entity: ${ctx.entityType} ${ctx.entityId}`)
  }
  if (ctx.view) lines.push(`View: ${ctx.view}`)
  if (ctx.action) lines.push(`Action: ${ctx.action}`)
  lines.push('')
  lines.push('Use this context when it helps answer the user\'s question. Do not mention the context explicitly unless useful.')
  return lines.join('\n')
}

export function normalizeSection(input: string): QotanUiSection {
  const key = String(input ?? '').trim().toLowerCase()
  // direct ui section
  if ((Object.values(SECTION_TO_UI) as string[]).includes(key)) return key as QotanUiSection
  // from Section label
  const mapped = SECTION_TO_UI[key] ?? SECTION_TO_UI[key.charAt(0).toUpperCase() + key.slice(1)]
  return mapped ?? 'unknown'
}
