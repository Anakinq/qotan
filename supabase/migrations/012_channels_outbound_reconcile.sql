-- =============================================================================
-- 012_channels_outbound_reconcile.sql
-- Phase 4.4D follow-up: reconcile channel_outbound_messages to the 011 spec.
--
-- Symptom: running 011_channels_outbound.sql against the live database fails
-- with
--
--   ERROR: 42703: column "channel_message_id" does not exist
--
-- Cause: channel_outbound_messages already exists (created by an earlier draft
-- during live testing) but WITHOUT the channel_message_id column. Because 011
-- uses `create table if not exists`, the existing table is left untouched, and
-- the later index on (business_id, channel_message_id, ai_message_id) then
-- references a column that is not there. The failed script is atomic (one
-- editor transaction, rolled back on error), so none of 011 took effect.
--
-- Fix: this migration converges channel_outbound_messages (and the 011
-- outbound-secret plumbing on channel_connections) to exactly the shape 011
-- intends. Every statement is idempotent: it is a no-op on a database where
-- 011 ran cleanly, and it repairs any stale table regardless of which columns,
-- constraints, indexes or policies are missing.
--
-- Does NOT touch migrations 001-011.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columns. Mirror the 011 CREATE TABLE definition. `add column if not
--    exists` skips columns that already exist, so this both repairs the stale
--    table and is a safe no-op on a fresh one.
-- -----------------------------------------------------------------------------
alter table public.channel_outbound_messages
  add column if not exists id uuid primary key default uuid_generate_v4(),
  add column if not exists business_id uuid not null,
  add column if not exists channel text not null check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email')),
  add column if not exists channel_connection_id uuid not null,
  add column if not exists channel_identity_id uuid,
  add column if not exists conversation_id uuid,
  add column if not exists channel_message_id uuid,
  add column if not exists ai_message_id uuid,
  add column if not exists external_recipient_id text not null,
  add column if not exists message_type text not null default 'text'
    check (message_type in ('text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts', 'unsupported')),
  add column if not exists text text not null,
  add column if not exists status text not null default 'queued'
    check (status in ('queued', 'processing', 'sent', 'failed')),
  add column if not exists attempt_count integer not null default 0,
  add column if not exists claimed_at timestamptz,
  add column if not exists sent_at timestamptz,
  add column if not exists failed_at timestamptz,
  add column if not exists last_error jsonb check (jsonb_typeof(last_error) = 'object'),
  add column if not exists external_message_id text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- -----------------------------------------------------------------------------
-- 2. Foreign keys. PG has no `add constraint if not exists`, so guard each one
--    through pg_constraint, matching the 010/011 convention.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and conname = 'channel_outbound_messages_business_fkey'
  ) then
    alter table public.channel_outbound_messages
      add constraint channel_outbound_messages_business_fkey
      foreign key (business_id) references public.businesses(id) on delete cascade;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and conname = 'channel_outbound_messages_connection_fkey'
  ) then
    alter table public.channel_outbound_messages
      add constraint channel_outbound_messages_connection_fkey
      foreign key (channel_connection_id) references public.channel_connections(id) on delete cascade;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and conname = 'channel_outbound_messages_identity_fkey'
  ) then
    alter table public.channel_outbound_messages
      add constraint channel_outbound_messages_identity_fkey
      foreign key (channel_identity_id) references public.channel_identities(id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and conname = 'channel_outbound_messages_conversation_fkey'
  ) then
    alter table public.channel_outbound_messages
      add constraint channel_outbound_messages_conversation_fkey
      foreign key (conversation_id) references public.ai_conversations(id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and conname = 'channel_outbound_messages_channel_message_fkey'
  ) then
    alter table public.channel_outbound_messages
      add constraint channel_outbound_messages_channel_message_fkey
      foreign key (channel_message_id) references public.channel_messages(id) on delete set null;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and conname = 'channel_outbound_messages_ai_message_fkey'
  ) then
    alter table public.channel_outbound_messages
      add constraint channel_outbound_messages_ai_message_fkey
      foreign key (ai_message_id) references public.ai_messages(id) on delete set null;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Indexes. Drop + recreate so a stale index (wrong predicate, non-unique
--    dedupe index, etc.) converges to the 011 definition instead of surviving
--    an `if not exists` name collision.
-- -----------------------------------------------------------------------------
drop index if exists channel_outbound_dedupe_uidx;
create unique index channel_outbound_dedupe_uidx
  on public.channel_outbound_messages (business_id, channel_message_id, ai_message_id);

drop index if exists channel_outbound_pending_idx;
create index channel_outbound_pending_idx
  on public.channel_outbound_messages (business_id, status, claimed_at)
  where (status in ('queued', 'processing', 'failed'));

drop index if exists channel_outbound_identity_idx;
create index channel_outbound_identity_idx on public.channel_outbound_messages(channel_identity_id);

drop index if exists channel_outbound_conversation_idx;
create index channel_outbound_conversation_idx on public.channel_outbound_messages(conversation_id);

drop index if exists channel_outbound_channel_message_idx;
create index channel_outbound_channel_message_idx on public.channel_outbound_messages(channel_message_id);

drop index if exists channel_outbound_ai_message_idx;
create index channel_outbound_ai_message_idx on public.channel_outbound_messages(ai_message_id);

-- -----------------------------------------------------------------------------
-- 4. Row level security.
-- -----------------------------------------------------------------------------
alter table public.channel_outbound_messages enable row level security;

drop policy if exists "channel_outbound_messages viewable to business members" on public.channel_outbound_messages;
create policy "channel_outbound_messages viewable to business members"
  on public.channel_outbound_messages
  for select using (public.is_business_member(business_id));

-- -----------------------------------------------------------------------------
-- 5. updated_at trigger.
-- -----------------------------------------------------------------------------
drop trigger if exists channel_outbound_messages_updated_at on public.channel_outbound_messages;
create trigger channel_outbound_messages_updated_at
  before update on public.channel_outbound_messages
  for each row execute procedure public.update_updated_at_column();

-- -----------------------------------------------------------------------------
-- 6. Outbound credential slot on channel_connections (011 section 2) and the
--    get_channel_outbound_secret RPC (011 section 3). Re-running these is safe:
--    create or replace / guarded constraint / idempotent grants.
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
