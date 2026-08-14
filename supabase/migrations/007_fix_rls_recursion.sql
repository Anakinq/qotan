-- 007_fix_rls_recursion.sql
-- Phase 4.2 prerequisite: repair a pre-existing RLS infinite-recursion bug in
-- the foundation policies (001/002/003). This migration is append-only and runs
-- exactly once on top of 001-006.
--
-- Problem: the 001 SELECT policy "business_members are viewable to business
-- members" subselects business_members itself, so Postgres raises
--   infinite recursion detected in policy for relation "business_members"
-- for any member-session read of a table whose policy checks membership via a
-- subquery on business_members (businesses select/update/delete, business_members
-- select/insert/update/delete, audit_logs select). Migrations 004/005/006 already
-- route every check through the SECURITY DEFINER helpers is_business_member()/
-- is_business_manager()/is_business_owner(), which bypass RLS internally and are
-- therefore immune to the recursion.
--
-- Fix: rewrite the remaining foundation policies to use the same helpers.

-- BUSINESSES ------------------------------------------------------------------
drop policy if exists "businesses are viewable to members" on public.businesses;
create policy "businesses are viewable to members"
on public.businesses
for select using (public.is_business_member(id));

drop policy if exists "businesses can be updated by owners or admins" on public.businesses;
create policy "businesses can be updated by owners or admins"
on public.businesses
for update using (public.is_business_manager(id))
with check (public.is_business_manager(id));

drop policy if exists "businesses can be deleted by owners" on public.businesses;
create policy "businesses can be deleted by owners"
on public.businesses
for delete using (public.is_business_owner(id));

-- BUSINESS MEMBERS ------------------------------------------------------------
drop policy if exists "business_members are viewable to business members" on public.business_members;
create policy "business_members are viewable to business members"
on public.business_members
for select using (public.is_business_member(business_id));

drop policy if exists "business_members can be inserted by owners or admins" on public.business_members;
create policy "business_members can be inserted by owners or admins"
on public.business_members
for insert with check (
  business_members.role in ('admin', 'staff')
  and public.is_business_manager(business_id)
);

drop policy if exists "business_members can be updated by owners or admins" on public.business_members;
create policy "business_members can be updated by owners or admins"
on public.business_members
for update using (
  public.is_business_owner(business_id)
  or (public.is_business_manager(business_id) and business_members.role = 'staff')
)
with check (business_members.role in ('admin', 'staff'));

drop policy if exists "business_members can be deleted by owners" on public.business_members;
create policy "business_members can be deleted by owners"
on public.business_members
for delete using (public.is_business_owner(business_id));

-- AUDIT LOGS ------------------------------------------------------------------
drop policy if exists "audit_logs viewable by admins and owners of business" on public.audit_logs;
create policy "audit_logs viewable by admins and owners of business"
on public.audit_logs
for select using (public.is_business_manager(business_id));
