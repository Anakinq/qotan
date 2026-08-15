-- =============================================================================
-- 009_channels.sql
-- Phase 4.4A: Channel Architecture & Identity Foundation.
--
-- A GENERIC multi-channel foundation. There are NO provider adapters, webhook
-- routes or provider-specific columns here: every external channel (web,
-- telegram, whatsapp, instagram, facebook, x, tiktok, email) is represented by
-- the same three tenant-isolated tables:
--
--   channel_connections   one row per business+channel. Holds lifecycle state
--                         (enabled, status, activity timestamps) plus a Vault
--                         secret REFERENCE for webhook verification. Never
--                         stores secrets inline. config_metadata holds safe
--                         structured config only — NEVER credentials.
--   channel_identities    external sender identity -> (optional) customer.
--                         Server-controlled only (never client-supplied).
--                         customer_id is nullable ON PURPOSE: an unresolved
--                         identity is NOT an authorized customer and is never
--                         auto-created.
--   channel_messages      normalized inbound message log + the idempotency
--                         authority. Dedupe is enforced by a UNIQUE PARTIAL
--                         index on (business_id, channel_connection_id,
--                         external_message_id), so even concurrent webhook
--                         deliveries cannot create duplicate rows.
--
-- ai_conversations: channel check is widened to the 8 conceptual types and the
-- existing partial unique index on (business_id, channel, external_id) maps
-- external conversations deterministically (external_id is the identity-scoped
-- key channel_identity:<id>, so one external sender -> one Qotan conversation).
--
-- Security posture:
--   * Every table carries business_id and is tenant-scoped by RLS.
--   * Business members READ channel data; managers manage channel_connections.
--   * channel_identities / channel_messages are written ONLY by the server
--     through the service role (RLS exposes no insert/update/delete), so an
--     external identity or message row can never be forged by a tenant session.
--   * Secrets live in vault.secrets; the only way to read one is the
--     get_channel_secret(p_connection_id) RPC, security-definer and granted to
--     the service role alone. Business sessions can never resolve secrets.
--
-- Does NOT touch migrations 001-008, in particular integration_connections and
-- integration_audit_logs (payment integrations) are left exactly as-is.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. channel_connections: generic per-business, per-channel lifecycle state.
-- -----------------------------------------------------------------------------
create table if not exists public.channel_connections (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  channel text not null check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email')),
  display_name text not null,
  external_account_id text,
  status text not null default 'disconnected'
    check (status in ('connected', 'disconnected', 'error')),
  enabled boolean not null default true,
  config_metadata jsonb not null default '{}' check (jsonb_typeof(config_metadata) = 'object'),
  webhook_secret_id uuid,
  last_error text,
  last_error_at timestamptz,
  last_webhook_at timestamptz,
  last_outbound_at timestamptz,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channel_connections_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint channel_connections_webhook_secret_fkey
    foreign key (webhook_secret_id) references vault.secrets(id) on delete set null,
  constraint channel_connections_business_channel_uidx
    unique (business_id, channel)
);

-- 4.4A has no provider adapters yet, so an enabled connection is 'disconnected'
-- by default; connect/verify wiring arrives with the provider adapters (4.4B+).
create index if not exists channel_connections_business_enabled_idx
  on public.channel_connections (business_id, enabled);

-- -----------------------------------------------------------------------------
-- 2. channel_identities: external sender -> (optional) customer, server-only.
-- -----------------------------------------------------------------------------
create table if not exists public.channel_identities (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  channel_connection_id uuid not null,
  channel text not null check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email')),
  external_user_id text not null,
  external_username text,
  display_name text,
  customer_id uuid,
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channel_identities_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint channel_identities_connection_fkey
    foreign key (channel_connection_id) references public.channel_connections(id) on delete cascade,
  constraint channel_identities_customer_fkey
    foreign key (customer_id) references public.customers(id) on delete set null,
  constraint channel_identities_connection_user_uidx
    unique (business_id, channel_connection_id, external_user_id)
);

create index if not exists channel_identities_customer_idx on public.channel_identities(customer_id);
create index if not exists channel_identities_connection_idx on public.channel_identities(business_id, channel_connection_id);

-- Defensive integrity: an identity's channel must always match its connection.
create or replace function public.channel_identities_channel_matches_connection()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_connection_channel text;
begin
  select channel into v_connection_channel
  from public.channel_connections
  where id = new.channel_connection_id;

  if v_connection_channel is null then
    raise exception 'channel_connection_id % does not exist', new.channel_connection_id;
  end if;

  if v_connection_channel <> new.channel then
    raise exception 'channel % does not match channel_connection channel %', new.channel, v_connection_channel;
  end if;

  return new;
end;
$$;

drop trigger if exists channel_identities_channel_matches_connection_trigger on public.channel_identities;
create trigger channel_identities_channel_matches_connection_trigger
  before insert or update on public.channel_identities
  for each row execute procedure public.channel_identities_channel_matches_connection();

