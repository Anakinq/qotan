-- Migration 026: Subscriptions (Phase 3.3)
--
-- Platform billing data model: a public catalog of `plans` with per-plan limits
-- (monthly AI messages, channels, team seats) and a per-business `subscriptions`
-- row that binds a business to a plan for a period.
--
-- Scope note: this migration only stores plans/subscriptions and seeds a trial
-- on business creation. No checkout/Paystack flow here — the owner console reads
-- this data to compute MRR and the AI gate enforces the message limit.
--
-- /!\ PLACEHOLDER PRICES /!\ — the NGN figures below are guesses to be edited by
-- the operator before launch (see DECISIONS.md). Limits are equally provisional.

-- ---------------------------------------------------------------------------
-- PLANS — global catalog (one row per tier). NULL limit = unlimited.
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
-- SUBSCRIPTIONS — one active subscription per business.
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
-- AUTOPROVISION — every new business starts on the default (trial) plan.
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
-- RLS — plans are a public catalog; subscriptions are visible to members only.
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
