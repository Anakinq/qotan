/**
 * Canonical channel contracts for the Qotan channel layer (Phase 4.4A).
 *
 * The channel is transport. Everything downstream (AI service, retrieval
 * engine, action engine) consumes ONLY these canonical shapes — never
 * provider-specific payloads. Provider adapters convert canonical <-> provider
 * formats and are NOT part of 4.4A; this file is the contract they must honour.
 */

export type ChannelType =
  | 'web'
  | 'telegram'
  | 'whatsapp'
  | 'instagram'
  | 'facebook'
  | 'x'
  | 'tiktok'
  | 'email'
  | 'whapi'

export type ChannelMessageType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'sticker'
  | 'location'
  | 'contacts'
  | 'unsupported'

/**
 * Lifecycle status of a channel connection (Phase 4.4F). Transitions are
 * enforced in lib/channels/lifecycle and never exposed as free-form manager
 * edits: DISCONNECTED -> CONFIGURING -> CONNECTED -> DISCONNECTING -> DISCONNECTED,
 * with 'error' the fail-closed outcome of a failed verify/health probe.
 */
export type ChannelConnectionStatus = 'connected' | 'disconnected' | 'error' | 'configuring' | 'disconnecting'

/** Health of a (usually connected) connection, a SEPARATE axis from lifecycle. */
export type ChannelHealthStatus = 'healthy' | 'degraded' | 'error' | 'unknown'

export type ChannelMessageStatus = 'received' | 'processed' | 'failed' | 'deduplicated' | 'rejected' | 'unsupported'

export type ChannelMessageDirection = 'inbound' | 'outbound'

export type ChannelResolutionStatus = 'resolved' | 'unresolved'

/** Shape of a Supabase/Postgrest error the channel layer inspects. */
export interface ChannelDbError {
  code?: string
  message: string
}

/**
 * The minimal Supabase surface the channel layer consumes. Both the real
 * SupabaseClient (passed by routes and ingest call sites) and the in-memory
 * test fake satisfy it structurally — the layer never depends on auth,
 * realtime, or storage.
 */
export interface ChannelDb {
  from(table: string): any
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: ChannelDbError | null }>
}

/**
 * A message as it crosses the channel boundary. Adapters normalize provider
 * payloads INTO this shape; `id` is assigned by the store on ingestion and is
 * absent from incoming payloads.
 */
export interface InboundMessage {
  id?: string
  channel: ChannelType
  /** Provider-supplied message id — the dedupe key (server-verified). */
  externalMessageId: string
  /**
   * Provider conversation id (WhatsApp: sender phone; Telegram: chat id).
   * Deterministically mapped to ONE Qotan ai_conversation.
   */
  externalConversationId: string | null
  /** Provider external sender id (never trusted as a customer id). */
  senderId: string
  senderName: string | null
  messageType: ChannelMessageType
  text: string | null
  timestamp: string
  direction: 'inbound'
  /** Safe structured provider details only — never credentials. */
  metadata: Record<string, unknown>
}

/**
 * A message to deliver to an external channel. Sending is a TypeScript
 * contract in 4.4A (adapter interface + delivery logic land in 4.4B); the
 * table-backed outbound pipeline is deliberately NOT part of this phase.
 */
export interface OutboundMessage {
  id?: string
  channel: ChannelType
  /** Qotan ai_conversation id this reply belongs to. */
  conversationId: string
  /** Qotan channel_identity id of the recipient, when known. */
  channelIdentityId?: string | null
  /** Provider conversation id to deliver to (null for web). */
  externalConversationId: string | null
  text: string
  direction: 'outbound'
  metadata?: Record<string, unknown>
}

export interface SendResult {
  ok: boolean
  /** Provider delivery / message id, when the provider returns one. */
  providerMessageId?: string | null
  error?: string | null
}

/**
 * The webhook request body, read once by the route and shared by
 * verification + normalization so the stream is never consumed twice.
 */
export interface WebhookPayload {
  rawText: string
  body: unknown
  contentType: string | null
}

/**
 * The generic channel adapter contract. 4.4A defines the interface only —
 * concrete providers are registered in 4.4B. For inbound paths `secret` is
 * the channel's decrypted Vault credential (WhatsApp Meta App Secret for
 * signed POSTs, otherwise its webhook secret; null when not configured);
 * the 4.4D outbound bridge passes the connection's decrypted Vault OUTBOUND
 * credential instead (bot token for Telegram, page/IG user access token for
 * Meta channels). The adapter never has access to anything else.
 */
export interface ChannelAdapter {
  readonly channel: ChannelType
  verifyWebhook(request: Request, payload: WebhookPayload, secret: string | null): Promise<void>
  normalizeInbound(payload: WebhookPayload, secret: string | null): Promise<InboundMessage[]>
  formatOutbound(message: OutboundMessage): unknown
  sendMessage(message: OutboundMessage, secret: string | null): Promise<SendResult>
}

/** Server-side view of a channel connection (never client-supplied secrets). */
export interface ChannelConnectionLike {
  id: string
  businessId: string
  channel: ChannelType
  displayName: string
  externalAccountId: string | null
  status: ChannelConnectionStatus
  enabled: boolean
  configMetadata: Record<string, unknown>
  webhookSecretId: string | null
  /** Vault reference for the Meta App Secret used to verify signed POSTs. */
  metaAppSecretId?: string | null
  /** Vault secret reference for the OUTBOUND credential (Phase 4.4D). */
  outboundSecretId?: string | null
  /** Per-direction control (Phase 4.4F). Defaults to true. */
  inboundEnabled?: boolean
  outboundEnabled?: boolean
  /** Health axis (Phase 4.4F); 'unknown' until a health check verifies. */
  healthStatus?: ChannelHealthStatus
  lastHealthCheckAt?: string | null
  /** Last provider-visible failure text, when any (safe, never a secret). */
  lastError?: string | null
  lastErrorAt?: string | null
  lastWebhookAt?: string | null
  lastOutboundAt?: string | null
  connectedAt?: string | null
}

/** Outcome of resolving an external sender against Qotan customers. */
export interface ChannelIdentityResult {
  channelIdentityId: string
  customerId: string | null
  status: ChannelResolutionStatus
  created: boolean
}

/** Outcome of mapping an external conversation to a Qotan ai_conversation. */
export interface ConversationResult {
  conversationId: string
  customerId: string | null
  created: boolean
}

/** Discriminated outcome of ingestInboundMessage. */
export type IngestInboundResult =
  | {
      status: 'accepted'
      messageId: string
      conversationId: string
      channelIdentityId: string
      customerId: string | null
      resolution: ChannelResolutionStatus
    }
  | { status: 'duplicate' }
  | { status: 'rejected'; errorCode: string; message: string }
