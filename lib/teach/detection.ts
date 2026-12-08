/**
 * Detect owner-authored business knowledge updates before routing a chat turn.
 * Keep customer questions on the normal answer path.
 */
export function isTeachingInstruction(message: string): boolean {
  const normalized = message.toLowerCase().trim()
  if (!normalized || normalized.endsWith('?')) return false
  if (/^\s*(do you|does it|is there|are there|can you|what|how|when|where|who|why)\b/i.test(normalized)) return false

  if (/^\s*[a-z][a-z\s]+\d+\s*$/i.test(normalized) && /\d{3,}/.test(normalized)) return true
  if (/\b(actually|correction|revised|not \d|change to|changed to)\b/i.test(normalized) && /\b(₦|price|rice|deliver|hours|address|policy|cake|water|product|food|drink)\b/i.test(normalized)) return true

  const teachingPatterns = [
    /\bwe\b.*\b(now|also|currently|have|has|started|no longer|don'?t|stopped|begun|selling|sell|sells|offer|offering|stock|carries)\b/i,
    /\b(sell|selling|sells|offer|offering|now sell|now selling|now offer)\b.*\b(\d+[kK]?|₦|naira|NGN|for|at)\b/i,
    /\b(add|create|new|insert|introduce|started selling|now sell|now selling|now offer)\b.*\b(product|item|menu|food|drink|snack|dessert|bakery|cake|rice|water|spaghetti|bottled|bags?|inventory)\b/i,
    /\b(remove|delete|deactivate|stop|no longer|don'?t sell|we are out of|out of stock).*?\b(product|item|food|drink|snack)?\b/i,
    /\b(price|cost|fee|₦|naira|now costs?|is now|now is)\b/i,
    /\b(change|update|set|modify|adjust|changed)\b.*\b(price|fee|cost|product|item|hours?|time|method|payment|delivery|policy|inventory|stock)\b/i,
    /\b(have|has|add|stock|quantity|bags?|bottles?|in stock|low stock|out of|restock)\b.*\b(\d+\s*(bags?|bottles?|kg|units?)?|stock|inventory)\b/i,
    /\b(out of|out-of-stock|currently have|we are out|add \d+|stock threshold|restock)\b/i,
    /\b(open|close|closing|closed|hours|until|till|from .*to|pm|am)\b.*\b(now|is|changed|until|at \d|open until|close at)\b/i,
    /\b(address|located|location|branch|avenue|street|road|area|city|country)\b.*\b(is|new|now|changed|updated|at \d)/i,
    /\b(deliver|delivery|delivers|delivering)\b.*\b(to|in|fee|available|now|areas?|zones?|free)\b/i,
    /\b(accept|accepts|accepting|payment|transfer|pos|cash|card|bank)\b.*\b(now|also|method|methods|includes|via)?\b/i,
    /\b(return|refund|cancellation|policy|policies)\b.*\b(now|is|are|days|hours|no longer|not accept)\b/i,
    /\b(faq|customers should know|orders placed|should know that|know that)\b/i,
    /\b(our|the)\b.*\b(price|fee|hours|time|method|payment|delivery|policy|faq|address|phone|email|location)\b.*\b(is|are|was|will be|should be|now)\b/i,
  ]

  if (/\b(₦|naira|NGN)\s*[\d,]+/.test(normalized) && /\b(rice|bags?|bottles?|product|price|fee|delivery|cake|water|food|drink)\b/.test(normalized)) return true
  if (/\b(for|at)\s+\d+[kK]?\b/.test(normalized) && /^\s*(we|our|add|sell|have|now|put|new|the|a)\b/i.test(normalized)) return true
  if (/^\s*(we|our|add|change|update|we have|we are|we accept|we deliver|correction|actually|put|new|now)\b/i.test(normalized) && /\b(rice|bags?|product|price|stock|inventory|hours|open|close|address|deliver|delivery|payment|policy|faq|transfer|pos|cash|spaghetti|water|bottled|food|drink|cake|snack|dessert|menu|item|cost|fee|phone|email|website|location|sell|offer)\b/i.test(normalized)) return true

  return teachingPatterns.some((pattern) => pattern.test(normalized))
}
