-- =============================================================================
-- 011_channels_outbound.sql
-- Phase 4.4D: Outbound Channel Delivery.
--
-- Turns the 4.4C assistant output into an outbound delivery queue backed by a
-- real table (channel_outbound_messages) with a claim/idempotency protocol that
-- mirrors the 4.4C inbound AI lifecycle columns:
--
--   status              'queued'   = awaiting a worker
--                      'processing'= claimed, in flight (lease held)
--                      'sent'      = terminal success
--                      'failed'    = terminal for this attempt (retryable by
--                                    config), never re-claimed past max attempts
--   attempt_count       monotonic counter, incremented atomically on each claim
--   claimed_at          lease start; stale-processing rows past the TTL and
--                       failed rows past the retry delay become re-claimable
--   last_error          safe structured failure {code,message,retryable,attempt}
--                       -- NEVER raw provider payloads or secrets
--
-- Exactly-once enqueue: a UNIQUE (business_id, channel_message_id,
-- ai_message_id) means one assistant turn enqueues at most one outbound row,
-- even if the 4.4C completion path is triggered concurrently. Provider delivery
-- is at-least-once (Telegram/Meta expose no client idempotency key), so a lost
-- response after a successful send can still duplicate a message; that is an
-- explicit, documented trade-off.
--
-- Outbound credentials live in Vault, separate from the inbound webhook
-- secret: channel_connections.outbound_secret_id references a second Vault
-- secret, and the only way to read it is the get_channel_outbound_secret RPC
-- (security-definer, service_role only — business sessions can never resolve
-- it). For Telegram the outbound secret is the bot token; for Meta channels it
-- is the page/IG user access token. Email/X/TikTok have no outbound path in
-- this phase and their adapters fail closed; no secret is ever read for them.
--
-- Security posture:
--   * member RLS is select-only on channel_outbound_messages (no member DML),
--     exactly like channel_messages.
--   * every row is business-scoped and the worker queries are business-scoped.
--   * last_error is CHECK-constrained to a jsonb object.
--   * no secrets in rows, audit events, logs or error fields.
--
-- Does NOT touch migrations 001-010.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Outbound message queue table.
--    FK links: conversation, inbound trigger (channel_message_id), assistant
--    transcript message (ai_message_id), recipient identity.
-- -----------------------------------------------------------------------------
create table if not exists public.channel_outbound_messages (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  channel text not null check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email')),
  channel_connection_id uuid not null,
  channel_identity_id uuid,
  conversation_id uuid,
  channel_message_id uuid,
  ai_message_id uuid,
  external_recipient_id text not null,
  message_type text not null default 'text'
    check (message_type in ('text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts', 'unsupported')),
  text text not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'sent', 'failed')),
  attempt_count integer not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  last_error jsonb check (jsonb_typeof(last_error) = 'object'),
  external_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channel_outbound_messages_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint channel_outbound_messages_connection_fkey
    foreign key (channel_connection_id) references public.channel_connections(id) on delete cascade,
  constraint channel_outbound_messages_identity_fkey
    foreign key (channel_identity_id) references public.channel_identities(id) on delete set null,
  constraint channel_outbound_messages_conversation_fkey
    foreign key (conversation_id) references public.ai_conversations(id) on delete set null,
  constraint channel_outbound_messages_channel_message_fkey
    foreign key (channel_message_id) references public.channel_messages(id) on delete set null,
  constraint channel_outbound_messages_ai_message_fkey
    foreign key (ai_message_id) references public.ai_messages(id) on delete set null
);

-- Exactly-once enqueue: one (business, inbound trigger, assistant message)
-- triple enqueues at most one outbound row. Postgres unique treats NULLs as
-- distinct, and the bridge always sets both links, so duplicate enqueues are
-- rejected rather than double-delivered.
create unique index if not exists channel_outbound_dedupe_uidx
  on public.channel_outbound_messages (business_id, channel_message_id, ai_message_id);

-- Pending-work scan for the outbound worker: (business_id, status, claimed_at)
-- backs the queued/stale-processing/retryable-failed eligibility queries and
-- stays small because claimed rows leave the common predicates.
create index if not exists channel_outbound_pending_idx
  on public.channel_outbound_messages (business_id, status, claimed_at)
  where (status in ('queued', 'processing', 'failed'));

create index if not exists channel_outbound_identity_idx on public.channel_outbound_messages(channel_identity_id);
create index if not exists channel_outbound_conversation_idx on public.channel_outbound_messages(conversation_id);
create index if not exists channel_outbound_channel_message_idx on public.channel_outbound_messages(channel_message_id);
create index if not exists channel_outbound_ai_message_idx on public.channel_outbound_messages(ai_message_id);

-- -----------------------------------------------------------------------------
-- 2. Outbound credential slot on channel_connections.
--    Separate Vault reference for the outbound token, so inbound webhook
--    secrets and outbound credentials can be rotated independently.
-- -----------------------------------------------------------------------------
alter table public.channel_connections
  add column if not exists outbound_secret_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_connections'::regclass
      and conname = 'channel_connections_outbound_secret_fkey'
  ) then
    alter table public.channel_connections
      add constraint channel_connections_outbound_secret_fkey
      foreign key (outbound_secret_id) references vault.secrets(id) on delete set null;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 3. get_channel_outbound_secret: the ONLY way to read a connection's outbound
--    credential. Security-definer, granted to service_role only, exactly like
--    get_channel_secret. Business sessions can never resolve it.
-- -----------------------------------------------------------------------------
create or replace function public.get_channel_outbound_secret(p_connection_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret_id uuid;
  v_secret text;
begin
  select outbound_secret_id into v_secret_id
  from public.channel_connections
  where id = p_connection_id;

  if v_secret_id is null then
    return null;
  end if;

  select decrypted_secret::text into v_secret
  from vault.decrypted_secrets
  where id = v_secret_id;

  return v_secret;
end;
$$;

revoke execute on function public.get_channel_outbound_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_channel_outbound_secret(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 4. Row level security.
--    Members read the outbound log; writes are service-role only (no member
--    DML policies), so members never see last_error contents through RLS.
-- -----------------------------------------------------------------------------
alter table public.channel_outbound_messages enable row level security;

drop policy if exists "channel_outbound_messages viewable to business members" on public.channel_outbound_messages;
create policy "channel_outbound_messages viewable to business members"
  on public.channel_outbound_messages
  for select using (public.is_business_member(business_id));

-- -----------------------------------------------------------------------------
-- 5. updated_at trigger (the outbound table is mutable).
-- -----------------------------------------------------------------------------
drop trigger if exists channel_outbound_messages_updated_at on public.channel_outbound_messages;
create trigger channel_outbound_messages_updated_at
  before update on public.channel_outbound_messages
  for each row execute procedure public.update_updated_at_column();
