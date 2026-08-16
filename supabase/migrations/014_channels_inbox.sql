-- =============================================================================
-- 014_channels_inbox.sql
-- Phase 4.4G: Unified Channel Inbox — conversation control & operational
-- completeness.
--
-- 4.4G is read-mostly: conversations, message history, delivery status and
-- read/unread all ride the existing 4.4A-4.4F tables. Exactly three small
-- additive changes are required:
--
--   * ai_conversations.read_at        conversation-level read marker. NULL
--                                     means "never read": every inbound
--                                     message is unread. A conversation is
--                                     unread while any inbound message is
--                                     newer than read_at. This is a plain
--                                     member-updatable column (existing 006 RLS
--                                     already permits business members to
--                                     UPDATE ai_conversations).
--   * channel_outbound_messages.source ('assistant' | 'operator', default
--                                     'assistant') distinguishes AI replies
--                                     from operator messages so the existing
--                                     outbound bridge can handle both without
--                                     weakening its assistant-reply integrity
--                                     checks.
--   * channel_outbound_messages.client_message_id  operator idempotency key.
--                                     A UNIQUE PARTIAL index on (business_id,
--                                     conversation_id, client_message_id) where
--                                     source = 'operator' gives exactly-once
--                                     enqueue for operator sends (a retried
--                                     send with the same key reports duplicate,
--                                     never double-delivers).
--
-- Indexes: the two per-conversation (business_id, conversation_id,
-- created_at desc) indexes back the inbox conversation list and the
-- conversation view merge.
--
-- Security posture: NO new tables, NO RLS changes, NO secret changes. Every
-- new column rides an existing tenant-scoped table; the operator dedupe index
-- is business-scoped like every other channel index.
-- Does NOT touch migrations 001-013.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Conversation-level read marker (Phase 4.4G read/unread).
-- -----------------------------------------------------------------------------
alter table public.ai_conversations
  add column if not exists read_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. Outbound message source + operator idempotency key.
-- -----------------------------------------------------------------------------
alter table public.channel_outbound_messages
  add column if not exists source text not null default 'assistant'
    check (source in ('assistant', 'operator'));

alter table public.channel_outbound_messages
  add column if not exists client_message_id uuid;

-- Exactly-once operator sends: one (business, conversation, client key) row.
-- 'assistant' rows are unaffected (they keep the existing
-- channel_outbound_dedupe_uidx on channel_message_id + ai_message_id).
create unique index if not exists channel_outbound_operator_dedupe_uidx
  on public.channel_outbound_messages (business_id, conversation_id, client_message_id)
  where (source = 'operator');

-- -----------------------------------------------------------------------------
-- 3. Inbox retrieval indexes: per-conversation activity, newest first.
-- -----------------------------------------------------------------------------
create index if not exists channel_messages_inbox_idx
  on public.channel_messages (business_id, conversation_id, created_at desc);

create index if not exists channel_outbound_inbox_idx
  on public.channel_outbound_messages (business_id, conversation_id, created_at desc);