-- -----------------------------------------------------------------------------
-- 3. channel_messages: normalized inbound log + idempotency authority.
-- -----------------------------------------------------------------------------
create table if not exists public.channel_messages (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  channel text not null check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email')),
  channel_connection_id uuid not null,
  channel_identity_id uuid,
  conversation_id uuid,
  external_message_id text not null,
  external_conversation_id text,
  direction text not null default 'inbound' check (direction in ('inbound', 'outbound')),
  message_type text not null default 'text'
    check (message_type in ('text', 'image', 'document', 'audio', 'video', 'sticker', 'location', 'contacts', 'unsupported')),
  text text,
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  status text not null default 'received'
    check (status in ('received', 'processed', 'failed', 'deduplicated', 'rejected', 'unsupported')),
  error text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint channel_messages_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint channel_messages_connection_fkey
    foreign key (channel_connection_id) references public.channel_connections(id) on delete cascade,
  constraint channel_messages_identity_fkey
    foreign key (channel_identity_id) references public.channel_identities(id) on delete set null,
  constraint channel_messages_conversation_fkey
    foreign key (conversation_id) references public.ai_conversations(id) on delete set null
);

-- Idempotency guard: at most one row per (business, connection, message id).
-- The partial predicate means an empty placeholder id never collides.
create unique index if not exists channel_messages_dedupe_uidx
  on public.channel_messages (business_id, channel_connection_id, external_message_id)
  where (external_message_id <> '');

create index if not exists channel_messages_business_created
  on public.channel_messages (business_id, channel_connection_id, created_at desc);
create index if not exists channel_messages_conversation_idx on public.channel_messages(conversation_id);
create index if not exists channel_messages_identity_idx on public.channel_messages(channel_identity_id);

-- -----------------------------------------------------------------------------
-- 4. ai_conversations: widen channel check to the 8 conceptual types.
-- -----------------------------------------------------------------------------
-- The original inline check from 006 was auto-named ai_conversations_channel_check
-- and Postgres renders `channel in (...)` as `channel = ANY (ARRAY[...])`, so
-- match on the constraint name or any channel-related check.
do $$
declare v_name text;
begin
  for v_name in
    select conname
    from pg_constraint
    where conrelid = 'public.ai_conversations'::regclass
      and contype = 'c'
      and (conname = 'ai_conversations_channel_check' or pg_get_constraintdef(oid) like '%channel%')
  loop
    execute format('alter table public.ai_conversations drop constraint %I', v_name);
  end loop;
end $$;

alter table public.ai_conversations
  add constraint ai_conversations_channel_check
  check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email'));

-- Deterministic external conversation mapping (identity-scoped key). Recreated
-- if it ever existed with a different shape; `if not exists` keeps it idempotent.
create unique index if not exists ai_conversations_channel_external_uidx
  on public.ai_conversations (business_id, channel, external_id)
  where (external_id is not null and external_id <> '');

-- -----------------------------------------------------------------------------
-- 5. get_channel_secret: the ONLY way to read a connection's Vault secret.
--    Security-definer, granted to service_role only. Business sessions can
--    never resolve a secret through this function or any other path.
-- -----------------------------------------------------------------------------
create or replace function public.get_channel_secret(p_connection_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret_id uuid;
  v_secret text;
begin
  select webhook_secret_id into v_secret_id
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

revoke execute on function public.get_channel_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_channel_secret(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Row level security.
--    Members read; managers manage connections; identities and messages are
--    written only by the service role (no member DML policies at all).
-- -----------------------------------------------------------------------------
alter table public.channel_connections enable row level security;
alter table public.channel_identities enable row level security;
alter table public.channel_messages enable row level security;

drop policy if exists "channel_connections viewable to business members" on public.channel_connections;
create policy "channel_connections viewable to business members"
  on public.channel_connections
  for select using (public.is_business_member(business_id));

drop policy if exists "channel_connections manageable by owners and admins" on public.channel_connections;
create policy "channel_connections manageable by owners and admins"
  on public.channel_connections
  for all using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

drop policy if exists "channel_identities viewable to business members" on public.channel_identities;
create policy "channel_identities viewable to business members"
  on public.channel_identities
  for select using (public.is_business_member(business_id));

drop policy if exists "channel_messages viewable to business members" on public.channel_messages;
create policy "channel_messages viewable to business members"
  on public.channel_messages
  for select using (public.is_business_member(business_id));

-- -----------------------------------------------------------------------------
-- 7. updated_at triggers for the mutable channel tables.
--    channel_messages is append-only by design (no updated_at).
-- -----------------------------------------------------------------------------
drop trigger if exists channel_connections_updated_at on public.channel_connections;
create trigger channel_connections_updated_at
  before update on public.channel_connections
  for each row execute procedure public.update_updated_at_column();

drop trigger if exists channel_identities_updated_at on public.channel_identities;
create trigger channel_identities_updated_at
  before update on public.channel_identities
  for each row execute procedure public.update_updated_at_column();
