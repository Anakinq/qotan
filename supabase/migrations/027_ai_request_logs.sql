-- Migration 027: AI request cost tracking (Phase 3.4)
--
-- One row per AI provider call, carrying token counts and an estimated USD cost
-- computed by the app. Powers the owner usage page and per-business cost views.
-- Written only through the service role (no insert policy); readable by business
-- members for their own rows.

create table if not exists public.ai_request_logs (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid,
  provider text,
  model text not null,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer not null default 0,
  cost_usd numeric(14,6) not null default 0,
  latency_ms integer not null default 0,
  status text not null default 'success' check (status in ('success', 'failed')),
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_request_logs_business_created on public.ai_request_logs(business_id, created_at desc);
create index if not exists idx_ai_request_logs_created on public.ai_request_logs(created_at desc);
create index if not exists idx_ai_request_logs_model on public.ai_request_logs(model);
create index if not exists idx_ai_request_logs_status on public.ai_request_logs(status);

comment on table public.ai_request_logs is 'Per-call AI provider usage and estimated cost (service-role written)';

alter table public.ai_request_logs enable row level security;

drop policy if exists "ai_request_logs viewable to business members" on public.ai_request_logs;
create policy "ai_request_logs viewable to business members" on public.ai_request_logs for select
using (public.is_business_member(business_id));

grant select on public.ai_request_logs to authenticated;
grant all on public.ai_request_logs to service_role;
