/**
 * Channel layer public API (Phase 4.4A).
 */

export {
  CHANNEL_AUDIT_EVENTS,
  logChannelEvent,
} from './audit'
export type { ChannelAuditEvent, ChannelAuditInput } from './audit'
export {
  CHANNEL_HEALTH_STALE_MS,
  CHANNEL_HEALTH_STATUSES,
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
  setConnectionHealth,
  updateChannelConnection,
} from './connection'
export type { CreateConnectionInput, UpdateConnectionInput } from './connection'
export { resolveConversation } from './conversation'
export {
  ChannelConnectionError,
  ChannelConversationError,
  ChannelDisabledError,
  ChannelIdentityError,
  ChannelInputError,
  ChannelSecretError,
  ChannelVerificationError,
} from './errors'
export { assertLifecycleTransition, CHANNEL_LIFECYCLE_TRANSITIONS, disconnectChannelConnection } from './lifecycle'
export { hasVerificationProbe, runConnectionHealthCheck } from './health'
export type { HealthCheckResult } from './health'
export {
  linkChannelIdentityToCustomer,
  matchExistingCustomer,
  resolveChannelIdentity,
  unlinkChannelIdentityCustomer,
} from './identity'
export type { ResolveIdentityOptions } from './identity'
export {
  getChannelConversation,
  listChannelConversations,
  markConversationRead,
  markConversationUnread,
  sendOperatorChannelMessage,
} from './inbox'
export type {
  InboxChannelState,
  InboxContact,
  InboxConversationDetail,
  InboxConversationListItem,
  InboxDeliveryStatus,
  InboxLatestMessage,
  InboxListInput,
  InboxMessage,
  InboxOperatorSendInput,
  InboxOperatorSendResult,
} from './inbox'
export { ingestInboundMessage } from './ingest'
export type { IngestInboundMessageInput } from './ingest'
export {
  processChannelOutboundById,
  processPendingChannelOutbound,
  scheduleChannelOutboundProcessing,
} from './outbound/bridge'
export type {
  ChannelOutboundProcessError,
  ChannelOutboundProcessResult,
  ChannelOutboundProcessStatus,
} from './outbound/bridge'
export { ChannelOutboundError } from './outbound/errors'
export {
  DEFAULT_CHANNEL_OUTBOUND_BATCH_SIZE,
  DEFAULT_CHANNEL_OUTBOUND_CLAIM_TTL_MS,
  DEFAULT_CHANNEL_OUTBOUND_MAX_ATTEMPTS,
  DEFAULT_CHANNEL_OUTBOUND_RETRY_DELAY_MS,
  claimChannelOutboundBatch,
  claimChannelOutboundById,
  enqueueChannelOutbound,
  enqueueOperatorChannelOutbound,
  markChannelOutboundFailed,
  markChannelOutboundSent,
} from './outbound/queue'
export type {
  ChannelOutboundEnqueueInput,
  ChannelOutboundEnqueueResult,
  ChannelOutboundMessageRow,
  ChannelOutboundOperatorEnqueueInput,
  ChannelOutboundQueueOptions,
  ChannelOutboundSource,
  ChannelOutboundStatus,
} from './outbound/queue'
export { clearChannelRegistry, getChannel, isRegisteredChannel, listRegisteredChannels, registerChannel } from './registry'
export {
  bindChannelOutboundSecret,
  bindChannelSecret,
  channelOutboundSecretName,
  channelSecretName,
  getChannelOutboundSecret,
  getChannelSecret,
  writeChannelOutboundSecret,
  writeChannelSecret,
} from './secrets'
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
  ChannelHealthStatus,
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
