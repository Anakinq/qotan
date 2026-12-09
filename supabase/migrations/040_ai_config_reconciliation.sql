-- Migration 040: Reconcile AI optional configuration tables.
--
-- Migrations 035 and 036 define these tables. This migration is intentionally
-- idempotent and can repair a project where 035/036 have not been applied,
-- while preserving existing rows.

create table if not exists public.ai_topic_rules (
  id uuid primary key default extensions.uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  rule_type text not null check (rule_type in ('always_handoff', 'never_discuss')),
  topic text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, rule_type, topic)
);

create index if not exists idx_ai_topic_rules_business_type
  on public.ai_topic_rules(business_id, rule_type);

alter table public.ai_topic_rules enable row level security;

drop policy if exists "ai_topic_rules viewable to business members" on public.ai_topic_rules;
create policy "ai_topic_rules viewable to business members" on public.ai_topic_rules for select
using (public.is_business_member(business_id));

drop policy if exists "ai_topic_rules manageable by owners and admins" on public.ai_topic_rules;
create policy "ai_topic_rules manageable by owners and admins" on public.ai_topic_rules for all
using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

grant select, insert, update, delete on public.ai_topic_rules to authenticated;
grant all on public.ai_topic_rules to service_role;

insert into public.ai_topic_rules (business_id, rule_type, topic, description)
select b.id, t.rule_type, t.topic, t.description
from public.businesses b
cross join (values
  ('always_handoff', 'refunds', 'Refund requests and payment disputes'),
  ('always_handoff', 'complaints', 'Customer complaints and escalations'),
  ('always_handoff', 'legal', 'Legal matters and compliance issues'),
  ('always_handoff', 'medical', 'Medical advice and health-related topics'),
  ('never_discuss', 'politics', 'Political discussions and opinions'),
  ('never_discuss', 'religion', 'Religious discussions and proselytizing'),
  ('never_discuss', 'adult_content', 'Adult/sexual content and services'),
  ('never_discuss', 'financial_advice', 'Specific financial/investment advice'),
  ('never_discuss', 'medical_advice', 'Medical diagnosis and treatment advice')
) as t(rule_type, topic, description)
on conflict (business_id, rule_type, topic) do nothing;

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

insert into public.ai_scope_guard (business_id, enabled, strictness, redirect_message)
select b.id, true, 'medium', 'I can only help with topics related to your business. Could you ask me about your products, orders, customers, or other business matters?'
from public.businesses b
on conflict (business_id) do nothing;

notify pgrst, 'reload schema';
