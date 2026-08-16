/**
 * Email adapter (Phase 4.4B).
 *
 * SECURE INGESTION BOUNDARY (decision, documented here):
 *
 *   Qotan will NOT expose an arbitrary, unauthenticated email ingestion
 *   endpoint. The chosen mechanism is a VERIFIED FORWARDING WEBHOOK: a
 *   dedicated inbound-email provider (e.g. Mailgun/Postmark/SendGrid Inbound
 *   Parse — final provider chosen in a later phase) forwards each received
 *   message to a per-connection URL with a shared secret header. The URL
 *   carries the connection selector; the shared secret (stored in Supabase
 *   Vault via channel_connections.webhook_secret_id) is the authority, exactly
 *   like the Telegram secret-token model. No public MX/port is exposed by
 *   Qotan and no email is ever accepted without the shared secret.
 *
 *   The adapter below is provider-agnostic: it verifies the shared secret
 *   header and normalizes a documented RFC822-style forwarded event. The
 *   concrete inbound provider's transport (which header it uses, envelope
 *   details) is wired in the phase that introduces the email route.
 *
 *   This adapter is NOT registered in the channel registry yet — there is no
 *   email webhook route until the inbound provider is chosen. It is fully
 *   specified and unit-tested so the boundary and normalization are frozen
 *   contracts for that phase.
 *
 *   Email identity resolution reuses the existing 4.4A behaviour
 *   (lib/channels/identity.ts): a normalized email sender is matched against
 *   existing customers by exact email — never auto-created.
 *
 * LIVE CONNECTIVITY: NOT VERIFIED (no inbound provider selected).
 */

import type { ChannelAdapter, InboundMessage, OutboundMessage, SendResult, WebhookPayload } from '@/lib/channels/types'
import { ChannelInputError, ChannelVerificationError } from '@/lib/channels/errors'
import { ChannelOutboundError } from '@/lib/channels/outbound/errors'
import type { ChannelType } from '@/lib/channels/types'
import { constantTimeEqual } from './security'

export const EMAIL_SECRET_HEADER = 'x-qotan-email-secret'

export interface EmailAttachmentMetadata {
  filename: string
  contentType: string | null
  sizeBytes: number | null
}

/** The documented, provider-agnostic forwarded email event. */
export interface EmailEvent {
  /** RFC822 Message-ID, the dedupe key. */
  messageId: string
  from: { email: string; name?: string | null }
  to: string[]
  subject?: string | null
  bodyPlain?: string | null
  attachments?: EmailAttachmentMetadata[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeEmailEvent(body: unknown): InboundMessage[] {
  if (!isRecord(body)) {
    throw new ChannelInputError('Email event must be an object.')
  }

  const messageId = body.messageId
  if (typeof messageId !== 'string' || messageId.trim().length === 0) {
    throw new ChannelInputError('Email event is missing a message id.')
  }

  const from = isRecord(body.from) ? body.from : null
  const fromEmail = from && typeof from.email === 'string' ? from.email.trim().toLowerCase() : null
  if (!fromEmail || fromEmail.length === 0) {
    throw new ChannelInputError('Email event is missing a sender address.')
  }

  const to = Array.isArray(body.to)
    ? body.to.filter((item): item is string => typeof item === 'string')
    : []
  const subject = typeof body.subject === 'string' ? body.subject : null
  const bodyPlain = typeof body.bodyPlain === 'string' ? body.bodyPlain : null

  const attachments: EmailAttachmentMetadata[] = Array.isArray(body.attachments)
    ? body.attachments
        .filter(isRecord)
        .map((attachment) => ({
          filename: typeof attachment.filename === 'string' ? attachment.filename : 'attachment',
          contentType: typeof attachment.contentType === 'string' ? attachment.contentType : null,
          sizeBytes: typeof attachment.sizeBytes === 'number' ? attachment.sizeBytes : null,
        }))
    : []

  const senderName = from && typeof from.name === 'string' ? from.name : null
  const hasBody = typeof bodyPlain === 'string' && bodyPlain.trim().length > 0

  return [
    {
      channel: 'email',
      externalMessageId: `email:${messageId}`,
      externalConversationId: fromEmail,
      senderId: fromEmail,
      senderName,
      messageType: hasBody ? 'text' : 'document',
      text: hasBody ? bodyPlain.slice(0, 4000) : null,
      timestamp: new Date().toISOString(),
      direction: 'inbound',
      metadata: {
        email: {
          subject,
          to,
          attachments,
          hasBody,
        },
      },
    },
  ]
}

export class EmailAdapter implements ChannelAdapter {
  readonly channel: ChannelType = 'email'

  async verifyWebhook(request: Request, _payload: WebhookPayload, secret: string | null): Promise<void> {
    if (!secret) {
      throw new ChannelVerificationError('Email webhook secret is not configured for this connection.')
    }

    const token = request.headers.get(EMAIL_SECRET_HEADER)
    if (!token || !constantTimeEqual(token, secret)) {
      throw new ChannelVerificationError('Invalid email webhook secret.')
    }
  }

  async normalizeInbound(payload: WebhookPayload, _secret: string | null): Promise<InboundMessage[]> {
    return normalizeEmailEvent(payload.body)
  }

  formatOutbound(message: OutboundMessage): unknown {
    return {
      to: message.externalConversationId,
      subject: 'Qotan',
      text: message.text,
    }
  }

  async sendMessage(_message: OutboundMessage, _secret: string | null): Promise<SendResult> {
    throw new ChannelOutboundError('Email outbound delivery is not implemented in Phase 4.4D.', {
      code: 'OUTBOUND_UNSUPPORTED',
    })
  }
}
