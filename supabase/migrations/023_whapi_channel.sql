-- =============================================================================
-- 023_whapi_channel.sql
-- Add 'whapi' (Whapi.Cloud — an alternative WhatsApp gateway) as a first-class
-- Qotan channel.
--
-- Whapi is a SEPARATE channel type from 'whatsapp' (Meta). A business can have
-- at most one 'whatsapp' connection AND at most one 'whapi' connection, each
-- sharing the exact same generic channel_connections lifecycle. Credentials
-- reuse the existing Vault plumbing (011):
--
--   * webhook_secret_id  -> the Whapi webhook secret/token (verification)
--   * outbound_secret_id -> the Whapi API token (Authorization: Bearer)
--   * external_account_id-> the Whapi channel/account id
--
-- No new columns or tables are introduced. This migration only widens the
-- inline channel CHECK constraints (added in 009/011) to include 'whapi', so
-- channel_connections / channel_identities / channel_messages /
-- channel_outbound_messages / ai_conversations can hold whapi rows.
--
-- The ai_conversations constraint (009 section 4) is recreated the same way.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. channel_connections.channel — drop the 009 auto-named check, re-add wide.
-- -----------------------------------------------------------------------------
do $$
declare v_name text;
begin
  for v_name in
    select conname
    from pg_constraint
    where conrelid = 'public.channel_connections'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%channel%'
      and contype = 'c'
  loop
    execute format('alter table public.channel_connections drop constraint %I', v_name);
  end loop;
end $$;

alter table public.channel_connections
  add constraint channel_connections_channel_check
  check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi'));

-- -----------------------------------------------------------------------------
-- 2. channel_identities.channel — drop the 009 auto-named check, re-add wide.
-- -----------------------------------------------------------------------------
do $$
declare v_name text;
begin
  for v_name in
    select conname
    from pg_constraint
    where conrelid = 'public.channel_identities'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%channel%'
  loop
    execute format('alter table public.channel_identities drop constraint %I', v_name);
  end loop;
end $$;

alter table public.channel_identities
  add constraint channel_identities_channel_check
  check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi'));

-- -----------------------------------------------------------------------------
-- 3. channel_messages.channel — drop the 009 auto-named check, re-add wide.
-- -----------------------------------------------------------------------------
do $$
declare v_name text;
begin
  for v_name in
    select conname
    from pg_constraint
    where conrelid = 'public.channel_messages'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%channel%'
  loop
    execute format('alter table public.channel_messages drop constraint %I', v_name);
  end loop;
end $$;

alter table public.channel_messages
  add constraint channel_messages_channel_check
  check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi'));

-- -----------------------------------------------------------------------------
-- 4. channel_outbound_messages.channel — drop the 011 auto-named check, re-add
--    wide.
-- -----------------------------------------------------------------------------
do $$
declare v_name text;
begin
  for v_name in
    select conname
    from pg_constraint
    where conrelid = 'public.channel_outbound_messages'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%channel%'
  loop
    execute format('alter table public.channel_outbound_messages drop constraint %I', v_name);
  end loop;
end $$;

alter table public.channel_outbound_messages
  add constraint channel_outbound_messages_channel_check
  check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi'));

-- -----------------------------------------------------------------------------
-- 5. ai_conversations.channel — widen the 009 constraint like 009 did.
-- -----------------------------------------------------------------------------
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
  check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email', 'whapi'));
