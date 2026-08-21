/**
 * Phase 10 — Conversation Engine constants.
 */

/** Default page size for conversation list queries */
export const DEFAULT_CONVERSATION_PAGE_SIZE = 25

/** Maximum page size for conversation list queries */
export const MAX_CONVERSATION_PAGE_SIZE = 100

/** Maximum number of messages loaded per conversation detail view */
export const CONVERSATION_MESSAGE_LIMIT = 500

/** Maximum text length for operator-sent messages */
export const MAX_OPERATOR_MESSAGE_LENGTH = 4000

/** Conversation idle timeout before auto-closing (7 days in ms) */
export const CONVERSATION_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000

/** Maximum number of staff assignments per conversation (for future multi-assignee) */
export const MAX_ASSIGNEES_PER_CONVERSATION = 1
