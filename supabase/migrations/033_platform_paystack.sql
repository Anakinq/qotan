-- Migration 033: Platform Paystack integration (Phase 9.7)
--
-- Historical platform billing configuration schema. The current runtime reads
-- PAYSTACK_SECRET_KEY and PAYSTACK_MODE from server-only environment variables;
-- it does not read the platform_paystack_config table or store the webhook key
-- in this table. Keep this migration for database history only.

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
