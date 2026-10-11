-- ============================================================
-- COMBINED MIGRATIONS 021-033 (complete)
-- Generated: 2026-10-11 14:07:20
-- ============================================================

-- ============================================================
-- 021_business_onboarding.sql
-- ============================================================
-- Phase 20: Business onboarding state for QOTAN Activation
-- One column per business, default not_started for new businesses.
-- Existing businesses (created before this migration) are marked completed so they never see the tour.

alter table public.businesses
  add column if not exists onboarding_state text not null default 'not_started'
  check (onboarding_state in ('not_started','activating','command_center','customers','knowledge','teach_qotan','automations','command_console','first_ai_interaction','complete','skipped'));

-- Backfill: mark businesses older than 1 hour as complete (existing users must NOT be forced)
update public.businesses
  set onboarding_state = 'complete'
  where onboarding_state = 'not_started'
    and created_at < now() - interval '1 hour';

-- Ensure new businesses start as not_started (default already, but explicit for clarity)
comment on column public.businesses.onboarding_state is 'QOTAN activation tour state machine: not_started â†’ activating â†’ â€¦ â†’ complete/skipped';

-- RLS: businesses already have update policy for owners/admins; onboarding_state inherits that.
-- No extra policy needed.




-- ============================================================
-- 022_platform_owner.sql
-- ============================================================
-- 022_platform_owner.sql â€” QOTAN Platform Owner/Admin Console
-- Adds platform-level authorization and audit infrastructure.
-- Reuses existing businesses/profiles/auth; no duplication.

-- ---------------------------------------------------------------------------
-- PLATFORM ADMINS â€” platform-level roles (separate from business_members)
-- ---------------------------------------------------------------------------
create table if not exists public.platform_admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null check (role in ('qotan_owner','qotan_admin')),
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_platform_admins_role on public.platform_admins(role);

comment on table public.platform_admins is 'Platform-level owners/admins for QOTAN SaaS â€” separate from per-business roles';

-- updated_at trigger
drop trigger if exists platform_admins_updated_at on public.platform_admins;
create trigger platform_admins_updated_at before update on public.platform_admins
for each row execute procedure public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- PLATFORM AUDIT LOGS â€” owner/admin sensitive actions
-- ---------------------------------------------------------------------------
create table if not exists public.platform_audit_logs (
  id uuid primary key default uuid_generate_v4(),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text,
  action text not null,
  target_type text,
  target_id text,
  business_id uuid references public.businesses(id) on delete set null,
  metadata jsonb not null default '{}',
  ip_address text,
  created_at timestamptz not null default now()
);
create index if not exists idx_platform_audit_business on public.platform_audit_logs(business_id);
create index if not exists idx_platform_audit_actor on public.platform_audit_logs(actor_id);
create index if not exists idx_platform_audit_action on public.platform_audit_logs(action);
create index if not exists idx_platform_audit_created on public.platform_audit_logs(created_at desc);

