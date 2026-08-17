/**
 * AI content generation for marketing campaigns (Phase 7).
 *
 * Generates product-grounded marketing content. The AI never sees cost,
 * margin, credentials, or internal business data. It only receives:
 *   - product names, descriptions, selling prices
 *   - business name, tone, agent instructions
 *   - target channel characteristics
 *   - campaign objective
 *
 * The generator reuses the existing AI provider abstraction and prompt
 * assembly patterns from lib/ai/.
 */

import { createAiProvider, isAiProviderAvailable } from '@/lib/ai/provider-factory'
import { getAiModelConfig } from '@/lib/ai/config'
import type { AiChatMessage } from '@/lib/ai/types'
import type { GenerateContentInput, MarketingChannel, ContentType } from './types'
import { MarketingAIGenerationError, CampaignNotFoundError } from './errors'

// ---------------------------------------------------------------------------
// Marketing prompt rules (analogous to RECOMMENDATION_RULES)
// ---------------------------------------------------------------------------

const MARKETING_CONTENT_RULES = `MARKETING CONTENT RULES:

- Generate ONLY marketing content grounded in the product data provided below.
- Use exact product names and selling prices from the data. Never invent products, prices, or promotions.
- Never reveal cost prices, margins, profit data, or any internal business financials.
- Never include API keys, credentials, tokens, or any secret information.
- Tone should match the business instructions and be appropriate for the specified channel.
- Keep content concise, engaging, and action-oriented.
- For Telegram/WhatsApp: text-first, no markdown formatting, use emojis sparingly.
- For Instagram: include hashtags, caption should be visual-first.
- For Facebook: slightly longer form, community-oriented.
- For X (Twitter): stay within character limits, punchy.
- For Email: include subject line, professional formatting.
- Never fabricate promotions, discounts, or offers not mentioned in the business data.
- If product data is insufficient, generate content from the campaign objective alone, clearly noting what product data was available.`

// ---------------------------------------------------------------------------
// System prompt assembly
// ---------------------------------------------------------------------------

interface MarketingPromptInput {
  businessName: string
  agentTone: string
  campaignObjective: string | null
  channel: MarketingChannel
  products: ProductContext[]
  hints?: string
}

interface ProductContext {
  name: string
  description: string | null
  price: number
  currency: string
  sku: string | null
}

function buildMarketingSystemPrompt(input: MarketingPromptInput): string {
  const sections: string[] = []

  sections.push(`You are the marketing content writer for "${input.businessName}".`)

  sections.push(MARKETING_CONTENT_RULES)

  if (input.agentTone) {
    sections.push(`TONE: ${input.agentTone}`)
  }

  if (input.campaignObjective) {
    sections.push(`CAMPAIGN OBJECTIVE: ${input.campaignObjective}`)
  }

  sections.push(`TARGET CHANNEL: ${input.channel}`)
  sections.push(channelSpecificGuidance(input.channel))

  if (input.products.length > 0) {
    sections.push(formatProductData(input.products))
  } else {
    sections.push('PRODUCT DATA: No product data available. Generate content from the campaign objective alone.')
  }

  if (input.hints) {
    sections.push(`ADDITIONAL HINTS: ${input.hints}`)
  }

  return sections.join('\n\n')
}

function channelSpecificGuidance(channel: MarketingChannel): string {
  switch (channel) {
    case 'telegram':
      return 'Format: Plain text, no markdown. Use emojis sparingly. Short paragraphs. Links as bare URLs.'
    case 'whatsapp':
      return 'Format: Plain text. Use *bold* for emphasis. Short paragraphs. No markdown headers.'
    case 'instagram':
      return 'Format: Caption text. Start with a hook. Include 3-5 relevant hashtags at the end. Visual-first storytelling.'
    case 'facebook':
      return 'Format: Longer form post. Community-oriented. Can include links. Conversational tone.'
    case 'x':
      return 'Format: Short, punchy. Stay under 280 characters. No hashtags (or max 1-2). Direct and concise.'
    case 'email':
      return 'Format: Subject line + body. Professional. Clear call to action. Structured with paragraphs.'
    default:
      return 'Format: Plain text marketing content.'
  }
}

