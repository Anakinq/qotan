/**
 * Deterministic text matching utilities for retrieval.
 *
 * This module is PURE: no Supabase, no AI, no environment access, no state,
 * no tenant knowledge. It only transforms and scores text so retrieval
 * sources can locate stored records (products, knowledge) from natural
 * customer language without an LLM.
 *
 * Design constraints:
 *  - Small, closed stop-word list (conversational/question words only).
 *  - Domain words (price, refund, delivery, ...) are NEVER dropped by the
 *    general extractor — they identify knowledge domains.
 *  - A separate product-identity extractor additionally drops domain words,
 *    because intent vocabulary never identifies a specific product.
 *  - ILIKE patterns escape `%` and `_` and strip characters that would break
 *    PostgREST `.or()` filter syntax. Escaping happens here, at the boundary,
 *    so call sites cannot forget it.
 */

export const MAX_SEARCH_TERMS = 6

const STOP_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the',
  'is', 'are', 'am', 'was', 'were', 'be', 'been', 'being',
  'do', 'does', 'did', 'done',
  'have', 'has', 'had',
  'i', "i'm", 'im', 'ive', 'me', 'my', 'mine',
  'you', 'your', 'yours',
  'we', 'us', 'our', 'ours',
  'they', 'them', 'their', 'theirs',
  'he', 'him', 'his', 'she', 'her', 'hers',
  'it', 'its',
  'this', 'that', 'these', 'those',
  'there', 'here',
  'what', 'whats', 'which', 'who', 'whose', 'whom',
  'when', 'where', 'why', 'how',
  'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might', 'must',
  'of', 'for', 'from', 'to', 'in', 'on', 'at', 'by', 'with', 'about', 'into', 'over', 'under',
  'and', 'or', 'but', 'not', 'nor', 'if', 'so', 'than', 'then', 'too', 'very', 'just',
  'please', 'tell', 'know', 'want', 'wants', 'need', 'needs',
  'get', 'got', 'give', 'let', 'like',
  'much', 'many', 'any', 'some', 'anything', 'something', 'nothing', 'everything',
  'today', 'now',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'hello', 'hey', 'thanks', 'thank', 'goodbye', 'bye', 'okay', 'ok',
  'welcome', 'sorry',
])

/**
 * Intent/commerce vocabulary. These words describe WHAT the customer wants to
 * know, never WHICH product they mean, so the product-identity extractor
 * drops them while the general knowledge extractor keeps them.
 *
 * Exported as PRODUCT_IDENTITY_TERMS for use by the product sub-intent
 * classifier — the set of terms whose presence signals a catalog browsing
 * intent rather than a specific product lookup.
 */
/** Intent/commerce vocabulary — exported as PRODUCT_IDENTITY_TERMS for sub-intent classification. */
export const PRODUCT_IDENTITY_TERMS: ReadonlySet<string> = new Set([
  'price', 'prices', 'pricing', 'cost', 'costs',
  'refund', 'refunds', 'return', 'returns', 'exchange', 'exchanges',
  'warranty', 'guarantee',
  'available', 'availability', 'stock', 'restock', 'unavailable',
  'delivery', 'deliver', 'delivers', 'shipping', 'ship', 'shipped',
  'fee', 'fees',
  'payment', 'pay', 'pays', 'paying', 'policy', 'policies',
  'product', 'products', 'item', 'items',
  'order', 'orders', 'buy', 'buying', 'purchase', 'purchases', 'purchased',
  'carry', 'carries', 'sell', 'selling', 'sold',
  'recommend', 'recommended', 'recommendation', 'recommendations',
  'suggest', 'suggestion', 'suggestions', 'best', 'popular', 'favorite',
  'cheap', 'cheaper', 'cheapest', 'affordable',
  'alternative', 'alternatives', 'similar', 'substitute', 'substitutes', 'instead',
  'option', 'options', 'variety', 'kind', 'type', 'types', 'brand', 'model',
  'menu',
])

/** Lowercase, strip punctuation (apostrophes collapse: "what's" → "whats"),
 *  split on whitespace. Currency/percent markers survive tokenization. */
export function tokenize(input: string): string[] {
  const normalized = String(input ?? '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9₦%]+/g, ' ')
  return normalized.split(/\s+/).filter(Boolean)
}

function dedupePreserveOrder(terms: string[]): string[] {
  return Array.from(new Set(terms))
}

/** Conversational stopwords removed; domain words kept. Bounded output. */
export function extractMeaningfulTerms(
  input: string,
  maxTerms: number = MAX_SEARCH_TERMS,
): string[] {
  const terms = tokenize(input)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token))
  return dedupePreserveOrder(terms).slice(0, Math.max(0, maxTerms))
}

/** Terms that may identify a product: meaningful terms minus intent vocabulary. */
export function extractProductSearchTerms(
  input: string,
  maxTerms: number = MAX_SEARCH_TERMS,
): string[] {
  return extractMeaningfulTerms(input, maxTerms).filter((term) => !PRODUCT_IDENTITY_TERMS.has(term))
}

/** Make a term safe for PostgREST `.or()` ILIKE patterns:
 *  - strips backslashes/commas/parentheses (cannot be escaped in filter syntax),
 *  - escapes `%` and `_` so user text cannot widen the pattern.
 *  Never returns wildcard-only output: empty input stays empty. */
export function escapeLikePattern(term: string): string {
  return String(term ?? '')
    .replace(/[\\(),]/g, '')
    .replace(/(%|_)/g, '\\$1')
}

export interface KnowledgeMatchItem {
  title?: string | null
  content?: string | null
}

export interface KnowledgeMatchScore {
  score: number
  matchedTerms: string[]
}

/** Deterministic overlap score of `terms` against a titled content item.
 *  Title matches weigh 3, content matches 1, full contiguous phrase +4. */
export function scoreKnowledgeMatch(
  item: KnowledgeMatchItem,
  terms: string[],
): KnowledgeMatchScore {
  const titleTokens = new Set(tokenize(item.title ?? ''))
  const contentTokens = new Set(tokenize(item.content ?? ''))
  const matchedTerms: string[] = []
  let score = 0

  for (const term of terms) {
    if (!term) continue
    if (titleTokens.has(term)) {
      score += 3
      matchedTerms.push(term)
    } else if (contentTokens.has(term)) {
      score += 1
      matchedTerms.push(term)
    }
  }

  const phrase = terms.join(' ')
  if (terms.length > 1 && phrase && (item.title ?? '').toLowerCase().includes(phrase)) {
    score += 4
  }

  return { score, matchedTerms }
}
