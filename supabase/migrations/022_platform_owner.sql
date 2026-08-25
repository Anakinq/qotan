-- 022_platform_owner.sql — QOTAN Platform Owner/Admin Console
-- Adds platform-level authorization and audit infrastructure.
-- Reuses existing businesses/profiles/auth; no duplication.

-- ---------------------------------------------------------------------------
-- PLATFORM ADMINS — platform-level roles (separate from business_members)
-- ---------------------------------------------------------------------------
create table if not exists public.platform_admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null check (role in ('qotan_owner','qotan_admin')),
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_platform_admins_role on public.platform_admins(role);

comment on table public.platform_admins is 'Platform-level owners/admins for QOTAN SaaS — separate from per-business roles';

-- updated_at trigger
drop trigger if exists platform_admins_updated_at on public.platform_admins;
create trigger platform_admins_updated_at before update on public.platform_admins
for each row execute procedure public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- PLATFORM AUDIT LOGS — owner/admin sensitive actions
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
-- PLATFORM SETTINGS — single row key/value store for QOTAN configuration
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
-- HELPERS — platform role checks (SECURITY DEFINER to bypass RLS)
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
  -- platform admins implicitly can view any business via API, but this helper is for RLS on business tables — not needed.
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
-- Business status extension for owner actions (suspended etc.) — reuse existing status column
-- Ensure businesses.status supports platform states (original check was active/inactive/archived? Actually 001 had 'active' only)
-- Patch to allow platform states without breaking existing
alter table public.businesses drop constraint if exists businesses_status_check;
alter table public.businesses add constraint businesses_status_check
  check (status in ('active','inactive','archived','suspended','trial','cancelled'));

-- Backfill index for dashboard
create index if not exists idx_businesses_status_created on public.businesses(status, created_at desc);
create index if not exists idx_ai_conversations_business_status on public.ai_conversations(business_id, status);
create index if not exists idx_ai_messages_business_created on public.ai_messages(business_id, created_at desc);
