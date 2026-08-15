/**
 * Confirmation intent detection.
 *
 * The customer's chat message decides whether a pending proposal is confirmed
 * or declined. Detection is intentionally conservative: bare "please" is never
 * a confirmation, and ambiguous phrasing falls through to the normal provider
 * flow (the outstanding proposal is surfaced in the system prompt so the model
 * can ask a clarifying question).
 */

const AFFIRMATIVE_EXACT = new Set([
  'yes',
  'yeah',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'k',
  'kk',
  'alright',
  'fine',
  'go ahead',
  'go',
  'proceed',
  'place it',
  'place the order',
  'place order',
  'order it',
  'confirm',
  'confirmed',
  'do it',
  'yes please',
  'yes, please',
  'please do',
  'sounds good',
  'that works',
  'correct',
  "that's right",
  "you're right",
])

const DECLINE_EXACT = new Set([
  'no',
  'nope',
  'nah',
  'no thanks',
  'no thank you',
  'no, thanks',
  'never mind',
  'forget it',
  'skip it',
  'cancel',
  'cancel it',
  'cancel that',
  'dont',
  "don't",
  'not now',
  'not right now',
  'stop',
  'no way',
  'absolutely not',
])

const DECLINE_WITH_CONFIRM_CONTEXT = /^no[,.\s!]?(thank|thanks)?.*(cancel|stop|drop|forget|never mind)/i

function normalize(text: string): string {
  return text.trim().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').toLowerCase()
}

/**
 * True when the whole message is an unambiguous confirmation of the pending
 * proposal. Prefix confirmation ("yes, go ahead", "sure, place it") is also
 * recognized; any message carrying additional intent is NOT a confirmation.
 */
export function isConfirmation(text: string): boolean {
  const normalized = normalize(text)
  if (normalized.length === 0 || normalized.length > 80) return false
  if (AFFIRMATIVE_EXACT.has(normalized)) return true
  return /^(yes|yeah|yep|sure|ok|okay)[,.\s!]+(go ahead|proceed|place|do it|order|yes)/i.test(normalized)
}

/** True when the whole message is an unambiguous decline. */
export function isDecline(text: string): boolean {
  const normalized = normalize(text)
  if (normalized.length === 0 || normalized.length > 80) return false
  if (DECLINE_EXACT.has(normalized)) return true
  return DECLINE_WITH_CONFIRM_CONTEXT.test(normalized)
}
