/**
 * Channel layer public API (Phase 4.4A).
 */

export {
  CHANNEL_AUDIT_EVENTS,
  logChannelEvent,
} from './audit'
export type { ChannelAuditEvent, ChannelAuditInput } from './audit'
export {
  CHANNEL_MESSAGE_DIRECTIONS,
  CHANNEL_MESSAGE_STATUSES,
  CHANNEL_STATUSES,
  CHANNEL_TYPES,
  channelConversationKey,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_EXTERNAL_ACCOUNT_ID_LENGTH,
  MAX_EXTERNAL_CONVERSATION_ID_LENGTH,
  MAX_EXTERNAL_MESSAGE_ID_LENGTH,
  MAX_MESSAGE_TEXT_LENGTH,
  MAX_SENDER_ID_LENGTH,
  MAX_SENDER_NAME_LENGTH,
  MAX_WEBHOOK_BODY_BYTES,
  MESSAGE_TYPES,
  TEXT_MESSAGE_TYPES,
} from './constants'
export {
  assertChannelConnectionEnabled,
  createChannelConnection,
  deleteChannelConnection,
  getChannelConnection,
  getChannelConnectionByChannel,
  listChannelConnections,
  mapChannelConnectionRow,
  updateChannelConnection,
} from './connection'
export type { CreateConnectionInput, UpdateConnectionInput } from './connection'
export { resolveConversation } from './conversation'
export {
  ChannelConnectionError,
  ChannelDisabledError,
  ChannelIdentityError,
  ChannelInputError,
  ChannelSecretError,
  ChannelVerificationError,
} from './errors'
export {
  linkChannelIdentityToCustomer,
  matchExistingCustomer,
  resolveChannelIdentity,
  unlinkChannelIdentityCustomer,
} from './identity'
export type { ResolveIdentityOptions } from './identity'
export { ingestInboundMessage } from './ingest'
export type { IngestInboundMessageInput } from './ingest'
export { clearChannelRegistry, getChannel, isRegisteredChannel, listRegisteredChannels, registerChannel } from './registry'
export { bindChannelSecret, channelSecretName, getChannelSecret, writeChannelSecret } from './secrets'
export {
  assertValidInboundMessage,
  assertValidOutboundMessage,
  isTextMessage,
  validateInboundMessage,
  validateOutboundMessage,
} from './validate'
export type { InboundValidationIssue, OutboundValidationIssue } from './validate'
export type {
  ChannelAdapter,
  ChannelConnectionLike,
  ChannelConnectionStatus,
  ChannelIdentityResult,
  ChannelMessageDirection,
  ChannelMessageStatus,
  ChannelMessageType,
  ChannelResolutionStatus,
  ChannelType,
  ConversationResult,
  InboundMessage,
  IngestInboundResult,
  OutboundMessage,
  SendResult,
  WebhookPayload,
} from './types'
