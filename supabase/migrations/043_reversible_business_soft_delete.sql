-- Reversible workspace tombstones. Business status and subscription/billing
-- rows are deliberately left unchanged; hard deletion remains unavailable.

alter table public.businesses
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles(id) on delete set null,
  add column if not exists restored_at timestamptz,
  add column if not exists restored_by uuid references public.profiles(id) on delete set null;

create index if not exists idx_businesses_deleted_at
  on public.businesses (deleted_at)
  where deleted_at is not null;

create or replace function public.prevent_business_tombstone_direct_write()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if (
    old.deleted_at is distinct from new.deleted_at
    or old.deleted_by is distinct from new.deleted_by
    or old.restored_at is distinct from new.restored_at
    or old.restored_by is distinct from new.restored_by
  ) and current_user not in ('postgres', 'service_role') then
    raise exception 'workspace lifecycle fields may only be changed by lifecycle functions'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists businesses_protect_tombstone on public.businesses;
create trigger businesses_protect_tombstone
before update on public.businesses
for each row execute function public.prevent_business_tombstone_direct_write();

create or replace function public.is_business_member(p_business_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.business_members bm
    join public.businesses b on b.id = bm.business_id
    where bm.business_id = p_business_id
      and bm.user_id = auth.uid()
      and bm.status = 'active'
      and b.deleted_at is null
  );
$$;

create or replace function public.is_business_owner(p_business_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.business_members bm
    join public.businesses b on b.id = bm.business_id
    where bm.business_id = p_business_id
      and bm.user_id = auth.uid()
      and bm.role = 'owner'
      and bm.status = 'active'
      and b.deleted_at is null
  );
$$;

create or replace function public.is_business_manager(p_business_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.business_members bm
    join public.businesses b on b.id = bm.business_id
    where bm.business_id = p_business_id
      and bm.user_id = auth.uid()
      and bm.role in ('owner', 'admin')
      and bm.status = 'active'
      and b.deleted_at is null
  );
$$;

-- Audit history remains readable to the business's active owners/admins after
-- deletion so tombstoning does not hide records needed for legal review.
create or replace function public.is_business_auditor(p_business_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = auth.uid()
      and bm.role in ('owner', 'admin')
      and bm.status = 'active'
  );
$$;

revoke execute on function public.is_business_member(uuid) from public, anon;
revoke execute on function public.is_business_owner(uuid) from public, anon;
revoke execute on function public.is_business_manager(uuid) from public, anon;
revoke execute on function public.is_business_auditor(uuid) from public, anon;
grant execute on function public.is_business_member(uuid) to authenticated;
grant execute on function public.is_business_owner(uuid) to authenticated;
grant execute on function public.is_business_manager(uuid) to authenticated;
grant execute on function public.is_business_auditor(uuid) to authenticated;

drop policy if exists "businesses are viewable to members" on public.businesses;
create policy "businesses are viewable to members"
  on public.businesses for select
  using (public.is_business_member(id));

drop policy if exists "businesses can be updated by owners or admins" on public.businesses;
create policy "businesses can be updated by owners or admins"
  on public.businesses for update
  using (public.is_business_manager(id))
  with check (public.is_business_manager(id));

-- Hard deletion is intentionally disabled; only the reversible RPCs below may
-- change tombstone fields.
drop policy if exists "businesses can be deleted by owners" on public.businesses;

drop policy if exists "business_members are viewable to business members" on public.business_members;
create policy "business_members are viewable to business members"
  on public.business_members for select
  using (public.is_business_member(business_id));

drop policy if exists "business_members can be inserted by owners or admins" on public.business_members;
create policy "business_members can be inserted by owners or admins"
  on public.business_members for insert
  with check (public.is_business_manager(business_id));

drop policy if exists "business_members can be updated by owners or admins" on public.business_members;
create policy "business_members can be updated by owners or admins"
  on public.business_members for update
  using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

drop policy if exists "business_members can be deleted by owners" on public.business_members;
create policy "business_members can be deleted by owners"
  on public.business_members for delete
  using (public.is_business_owner(business_id));

drop policy if exists "audit_logs viewable by admins and owners of business" on public.audit_logs;
create policy "audit_logs viewable by admins and owners of business"
  on public.audit_logs for select
  using (public.is_business_auditor(business_id));

create or replace function public.soft_delete_business(p_business_id uuid)
returns timestamptz
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_deleted_at timestamptz;
begin
  if v_actor is null or not exists (
    select 1 from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = v_actor
      and bm.role = 'owner'
      and bm.status = 'active'
  ) then
    raise exception 'business owner access required' using errcode = '42501';
  end if;

  update public.businesses
  set deleted_at = clock_timestamp(),
      deleted_by = v_actor,
      restored_at = null,
      restored_by = null
  where id = p_business_id and deleted_at is null
  returning deleted_at into v_deleted_at;

  if v_deleted_at is null then
    raise exception 'business is missing or already deleted' using errcode = 'P0001';
  end if;

  insert into public.audit_logs (user_id, business_id, action, table_name, record_id, old_data, new_data)
  values (
    v_actor, p_business_id, 'business.soft_deleted', 'businesses', p_business_id,
    jsonb_build_object('deleted_at', null),
    jsonb_build_object('deleted_at', v_deleted_at, 'deleted_by', v_actor)
  );

  return v_deleted_at;
end;
$$;

create or replace function public.restore_business(p_business_id uuid)
returns timestamptz
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_restored_at timestamptz;
  v_previous_deleted_at timestamptz;
begin
  if v_actor is null or not exists (
    select 1 from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = v_actor
      and bm.role = 'owner'
      and bm.status = 'active'
  ) then
    raise exception 'business owner access required' using errcode = '42501';
  end if;

  select deleted_at into v_previous_deleted_at
  from public.businesses
  where id = p_business_id
  for update;

  if not found or v_previous_deleted_at is null then
    raise exception 'business is missing or not deleted' using errcode = 'P0001';
  end if;

  v_restored_at := clock_timestamp();
  update public.businesses
  set deleted_at = null,
      restored_at = v_restored_at,
      restored_by = v_actor
  where id = p_business_id;

  insert into public.audit_logs (user_id, business_id, action, table_name, record_id, old_data, new_data)
  values (
    v_actor, p_business_id, 'business.restored', 'businesses', p_business_id,
    jsonb_build_object('deleted_at', v_previous_deleted_at),
    jsonb_build_object('deleted_at', null, 'restored_at', v_restored_at, 'restored_by', v_actor)
  );

  return v_restored_at;
end;
$$;

revoke execute on function public.soft_delete_business(uuid) from public, anon, service_role;
revoke execute on function public.restore_business(uuid) from public, anon, service_role;
grant execute on function public.soft_delete_business(uuid) to authenticated;
grant execute on function public.restore_business(uuid) to authenticated;

comment on column public.businesses.deleted_at is
  'Reversible workspace tombstone; does not change subscription, business status, or retained records.';
