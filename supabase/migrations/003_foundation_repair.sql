-- 003_foundation_repair.sql
-- Phase 1.5: make the existing foundation real, secure, and consistent.
-- This migration is append-only; it runs exactly once in order after 001 and 002.

-- 1. Vault: per-business integration secrets live encrypted in vault.secrets.
--    Wrapper RPCs below expose create/read to the service role only.
create extension if not exists "supabase_vault";

-- 2. businesses: owner_id (missing from 001), Vault secret references,
--    and a nullable slug (uniqueness is enforced by the server generating slugs).
alter table public.businesses add column if not exists owner_id uuid;

alter table public.businesses add column if not exists whatsapp_token_secret_id uuid;
alter table public.businesses add column if not exists paystack_secret_key_secret_id uuid;

-- Backfill owner_id for any pre-existing rows from the owner membership.
update public.businesses b
set owner_id = (
  select bm.user_id
  from public.business_members bm
  where bm.business_id = b.id and bm.role = 'owner'
  order by bm.created_at asc
  limit 1
)
where b.owner_id is null;

alter table public.businesses alter column owner_id set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'businesses_owner_id_fkey') then
    alter table public.businesses
      add constraint businesses_owner_id_fkey
      foreign key (owner_id) references public.profiles(id) on delete restrict;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'businesses_whatsapp_token_secret_id_fkey') then
    alter table public.businesses
      add constraint businesses_whatsapp_token_secret_id_fkey
      foreign key (whatsapp_token_secret_id) references vault.secrets(id) on delete set null;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'businesses_paystack_secret_key_secret_id_fkey') then
    alter table public.businesses
      add constraint businesses_paystack_secret_key_secret_id_fkey
      foreign key (paystack_secret_key_secret_id) references vault.secrets(id) on delete set null;
  end if;
end $$;

-- slug is generated server-side (see lib/slug.ts); keep it unique but nullable.
alter table public.businesses alter column slug drop not null;

-- 3. Tighten business_members RLS.
--    INSERT: a member can only be added with role admin/staff; owner/admin can invite.
--    UPDATE: owners may change roles; admins may only change staff roles.
--    In both cases the new row can never carry role 'owner' (ownership starts at creation).
drop policy if exists "business_members can be inserted by owners or admins" on public.business_members;
create policy "business_members can be inserted by owners or admins"
on public.business_members
for insert with check (
  business_members.role in ('admin', 'staff')
  and exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id
      and bm.user_id = auth.uid()
      and bm.role in ('owner', 'admin')
  )
);

drop policy if exists "business_members can be updated by owners or admins" on public.business_members;
create policy "business_members can be updated by owners or admins"
on public.business_members
for update using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id
      and bm.user_id = auth.uid()
      and (
        bm.role = 'owner'
        or (bm.role = 'admin' and business_members.role = 'staff')
      )
  )
)
with check (
  business_members.role in ('admin', 'staff')
);

-- 4. Database-level guard: the last owner of a business can never be removed or demoted.
create or replace function public.protect_last_business_owner()
returns trigger
language plpgsql
as $$
declare
  owner_count int;
begin
  if old.role = 'owner' then
    select count(*) into owner_count
    from public.business_members
    where business_id = old.business_id and role = 'owner';
    if owner_count <= 1 then
      raise exception 'cannot_remove_last_owner';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists business_members_protect_last_owner on public.business_members;
create trigger business_members_protect_last_owner
before update or delete on public.business_members
for each row execute function public.protect_last_business_owner();

-- 5. Members list joins public.profiles; co-members of a shared business may view
--    each other's profile (previously hidden by the owner-only profiles policy).
drop policy if exists "profiles are viewable to business co-members" on public.profiles;
create policy "profiles are viewable to business co-members"
on public.profiles
for select using (
  exists (
    select 1 from public.business_members caller
    where caller.user_id = auth.uid()
      and exists (
        select 1 from public.business_members other
        where other.business_id = caller.business_id
          and other.user_id = profiles.id
      )
  )
);

-- 6. Integration tables the code already references, with tenant-scoped RLS.
create table if not exists public.integration_connections (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('whatsapp', 'paystack')),
  status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'error')),
  external_id text,
  phone_number text,
  last_error text,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, provider)
);

create index if not exists idx_integration_connections_business on public.integration_connections(business_id);

alter table public.integration_connections enable row level security;

drop policy if exists "integration_connections viewable to business members" on public.integration_connections;
create policy "integration_connections viewable to business members"
on public.integration_connections
for select using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = integration_connections.business_id
      and bm.user_id = auth.uid()
  )
);

drop policy if exists "integration_connections manageable by owners and admins" on public.integration_connections;
create policy "integration_connections manageable by owners and admins"
on public.integration_connections
for all using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = integration_connections.business_id
      and bm.user_id = auth.uid()
      and bm.role in ('owner', 'admin')
  )
)
with check (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = integration_connections.business_id
      and bm.user_id = auth.uid()
      and bm.role in ('owner', 'admin')
  )
);

create table if not exists public.integration_audit_logs (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null,
  action text not null,
  actor uuid,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_integration_audit_logs_business on public.integration_audit_logs(business_id);

alter table public.integration_audit_logs enable row level security;

-- Members may read the audit trail; writes are restricted to the service role.
drop policy if exists "integration_audit_logs viewable to business members" on public.integration_audit_logs;
create policy "integration_audit_logs viewable to business members"
on public.integration_audit_logs
for select using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = integration_audit_logs.business_id
      and bm.user_id = auth.uid()
  )
);

-- 7. Vault wrapper RPCs. Security definer so they can read vault.decrypted_secrets;
--    PUBLIC execution is revoked so only the service role (which bypasses RLS but
--    not function grants) can call them from the server.
create or replace function public.create_secret(secret text, name text)
returns uuid
language sql
security definer
set search_path = public
as $$
  select vault.create_secret(secret, name);
$$;

create or replace function public.get_business_secret(p_business_id uuid, p_provider text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret_id uuid;
  v_secret text;
begin
  select case
    when p_provider = 'whatsapp' then whatsapp_token_secret_id
    when p_provider = 'paystack' then paystack_secret_key_secret_id
  end
  into v_secret_id
  from public.businesses
  where id = p_business_id;

  if v_secret_id is null then
    return null;
  end if;

  select decrypted_secret::text
  into v_secret
  from vault.decrypted_secrets
  where id = v_secret_id;

  return v_secret;
end;
$$;

revoke execute on function public.create_secret(text, text) from public;
revoke execute on function public.get_business_secret(uuid, text) from public;

grant execute on function public.create_secret(text, text) to service_role;
grant execute on function public.get_business_secret(uuid, text) to service_role;
