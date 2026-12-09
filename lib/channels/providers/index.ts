/**
 * Concrete channel adapter registration (Phase 4.4B).
 *
 * The single place concrete adapters are registered into the generic 4.4A
 * registry. Webhook routes and the ingestion controller call
 * registerConcreteChannelAdapters() before resolving an adapter, so provider
 * lookups never scatter provider-specific conditionals through the app.
 *
 * Registered (inbound webhook model exists):
 *   telegram, whatsapp, instagram, facebook
 *
 * NOT registered in 4.4B (no safe inbound webhook path yet — contract +
 * validation only, see each module):
 *   email, x, tiktok
 */

import { registerChannel } from '@/lib/channels/registry'

import { FacebookAdapter } from './meta/facebook'
import { InstagramAdapter } from './meta/instagram'
import { WhapiAdapter } from './meta/whapi'
import { WhatsAppAdapter } from './meta/whatsapp'
import { TelegramAdapter } from './telegram'

let registered = false

/**
 * Register the concrete adapters. Idempotent and safe to call repeatedly.
 * Contract-only adapters (email, x, tiktok) are intentionally NOT registered:
 * no inbound route may exist for a channel whose webhook path is unproven.
 *
 * Whapi is registered alongside the Meta channels: it is an independent
 * WhatsApp gateway with its own verified inbound webhook + outbound path.
 */
export function registerConcreteChannelAdapters(): void {
  if (registered) {
    return
  }
  registered = true

  registerChannel(new TelegramAdapter())
  registerChannel(new WhatsAppAdapter())
  registerChannel(new InstagramAdapter())
  registerChannel(new FacebookAdapter())
  registerChannel(new WhapiAdapter())
}