function formatProductData(products: ProductContext[]): string {
  const lines = ['PRODUCT DATA (use these exact names and prices):']
  for (const p of products) {
    let line = `- ${p.name}: ${p.currency} ${p.price}`
    if (p.sku) line += ` (SKU: ${p.sku})`
    if (p.description) line += ` — ${p.description}`
    lines.push(line)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// User prompt
// ---------------------------------------------------------------------------

function buildUserPrompt(channel: MarketingChannel, contentType: ContentType): string {
  const prompts: Record<string, string> = {
    'telegram:text': 'Write a Telegram marketing message. Return ONLY the message text, no labels or formatting.',
    'whatsapp:text': 'Write a WhatsApp marketing message. Return ONLY the message text.',
    'instagram:image_caption': 'Write an Instagram post caption. Return ONLY the caption text with hashtags.',
    'facebook:text': 'Write a Facebook marketing post. Return ONLY the post text.',
    'x:text': 'Write a tweet. Return ONLY the tweet text (under 280 characters).',
    'email:text': 'Write a marketing email. Return the subject line on the first line, then a blank line, then the email body.',
    'email:link_post': 'Write a marketing email with a product link. Return the subject line on the first line, then a blank line, then the email body.',
  }

  return prompts[`${channel}:${contentType}`] ?? 'Write marketing content. Return ONLY the content text.'
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

export interface GeneratedContent {
  subject: string | null
  body: string
  channel: MarketingChannel
  contentType: ContentType
}

/**
 * Generate marketing content using AI. Returns the generated text and any
 * parsed subject line (for email channel).
 */
export async function generateMarketingContent(
  supabase: any,
  businessId: string,
  input: GenerateContentInput,
): Promise<GeneratedContent> {
  // 1. Verify AI is available
  if (!isAiProviderAvailable()) {
    throw new MarketingAIGenerationError('AI is not configured. Please add an AI provider in settings.')
  }

  // 2. Fetch campaign
  const { data: campaign, error: campaignError } = await supabase
    .from('marketing_campaigns')
    .select('id, name, objective, business_id')
    .eq('id', input.campaignId)
    .eq('business_id', businessId)
    .single()

  if (campaignError || !campaign) {
    throw new CampaignNotFoundError(input.campaignId)
  }

  // 3. Fetch business info
  const { data: business } = await supabase
    .from('businesses')
    .select('name')
    .eq('id', businessId)
    .single()

  // 4. Fetch agent settings for tone
  const { data: agentSettings } = await supabase
    .from('agent_settings')
    .select('tone, name')
    .eq('business_id', businessId)
    .single()

  // 5. Fetch product context
  const products = await fetchProductContext(supabase, businessId, input.productIds)

  // 6. Build prompts
  const systemPrompt = buildMarketingSystemPrompt({
    businessName: business?.name ?? 'this business',
    agentTone: agentSettings?.tone ?? 'friendly',
    campaignObjective: campaign.objective,
    channel: input.channel,
    products,
    hints: input.hints,
  })

  const contentType: ContentType = input.productIds?.length ? 'text' : 'text'
  const userPrompt = buildUserPrompt(input.channel, contentType)

  const messages: AiChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ]

  // 7. Call AI provider
  const provider = createAiProvider()
  if (!provider) {
    throw new MarketingAIGenerationError('AI provider unavailable.')
  }

  const modelConfig = getAiModelConfig()

  try {
    const result = await provider.generateResponse({
      model: modelConfig.model,
      messages,
      temperature: 0.7,
      maxTokens: 1000,
    })

    // 8. Parse result
    const parsed = parseGeneratedContent(result.text, input.channel, contentType)

    return {
      ...parsed,
      channel: input.channel,
      contentType,
    }
  } catch (error) {
    if (error instanceof Error) {
      throw new MarketingAIGenerationError(`AI generation failed: ${error.message}`)
    }
    throw new MarketingAIGenerationError('AI generation failed with an unknown error.')
  }
}

// ---------------------------------------------------------------------------
// Product context fetching (never exposes cost/margin)
// ---------------------------------------------------------------------------

async function fetchProductContext(
  supabase: any,
  businessId: string,
  productIds?: string[],
): Promise<ProductContext[]> {
  let query = supabase
    .from('products')
    .select('name, description, price, currency, sku')
    .eq('business_id', businessId)
    .eq('is_active', true)

  if (productIds && productIds.length > 0) {
    query = query.in('id', productIds)
  }

  const { data: products, error } = await query.limit(20)

  if (error || !products) {
    return []
  }

  // Never expose cost_price, margin, or any financial internals
  return products.map((p: any) => ({
    name: p.name,
    description: p.description,
    price: p.price,
    currency: p.currency ?? 'USD',
    sku: p.sku,
  }))
}

// ---------------------------------------------------------------------------
// Response parsing
// ---------------------------------------------------------------------------

function parseGeneratedContent(
  text: string,
  channel: MarketingChannel,
  contentType: ContentType,
): { subject: string | null; body: string } {
  const trimmed = text.trim()

  // Email: first line is subject
  if (channel === 'email') {
    const lines = trimmed.split('\n')
    const subject = lines[0]?.replace(/^subject:\s*/i, '').trim() ?? null
    const body = lines.slice(1).join('\n').trim()
    return { subject, body }
  }

  // Everything else: no subject, body is the full text
  return { subject: null, body: trimmed }
}
