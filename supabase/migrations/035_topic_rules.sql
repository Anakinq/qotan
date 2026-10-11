-- Migration 035: Topic rules (Phase 5.2)
--
-- Adds per-business topic rules for AI behavior control:
-- - always_handoff_topics: topics that always trigger human handoff
-- - never_discuss_topics: topics the AI must never discuss
-- Enforced deterministically before LLM and in system prompt.

-- Topic rules table
create table if not exists public.ai_topic_rules (
  id uuid primary key default uuid_generate_v4(),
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

comment on table public.ai_topic_rules is 'Per-business topic rules for AI behavior control (Phase 5.2)';

alter table public.ai_topic_rules enable row level security;

drop policy if exists "ai_topic_rules viewable to business members" on public.ai_topic_rules;
create policy "ai_topic_rules viewable to business members" on public.ai_topic_rules for select
using (public.is_business_member(business_id));

drop policy if exists "ai_topic_rules manageable by owners and admins" on public.ai_topic_rules;
create policy "ai_topic_rules manageable by owners and admins" on public.ai_topic_rules for all
using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

grant select on public.ai_topic_rules to authenticated;
grant all on public.ai_topic_rules to service_role;

-- Seed default always-handoff topics (refunds, complaints, legal, medical)
insert into public.ai_topic_rules (business_id, rule_type, topic, description)
select b.id, 'always_handoff', t.topic, t.description
from public.businesses b
cross join (values
  ('refunds', 'Refund requests and payment disputes'),
  ('complaints', 'Customer complaints and escalations'),
  ('legal', 'Legal matters and compliance issues'),
  ('medical', 'Medical advice and health-related topics')
) as t(topic, description)
on conflict (business_id, rule_type, topic) do nothing;

-- Seed default never-discuss topics (politics, religion, adult content)
insert into public.ai_topic_rules (business_id, rule_type, topic, description)
select b.id, 'never_discuss', t.topic, t.description
from public.businesses b
cross join (values
  ('politics', 'Political discussions and opinions'),
  ('religion', 'Religious discussions and proselytizing'),
  ('adult_content', 'Adult/sexual content and services'),
  ('financial_advice', 'Specific financial/investment advice'),
  ('medical_advice', 'Medical diagnosis and treatment advice')
) as t(topic, description)
on conflict (business_id, rule_type, topic) do nothing;

-- Trigger for updated_at
drop trigger if exists ai_topic_rules_updated_at on public.ai_topic_rules;
create trigger ai_topic_rules_updated_at
before update on public.ai_topic_rules
for each row execute procedure public.update_updated_at_column();