-- Migration 036: Scope guard (Phase 5.3)
--
-- Adds per-business scope guard configuration for keeping AI agent task-specific.
-- Off-topic requests get a polite redirect.

create table if not exists public.ai_scope_guard (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  enabled boolean not null default true,
  allowed_topics text[] not null default '{}',
  blocked_topics text[] not null default '{}',
  strictness text not null default 'medium' check (strictness in ('low', 'medium', 'high')),
  redirect_message text not null default 'I can only help with topics related to your business. Could you ask me about your products, orders, customers, or other business matters?',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id)
);

create index if not exists idx_ai_scope_guard_business on public.ai_scope_guard(business_id);

comment on table public.ai_scope_guard is 'Per-business scope guard configuration for AI agent (Phase 5.3)';

alter table public.ai_scope_guard enable row level security;

drop policy if exists "ai_scope_guard viewable to business members" on public.ai_scope_guard;
create policy "ai_scope_guard viewable to business members" on public.ai_scope_guard for select
using (public.is_business_member(business_id));

drop policy if exists "ai_scope_guard manageable by owners and admins" on public.ai_scope_guard;
create policy "ai_scope_guard manageable by owners and admins" on public.ai_scope_guard for all
using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

grant select on public.ai_scope_guard to authenticated;
grant all on public.ai_scope_guard to service_role;

-- Trigger for updated_at
drop trigger if exists ai_scope_guard_updated_at on public.ai_scope_guard;
create trigger ai_scope_guard_updated_at before update on public.ai_scope_guard
for each row execute procedure public.update_updated_at_column();

-- Seed default scope guard (enabled, medium strictness)
insert into public.ai_scope_guard (business_id, enabled, strictness, redirect_message)
select b.id, true, 'medium', 'I can only help with topics related to your business. Could you ask me about your products, orders, customers, or other business matters?'
from public.businesses b
on conflict (business_id) do nothing;