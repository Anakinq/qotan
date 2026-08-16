-- =============================================================================
-- 013_channels_management.sql
-- Phase 4.4F: Omnichannel Channel Management & Connection Control.
--
-- Adds the connection-management layer on top of the 4.4A-4.4E schema WITHOUT
-- touching the queue, ingest or provider tables:
--
--   * lifecycle: status is widened to the full
--       DISCONNECTED -> CONFIGURING -> CONNECTED -> DISCONNECTING -> DISCONNECTED
--     cycle ('error' remains the fail-closed terminal for a failed verify).
--     Transitions are enforced in the service layer (lib/channels/lifecycle),
--     never by manager PATCH.
--   * health: health_status ('healthy' | 'degraded' | 'error' | 'unknown') is
--     a SEPARATE axis from lifecycle — a connected connection can still be
--     degraded or erroring. 'unknown' is the explicit default until a health
--     check has verified the connection. last_health_check_at records when.
--   * settings: inbound_enabled / outbound_enabled per-direction switches that
--     fail CLOSED in the ingest guard and the outbound bridge.
--
-- No new tables, no RLS changes (the new columns ride the existing
-- channel_connections policies), no secret changes.
-- Does NOT touch migrations 001-012.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Widen the lifecycle status check to the full 4.4F cycle.
--    The 009 auto-named constraint (channel_connections_status_check) is
--    dropped generically by column reference, then re-added idempotently.
-- -----------------------------------------------------------------------------
do $$
declare v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    join pg_attribute a
      on a.attrelid = c.conrelid
     and a.attnum = any (c.conkey)
    where c.conrelid = 'public.channel_connections'::regclass
      and c.contype = 'c'
      and a.attname = 'status'
  loop
    execute format('alter table public.channel_connections drop constraint %I', v_name);
  end loop;
end $$;

alter table public.channel_connections
  add constraint channel_connections_status_check
  check (status in ('connected', 'disconnected', 'error', 'configuring', 'disconnecting'));

-- -----------------------------------------------------------------------------
-- 2. Health axis: separate from lifecycle status. 'unknown' is the explicit
--    default — a connection is unverified until a health check proves it.
-- -----------------------------------------------------------------------------
alter table public.channel_connections
  add column if not exists health_status text not null default 'unknown'
    check (health_status in ('healthy', 'degraded', 'error', 'unknown'));

alter table public.channel_connections
  add column if not exists last_health_check_at timestamptz;

-- Pending-work scan for the health surface: which businesses have unhealthy
-- connections, scoped by business like every other channel index.
create index if not exists channel_connections_health_idx
  on public.channel_connections (business_id, health_status);

-- -----------------------------------------------------------------------------
-- 3. Per-direction settings. Both default to ON so existing connections keep
--    their 4.4E behavior; turning a direction off fails closed at the guard
--    layer (inbound ingest / outbound bridge) — never here.
-- -----------------------------------------------------------------------------
alter table public.channel_connections
  add column if not exists inbound_enabled boolean not null default true;

alter table public.channel_connections
  add column if not exists outbound_enabled boolean not null default true;
