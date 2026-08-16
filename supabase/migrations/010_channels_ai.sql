-- =============================================================================
-- 010_channels_ai.sql
-- Phase 4.4C: AI Processing of Inbound Channel Messages.
--
-- Connects the channel pipeline (4.4A) to the AI customer agent (4.3) WITHOUT
-- introducing a separate queue table: each channel_messages row IS the work
-- unit. The row's lifecycle columns give the AI worker a claim/idempotency
-- protocol that stays correct under concurrent webhook deliveries:
--
--   ai_status            NULL        = not yet claimed (pending work)
--                        'processing'= claimed, in flight (lease held)
--                        'completed' = assistant turn recorded, never reprocessed
--                        'failed'    = terminal for this attempt (retryable by
--                                      config), never re-claimed past max attempts
--   ai_attempt_count     monotonic counter, incremented atomically on each claim
--   ai_claimed_at        lease start; stale-processing rows past the TTL and
--                        failed rows past the retry delay become re-claimable
--   ai_error             safe structured failure {code,message,retryable,attempt}
--                        -- NEVER raw provider payloads or secrets
--   ai_user_message_id / ai_assistant_message_id
--                        links to the ai_messages transcript rows written by
--                        runAgentTurn, so the channel row owns its AI output
--
-- Security posture:
--   * All columns are server/service-role written only; member RLS for
--     channel_messages remains select-only (no member DML added here), so
--     members never read ai_error or the transcript links through RLS.
--   * ai_error is CHECK-constrained to a jsonb object to keep the shape tight.
--   * The partial index (business_id, ai_status) WHERE ai_status IS NULL backs
--     the worker's "pending work" scan and stays tiny because claimed rows move
--     out of the partial predicate.
--
-- Does NOT touch migrations 001-009. In particular it adds NO outbound message
-- infrastructure, NO queue/worker tables, and NO RLS changes: outbound delivery
-- (sendMessage, channel_outbound_messages) is deliberately Phase 4.4D.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. AI lifecycle columns on channel_messages.
--    Existing rows get ai_status NULL (never retroactively eligible).
-- -----------------------------------------------------------------------------
alter table public.channel_messages
  add column if not exists ai_status text
    check (ai_status in ('processing', 'completed', 'failed')),
  add column if not exists ai_attempt_count integer not null default 0,
  add column if not exists ai_claimed_at timestamptz,
  add column if not exists ai_error jsonb check (jsonb_typeof(ai_error) = 'object'),
  add column if not exists ai_user_message_id uuid,
  add column if not exists ai_assistant_message_id uuid;

-- -----------------------------------------------------------------------------
-- 2. Transcript links. on delete set null: deleting an AI message never
--    cascades into the channel log. (PG has no `add constraint if not exists`,
--    so guard idempotency explicitly.)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_messages'::regclass
      and conname = 'channel_messages_ai_user_message_fkey'
  ) then
    alter table public.channel_messages
      add constraint channel_messages_ai_user_message_fkey
      foreign key (ai_user_message_id) references public.ai_messages(id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_messages'::regclass
      and conname = 'channel_messages_ai_assistant_message_fkey'
  ) then
    alter table public.channel_messages
      add constraint channel_messages_ai_assistant_message_fkey
      foreign key (ai_assistant_message_id) references public.ai_messages(id) on delete set null;
  end if;
end $$;

-- Pending-work scan for the AI worker: cheap, and rows leave the index the
-- moment they are claimed.
create index if not exists channel_messages_ai_pending_idx
  on public.channel_messages (business_id, ai_status)
  where (ai_status is null);

-- -----------------------------------------------------------------------------
-- 3. No RLS changes.
--    channel_messages stays select-only for members (009); every mutation here
--    is performed by the service role and therefore bypasses RLS. Members never
--    see ai_error contents or transcript links through any policy.
-- -----------------------------------------------------------------------------
