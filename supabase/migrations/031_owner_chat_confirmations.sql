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