-- ---------------------------------------------------------------------------
-- PLATFORM SETTINGS â€” single row key/value store for QOTAN configuration
-- ---------------------------------------------------------------------------
create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
-- seed defaults
insert into public.platform_settings(key, value) values
  ('platform_name', '"QOTAN"'::jsonb),
  ('support_email', 'null'::jsonb),
  ('maintenance_mode', 'false'::jsonb),
  ('feature_teach_qotan', 'true'::jsonb),
  ('feature_automations', 'true'::jsonb),
  ('feature_ai', 'true'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- HELPERS â€” platform role checks (SECURITY DEFINER to bypass RLS)
-- ---------------------------------------------------------------------------
create or replace function public.is_platform_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.platform_admins where user_id = auth.uid() and role = 'qotan_owner');
$$;
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.platform_admins where user_id = auth.uid() and role in ('qotan_owner','qotan_admin'));
$$;
create or replace function public.is_platform_member(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  -- platform admins implicitly can view any business via API, but this helper is for RLS on business tables â€” not needed.
  select false;
$$;

revoke execute on function public.is_platform_owner() from public, anon;
revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_owner() to authenticated;
grant execute on function public.is_platform_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.platform_admins enable row level security;
alter table public.platform_audit_logs enable row level security;
alter table public.platform_settings enable row level security;

-- Only platform owners can manage admins; admins can read
drop policy if exists "platform_admins owner manage" on public.platform_admins;
create policy "platform_admins owner manage" on public.platform_admins for all
using (public.is_platform_owner()) with check (public.is_platform_owner());
drop policy if exists "platform_admins admin view" on public.platform_admins;
create policy "platform_admins admin view" on public.platform_admins for select
using (public.is_platform_admin());

-- Audit logs: platform admins can read, only platform owner/admin inserts via service role (but allow insert via RLS for server-side helper)
drop policy if exists "platform_audit viewable by platform admins" on public.platform_audit_logs;
create policy "platform_audit viewable by platform admins" on public.platform_audit_logs for select
using (public.is_platform_admin());
drop policy if exists "platform_audit insertable by platform admins" on public.platform_audit_logs;
create policy "platform_audit insertable by platform admins" on public.platform_audit_logs for insert
with check (public.is_platform_admin());

-- Settings: readable by platform admins, writable by owners
drop policy if exists "platform_settings readable by platform admins" on public.platform_settings;
create policy "platform_settings readable by platform admins" on public.platform_settings for select
using (public.is_platform_admin());
drop policy if exists "platform_settings writable by owners" on public.platform_settings;
create policy "platform_settings writable by owners" on public.platform_settings for all
using (public.is_platform_owner()) with check (public.is_platform_owner());

-- ---------------------------------------------------------------------------
-- Business status extension for owner actions (suspended etc.) â€” reuse existing status column
-- Ensure businesses.status supports platform states (original check was active/inactive/archived? Actually 001 had 'active' only)
-- Patch to allow platform states without breaking existing
alter table public.businesses drop constraint if exists businesses_status_check;
alter table public.businesses add constraint businesses_status_check
  check (status in ('active','inactive','archived','suspended','trial','cancelled'));

-- Backfill index for dashboard
create index if not exists idx_businesses_status_created on public.businesses(status, created_at desc);
create index if not exists idx_ai_conversations_business_status on public.ai_conversations(business_id, status);
create index if not exists idx_ai_messages_business_created on public.ai_messages(business_id, created_at desc);




-- ============================================================
-- 023_whapi_channel.sql
-- ============================================================
-- =============================================================================
-- 023_whapi_channel.sql
-- Add 'whapi' (Whapi.Cloud â€” an alternative WhatsApp gateway) as a first-class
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
-- 1. channel_connections.channel â€” drop the 009 auto-named check, re-add wide.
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
-- 2. channel_identities.channel â€” drop the 009 auto-named check, re-add wide.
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
-- 3. channel_messages.channel â€” drop the 009 auto-named check, re-add wide.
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
-- 4. channel_outbound_messages.channel â€” drop the 011 auto-named check, re-add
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
-- 5. ai_conversations.channel â€” widen the 009 constraint like 009 did.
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




-- ============================================================
-- 024_ai_payments.sql
-- ============================================================
-- Migration 024: AI-initiated payments (Phase 3.1/3.2)
--
-- Trusted, server-side RPCs that record a payment intent (a pending row in the
-- payments ledger carrying the provider reference) and finalize it once the
-- provider confirms. These are invoked by the AI gateway (create_payment_link)
-- and by the Paystack webhook â€” never by an end-user session â€” so they are
-- granted to the service role only.
--
-- The amount is ALWAYS read from the order server-side. A caller cannot inject
-- or influence the amount, which keeps "compute money from the order, never from
-- the model or the customer" true at the database boundary.

-- Idempotency / lookup index for webhook reconciliation by provider reference.
create index if not exists idx_payments_provider_reference
  on public.payments (provider, provider_reference);

-- ---------------------------------------------------------------------------
-- record_payment_intent: create a pending payment for an order, computing the
-- amount and currency from the order itself.
-- ---------------------------------------------------------------------------
create or replace function public.record_payment_intent(
  p_business_id uuid,
  p_order_id uuid,
  p_provider text,
  p_provider_reference text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_payment_id uuid;
begin
  if p_provider is null or length(btrim(p_provider)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_provider');
  end if;

  if p_provider_reference is null or length(btrim(p_provider_reference)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_reference');
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_order.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'order_cancelled');
  end if;

  if v_order.payment_status in ('paid', 'refunded') then
    return jsonb_build_object('ok', false, 'error', 'already_paid');
  end if;

  insert into public.payments (business_id, order_id, amount, currency, status, provider, provider_reference)
  values (p_business_id, p_order_id, v_order.total, v_order.currency, 'pending', p_provider, p_provider_reference)
  returning id into v_payment_id;

  -- Reflect "awaiting payment" on the order without disturbing a paid order.
  if v_order.payment_status in ('unpaid', 'failed') then
    update public.orders
    set payment_status = 'pending', updated_at = now()
    where id = p_order_id and business_id = p_business_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_id', v_payment_id,
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'amount', v_order.total,
    'currency', v_order.currency,
    'provider_reference', p_provider_reference
  );
end;
$$;

revoke all on function public.record_payment_intent(uuid, uuid, text, text) from public;
revoke all on function public.record_payment_intent(uuid, uuid, text, text) from anon;
revoke all on function public.record_payment_intent(uuid, uuid, text, text) from authenticated;
grant execute on function public.record_payment_intent(uuid, uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- finalize_payment: settle a previously-recorded intent. Idempotent by
-- (business, provider, reference). On success the order becomes 'paid'; on
-- failure a still-pending order becomes 'failed'. A paid order is never
-- downgraded.
-- ---------------------------------------------------------------------------
create or replace function public.finalize_payment(
  p_business_id uuid,
  p_provider text,
  p_provider_reference text,
  p_status text,
  p_paid_at timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
  v_previous_status text;
  v_order_payment_status text;
begin
  if p_status not in ('successful', 'failed') then
    return jsonb_build_object('ok', false, 'error', 'invalid_status');
  end if;

  select * into v_payment
  from public.payments
  where business_id = p_business_id
    and provider = p_provider
    and provider_reference = p_provider_reference
  order by created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'payment_not_found');
  end if;

  if v_payment.status = 'successful' and p_status = 'successful' then
    return jsonb_build_object(
      'ok', true,
      'unchanged', true,
      'payment_id', v_payment.id,
      'order_id', v_payment.order_id,
      'payment_status', 'paid'
    );
  end if;

  v_previous_status := v_payment.status;

  update public.payments
  set status = p_status,
      paid_at = case when p_status = 'successful' then coalesce(p_paid_at, now()) else paid_at end,
      updated_at = now()
  where id = v_payment.id;

  if p_status = 'successful' then
    update public.orders
    set payment_status = 'paid', updated_at = now()
    where id = v_payment.order_id
      and business_id = p_business_id
      and payment_status not in ('paid', 'refunded');

    v_order_payment_status := 'paid';
  else
    -- Only move a still-pending order to failed; never downgrade a paid one.
    if v_previous_status = 'pending' then
      update public.orders
      set payment_status = 'failed', updated_at = now()
      where id = v_payment.order_id
        and business_id = p_business_id
        and payment_status = 'pending';
    end if;

    v_order_payment_status := 'failed';
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_id', v_payment.id,
    'order_id', v_payment.order_id,
    'payment_status', v_order_payment_status
  );
end;
$$;

revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from public;
revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from anon;
revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from authenticated;
grant execute on function public.finalize_payment(uuid, text, text, text, timestamptz) to service_role;




-- ============================================================
-- 025_order_stock.sql
-- ============================================================
-- Migration 025: confirm order stock on payment (Phase 3.2)
--
-- When a Paystack payment settles, the webhook confirms the order's stock. The
-- normal set_order_status RPC cannot be used from the webhook because it checks
-- public.is_business_member(auth.uid()) and a service-role call has no end-user
-- identity. This RPC performs the same atomic pending -> confirmed stock check
-- and SALE deduction without the member gate, and is granted to the service role
-- only. It is a no-op (skipped) for orders that are not pending, so it can never
-- double-deduct stock.

create or replace function public.confirm_order_stock(
  p_business_id uuid,
  p_order_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_item record;
  v_inv integer;
begin
  select status into v_status
  from public.orders
  where id = p_order_id and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'order_cancelled');
  end if;

  if v_status <> 'pending' then
    return jsonb_build_object('ok', true, 'skipped', true, 'status', v_status);
  end if;

  -- Verify sufficient stock for every line before deducting anything.
  for v_item in
    select product_id, quantity, product_name from public.order_items where order_id = p_order_id
  loop
    select quantity into v_inv
    from public.inventory where product_id = v_item.product_id and business_id = p_business_id for update;
    v_inv := coalesce(v_inv, 0);
    if v_inv < v_item.quantity then
      return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'product', v_item.product_name, 'available', v_inv);
    end if;
  end loop;

  for v_item in
    select product_id, quantity from public.order_items where order_id = p_order_id
  loop
    select quantity into v_inv
    from public.inventory where product_id = v_item.product_id and business_id = p_business_id for update;
    v_inv := coalesce(v_inv, 0);

    update public.inventory
    set quantity = v_inv - v_item.quantity, updated_at = now()
    where product_id = v_item.product_id and business_id = p_business_id;

    insert into public.inventory_movements
      (business_id, product_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor)
    values
      (p_business_id, v_item.product_id, v_inv, v_inv - v_item.quantity, -v_item.quantity, 'SALE', 'order_paid', p_order_id, null);
  end loop;

  update public.orders set status = 'confirmed', updated_at = now() where id = p_order_id;

  return jsonb_build_object('ok', true, 'order_id', p_order_id, 'status', 'confirmed');
end;
$$;

revoke all on function public.confirm_order_stock(uuid, uuid) from public;
revoke all on function public.confirm_order_stock(uuid, uuid) from anon;
revoke all on function public.confirm_order_stock(uuid, uuid) from authenticated;
grant execute on function public.confirm_order_stock(uuid, uuid) to service_role;




-- ============================================================
-- 026_subscriptions.sql
-- ============================================================
-- Migration 026: Subscriptions (Phase 3.3)
--
-- Platform billing data model: a public catalog of `plans` with per-plan limits
-- (monthly AI messages, channels, team seats) and a per-business `subscriptions`
-- row that binds a business to a plan for a period.
--
-- Scope note: this migration only stores plans/subscriptions and seeds a trial
-- on business creation. No checkout/Paystack flow here â€” the owner console reads
-- this data to compute MRR and the AI gate enforces the message limit.
--
-- /!\ PLACEHOLDER PRICES /!\ â€” the NGN figures below are guesses to be edited by
-- the operator before launch (see DECISIONS.md). Limits are equally provisional.

-- ---------------------------------------------------------------------------
-- PLANS â€” global catalog (one row per tier). NULL limit = unlimited.
-- ---------------------------------------------------------------------------
create table if not exists public.plans (
  id uuid primary key default uuid_generate_v4(),
  code text not null unique,
  name text not null,
  description text,
  price_ngn numeric(12,2) not null default 0,
  billing_interval text not null default 'month' check (billing_interval in ('month', 'year')),
  monthly_ai_messages integer check (monthly_ai_messages is null or monthly_ai_messages >= 0),
  max_channels integer check (max_channels is null or max_channels >= 0),
  max_team_seats integer check (max_team_seats is null or max_team_seats >= 0),
  trial_days integer not null default 0 check (trial_days >= 0),
  is_public boolean not null default true,
  is_default boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_plans_sort on public.plans(sort_order);
create unique index if not exists uq_plans_single_default on public.plans(is_default) where is_default;

comment on table public.plans is 'Platform subscription plans with per-tier limits (NULL = unlimited)';

drop trigger if exists plans_updated_at on public.plans;
create trigger plans_updated_at before update on public.plans
for each row execute procedure public.update_updated_at_column();

-- Seed placeholder tiers. on conflict keeps operator edits intact on re-run.
insert into public.plans
  (code, name, description, price_ngn, billing_interval, monthly_ai_messages, max_channels, max_team_seats, trial_days, is_public, is_default, sort_order)
values
  ('free_trial', 'Free Trial', '14-day trial with the essentials to get chatting.', 0, 'month', 500, 1, 1, 14, false, true, 0),
  ('starter', 'Starter', 'For a single shop getting organised.', 15000, 'month', 3000, 2, 3, 0, true, false, 1),
  ('growth', 'Growth', 'For growing businesses with a small team.', 45000, 'month', 15000, 5, 10, 0, true, false, 2)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- SUBSCRIPTIONS â€” one active subscription per business.
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  plan_id uuid not null references public.plans(id),
  status text not null default 'trialing'
    check (status in ('trialing', 'active', 'past_due', 'cancelled', 'expired')),
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz,
  trial_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  provider text,
  provider_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_subscriptions_business on public.subscriptions(business_id);
create index if not exists idx_subscriptions_plan on public.subscriptions(plan_id);
create index if not exists idx_subscriptions_status on public.subscriptions(status);
create index if not exists idx_subscriptions_period_end on public.subscriptions(current_period_end);
-- At most one live subscription per business.
create unique index if not exists uq_subscriptions_active_business
  on public.subscriptions(business_id)
  where status in ('trialing', 'active', 'past_due');

comment on table public.subscriptions is 'Per-business subscription to a plan (one live row per business)';

drop trigger if exists subscriptions_updated_at on public.subscriptions;
create trigger subscriptions_updated_at before update on public.subscriptions
for each row execute procedure public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- AUTOPROVISION â€” every new business starts on the default (trial) plan.
-- SECURITY DEFINER so the insert is not blocked by subscriptions RLS.
-- ---------------------------------------------------------------------------
create or replace function public.start_default_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_id uuid;
  v_trial_days integer;
begin
  select id, trial_days into v_plan_id, v_trial_days
  from public.plans
  where is_default
  limit 1;

  if v_plan_id is null then
    return new;
  end if;

  insert into public.subscriptions (business_id, plan_id, status, trial_ends_at, current_period_end)
  values (
    new.id,
    v_plan_id,
    'trialing',
    now() + make_interval(days => greatest(coalesce(v_trial_days, 0), 0)),
    now() + make_interval(days => greatest(coalesce(v_trial_days, 0), 0))
  );

  return new;
end;
$$;

revoke all on function public.start_default_subscription() from public;
revoke all on function public.start_default_subscription() from anon;
revoke all on function public.start_default_subscription() from authenticated;
grant execute on function public.start_default_subscription() to service_role;

drop trigger if exists businesses_start_subscription on public.businesses;
create trigger businesses_start_subscription after insert on public.businesses
for each row execute procedure public.start_default_subscription();

-- Backfill existing businesses with a trial so the AI gate always resolves a plan.
insert into public.subscriptions (business_id, plan_id, status, trial_ends_at, current_period_end)
select b.id, p.id, 'trialing', now() + make_interval(days => p.trial_days), now() + make_interval(days => p.trial_days)
from public.businesses b
cross join public.plans p
where p.is_default
  and not exists (select 1 from public.subscriptions s where s.business_id = b.id);

-- ---------------------------------------------------------------------------
-- RLS â€” plans are a public catalog; subscriptions are visible to members only.
-- Writes happen exclusively through the service role (no write policies).
-- ---------------------------------------------------------------------------
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;

drop policy if exists "plans readable by authenticated" on public.plans;
create policy "plans readable by authenticated" on public.plans for select
to authenticated using (true);

drop policy if exists "subscriptions viewable to business members" on public.subscriptions;
create policy "subscriptions viewable to business members" on public.subscriptions for select
using (public.is_business_member(business_id));

grant select on public.plans to authenticated;
grant select on public.subscriptions to authenticated;
grant all on public.plans to service_role;
grant all on public.subscriptions to service_role;




-- ============================================================
-- 027_ai_request_logs.sql
-- ============================================================
-- Migration 027: AI request cost tracking (Phase 3.4)
--
-- One row per AI provider call, carrying token counts and an estimated USD cost
-- computed by the app. Powers the owner usage page and per-business cost views.
-- Written only through the service role (no insert policy); readable by business
-- members for their own rows.

create table if not exists public.ai_request_logs (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid,
  provider text,
  model text not null,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer not null default 0,
  cost_usd numeric(14,6) not null default 0,
  latency_ms integer not null default 0,
  status text not null default 'success' check (status in ('success', 'failed')),
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_request_logs_business_created on public.ai_request_logs(business_id, created_at desc);
create index if not exists idx_ai_request_logs_created on public.ai_request_logs(created_at desc);
create index if not exists idx_ai_request_logs_model on public.ai_request_logs(model);
create index if not exists idx_ai_request_logs_status on public.ai_request_logs(status);

comment on table public.ai_request_logs is 'Per-call AI provider usage and estimated cost (service-role written)';

alter table public.ai_request_logs enable row level security;

drop policy if exists "ai_request_logs viewable to business members" on public.ai_request_logs;
create policy "ai_request_logs viewable to business members" on public.ai_request_logs for select
using (public.is_business_member(business_id));

grant select on public.ai_request_logs to authenticated;
grant all on public.ai_request_logs to service_role;




-- ============================================================
-- 028_onboarding_extended.sql
-- ============================================================
-- Migration 028: Extended onboarding states for Phase 4.1 (guided wizard)
--
-- Adds three new states to the onboarding_state CHECK constraint:
--   connect_channel  â€” connect a messaging channel (WhatsApp/Telegram)
--   import_data      â€” import products/FAQs via CSV connector
--   go_live_checklist â€” final verification before going live

alter table public.businesses
  drop constraint if exists businesses_onboarding_state_check;

alter table public.businesses
  add constraint businesses_onboarding_state_check
    check (onboarding_state in (
      'not_started',
      'activating',
      'command_center',
      'customers',
      'knowledge',
      'teach_qotan',
      'connect_channel',
      'import_data',
      'automations',
      'command_console',
      'first_ai_interaction',
      'go_live_checklist',
      'complete',
      'skipped'
    ));

comment on column public.businesses.onboarding_state is 'QOTAN activation tour state machine: not_started â†’ activating â†’ â€¦ â†’ complete/skipped';



-- ============================================================
-- 029_briefing.sql
-- ============================================================
-- Migration 029: Daily briefing (Phase 4.2)
--
-- Stores the daily briefing for each business. Generated by a cron job,
-- shown on the dashboard and (once 4.3 exists) delivered to the owner's
-- linked chat.

create table if not exists public.briefings (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  period_start timestamptz not null,
  period_end timestamptz not null,
  -- Core metrics
  orders_count integer not null default 0,
  revenue_ngn numeric(12,2) not null default 0,
  new_customers integer not null default 0,
  -- Conversations
  unanswered_conversations integer not null default 0,
  handed_over_conversations integer not null default 0,
  -- Inventory
  low_stock_products integer not null default 0,
  -- Outbound
  failed_outbound_messages integer not null default 0,
  -- AI suggested action
  suggested_action text,
  suggested_action_source text,
  -- Metadata
  generated_at timestamptz not null default now(),
  metadata jsonb not null default '{}'
);

create index if not exists idx_briefings_business_period on public.briefings(business_id, period_start desc);
create index if not exists idx_briefings_generated on public.briefings(generated_at desc);

comment on table public.briefings is 'Daily briefings generated by cron (Phase 4.2)';

alter table public.briefings enable row level security;

drop policy if exists "briefings viewable to business members" on public.briefings;
create policy "briefings viewable to business members" on public.briefings for select
using (public.is_business_member(business_id));

grant select on public.briefings to authenticated;
grant all on public.briefings to service_role;

-- Per-business briefing settings (enabled + delivery time)
alter table public.businesses
  add column if not exists briefing_enabled boolean not null default true,
  add column if not exists briefing_time time not null default '07:00'::time;

comment on column public.businesses.briefing_enabled is 'Whether daily briefing is generated for this business';
comment on column public.businesses.briefing_time is 'Local time (UTC) to generate/deliver daily briefing';



-- ============================================================
-- 030_owner_chat_links.sql
-- ============================================================
-- Migration 030: Owner-by-chat (Phase 4.3)
--
-- Links an owner's Telegram/WhatsApp identity to their platform owner role
-- via a one-time link code. Messages from linked identities are routed to
-- an owner command handler instead of the customer AI.

create table if not exists public.owner_chat_links (
  id uuid primary key default uuid_generate_v4(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  channel text not null check (channel in ('telegram', 'whatsapp')),
  channel_connection_id uuid not null references public.channel_connections(id) on delete cascade,
  channel_identity_id uuid references public.channel_identities(id) on delete set null,
  external_user_id text not null,
  external_username text,
  link_code text not null unique,
  link_code_expires_at timestamptz not null,
  linked_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_owner_chat_link_unique
  on public.owner_chat_links(owner_user_id, business_id, channel)
  where revoked_at is null;

create index if not exists idx_owner_chat_links_code on public.owner_chat_links(link_code);
create index if not exists idx_owner_chat_links_external on public.owner_chat_links(channel, external_user_id);

comment on table public.owner_chat_links is 'One-time link codes connecting owner chat identities to platform owner role (Phase 4.3)';

drop trigger if exists owner_chat_links_updated_at on public.owner_chat_links;
create trigger owner_chat_links_updated_at before update on public.owner_chat_links
for each row execute procedure public.update_updated_at_column();

-- Per-business AI pause state for owner-by-chat
alter table public.businesses
  add column if not exists ai_paused boolean not null default false,
  add column if not exists ai_paused_by uuid references public.profiles(id) on delete set null,
  add column if not exists ai_paused_at timestamptz;

comment on column public.businesses.ai_paused is 'AI globally paused for this business via owner chat command';
comment on column public.businesses.ai_paused_by is 'Owner user who paused AI';
comment on column public.businesses.ai_paused_at is 'When AI was paused';

alter table public.businesses enable row level security;

-- Owner chat links: readable by platform owners and the owning user; writable by service role
alter table public.owner_chat_links enable row level security;

drop policy if exists "owner_chat_links owner read" on public.owner_chat_links;
create policy "owner_chat_links owner read" on public.owner_chat_links for select
using (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
  or auth.uid() = owner_user_id
);

drop policy if exists "owner_chat_links owner write" on public.owner_chat_links;
create policy "owner_chat_links owner write" on public.owner_chat_links for insert
with check (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
  or auth.uid() = owner_user_id
);

grant select on public.owner_chat_links to authenticated;
grant all on public.owner_chat_links to service_role;



-- ============================================================
-- 031_owner_chat_confirmations.sql
-- ============================================================
-- Migration 031: Owner chat command confirmations (Phase 9.2)
--
-- Replaces the in-memory confirmation store with a persistent database table.
-- Confirmation codes are single-use, expire after 5 minutes, and are rate limited.

create table if not exists public.owner_chat_confirmations (
  id uuid primary key default uuid_generate_v4(),
  link_id uuid not null references public.owner_chat_links(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  command text not null,
  args jsonb not null default '[]',
  code text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_owner_chat_confirmations_link on public.owner_chat_confirmations(link_id);
create index if not exists idx_owner_chat_confirmations_code on public.owner_chat_confirmations(code);
create index if not exists idx_owner_chat_confirmations_expires on public.owner_chat_confirmations(expires_at);

comment on table public.owner_chat_confirmations is 'One-time confirmation codes for owner chat write commands (Phase 9.2)';

alter table public.owner_chat_confirmations enable row level security;

drop policy if exists "owner_chat_confirmations owner read" on public.owner_chat_confirmations;
create policy "owner_chat_confirmations owner read" on public.owner_chat_confirmations for select
using (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
  or auth.uid() = owner_user_id
);

drop policy if exists "owner_chat_confirmations owner write" on public.owner_chat_confirmations;
create policy "owner_chat_confirmations owner write" on public.owner_chat_confirmations for insert
with check (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
  or auth.uid() = owner_user_id
);

grant select on public.owner_chat_confirmations to authenticated;
grant all on public.owner_chat_confirmations to service_role;

-- Rate limiting: max 10 pending confirmations per link at any time
create or replace function public.check_owner_chat_confirmation_rate_limit(p_link_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.owner_chat_confirmations
  where link_id = p_link_id
    and consumed_at is null
    and expires_at > now();

  return v_count < 10;
end;
$$;

revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from public;
revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from anon;
revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from authenticated;
grant execute on function public.check_owner_chat_confirmation_rate_limit(uuid) to service_role;



-- ============================================================
-- 033_platform_paystack.sql
-- ============================================================
-- Migration 032: Platform Paystack integration (Phase 9.7)
--
-- Adds platform-level Paystack integration for subscription billing.
-- Uses platform-level PAYSTACK_SECRET_KEY (stored in Vault) for checkout sessions
-- and webhook handling.

-- Platform Paystack secret stored in Vault
-- Key name: 'platform_paystack'
-- Referenced via get_business_secret equivalent for platform

create table if not exists public.platform_paystack_config (
  id uuid primary key default uuid_generate_v4(),
  secret_key_secret_id uuid not null references vault.secrets(id) on delete restrict,
  webhook_secret text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.platform_paystack_config is 'Platform-level Paystack configuration for subscription billing';

alter table public.platform_paystack_config enable row level security;

drop policy if exists "platform_paystack_config platform owner read" on public.platform_paystack_config;
create policy "platform_paystack_config platform owner read" on public.platform_paystack_config for select
using (public.is_platform_owner());

drop policy if exists "platform_paystack_config platform owner write" on public.platform_paystack_config;
create policy "platform_paystack_config platform owner write" on public.platform_paystack_config for all
using (public.is_platform_owner()) with check (public.is_platform_owner());

grant select on public.platform_paystack_config to authenticated;
grant all on public.platform_paystack_config to service_role;

-- Extend subscriptions table with Paystack fields
alter table public.subscriptions
  add column if not exists provider text,
  add column if not exists provider_subscription_id text,
  add column if not exists provider_customer_id text;

create index if not exists idx_subscriptions_provider_sub_id on public.subscriptions(provider, provider_subscription_id);

comment on column public.subscriptions.provider is 'Payment provider (e.g., paystack)';
comment on column public.subscriptions.provider_subscription_id is 'Provider-specific subscription ID';
comment on column public.subscriptions.provider_customer_id is 'Provider-specific customer ID';

-- Platform audit log for subscription events
create table if not exists public.platform_subscription_events (
  id uuid primary key default uuid_generate_v4(),
  event_type text not null,
  business_id uuid not null references public.businesses(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  provider text,
  provider_event_id text,
  payload jsonb not null default '{}',
  processed boolean not null default false,
  processed_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists idx_platform_sub_events_business on public.platform_subscription_events(business_id);
create index if not exists idx_platform_sub_events_subscription on public.platform_subscription_events(subscription_id);
create index if not exists idx_platform_sub_events_processed on public.platform_subscription_events(processed);

comment on table public.platform_subscription_events is 'Platform subscription webhook events for audit and reconciliation';

alter table public.platform_subscription_events enable row level security;

drop policy if exists "platform_sub_events owner read" on public.platform_subscription_events;
create policy "platform_sub_events owner read" on public.platform_subscription_events for select
using (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
);

grant select on public.platform_subscription_events to authenticated;
grant all on public.platform_subscription_events to service_role;




-- ============================================================
-- 034_ai_reply_mode.sql
-- ============================================================

-- Migration 034: AI reply mode (Phase 5.1)
--
-- Adds per-business AI reply mode: auto | approval | off
-- - auto: AI responds automatically (current behavior)
-- - approval: AI saves drafts in inbox, sends only after owner approval
-- - off: AI disabled, human-only responses

alter table public.ai_agent_settings
  add column if not exists reply_mode text not null default 'auto'
    check (reply_mode in ('auto', 'approval', 'off'));

comment on column public.ai_agent_settings.reply_mode is
  'AI reply mode: auto (auto-reply), approval (draft for approval), off (AI disabled)';

-- Add index for filtering
create index if not exists idx_ai_agent_settings_reply_mode
  on public.ai_agent_settings(reply_mode);

-- Update existing businesses to 'auto' (default behavior preserved)
update public.ai_agent_settings
  set reply_mode = 'auto'
  where reply_mode is null;


