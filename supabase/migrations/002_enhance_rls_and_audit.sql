-- Enhanced RLS policies for tenant isolation
-- This migration strengthens cross-tenant access prevention

-- Add missing INSERT and DELETE policies for business_members
drop policy if exists "business_members can be updated by owners or admins" on public.business_members;

create policy "business_members can be inserted by owners or admins"
on public.business_members
for insert with check (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id and bm.user_id = auth.uid() and bm.role in ('owner', 'admin')
  )
);

create policy "business_members can be updated by owners or admins"
on public.business_members
for update using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id and bm.user_id = auth.uid() and bm.role in ('owner', 'admin')
  )
);

create policy "business_members can be deleted by owners"
on public.business_members
for delete using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id and bm.user_id = auth.uid() and bm.role = 'owner'
  )
);

-- Add INSERT policy for businesses (service role only via signup endpoint)
create policy "businesses cannot be created by users directly"
on public.businesses
for insert with check (false);

-- Add DELETE policy for businesses (owners only via admin client)
create policy "businesses can be deleted by owners"
on public.businesses
for delete using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = businesses.id and bm.user_id = auth.uid() and bm.role = 'owner'
  )
);

-- Audit: Create audit_logs table for tracking all sensitive operations
create table if not exists public.audit_logs (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references public.profiles(id) on delete set null,
  business_id uuid references public.businesses(id) on delete set null,
  action text not null,
  table_name text not null,
  record_id uuid,
  old_data jsonb,
  new_data jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_business on public.audit_logs(business_id);
create index if not exists idx_audit_logs_user on public.audit_logs(user_id);
create index if not exists idx_audit_logs_created on public.audit_logs(created_at);

alter table public.audit_logs enable row level security;

create policy "audit_logs viewable by admins and owners of business"
on public.audit_logs
for select using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = audit_logs.business_id and bm.user_id = auth.uid() and bm.role in ('owner', 'admin')
  )
);
