-- Phase 9: Business Automation & AI Operations
--
-- Tables:
--   automation_rules          — automation rule definitions
--   automation_runs           — execution queue + history
--   automation_notifications — internal staff notification persistence

-- ---------------------------------------------------------------------------
-- automation_rules
-- ---------------------------------------------------------------------------

create table if not exists public.automation_rules (
  id              uuid primary key default uuid_generate_v4(),
  business_id     uuid not null references public.businesses(id) on delete cascade,
  name            text not null check (char_length(name) > 0 and char_length(name) <= 200),
  description     text check (description is null or char_length(description) <= 2000),

  trigger_type    text not null check (trigger_type in (
                    'customer.created',
                    'order.created',
                    'order.completed',
                    'order.cancelled',
                    'payment.succeeded',
                    'payment.failed',
                    'inventory.low_stock',
                    'campaign.published',
                    'scheduled_time_reached'
                  )),

  conditions      jsonb not null default '[]'::jsonb
                    check (jsonb_typeof(conditions) = 'array'),

  actions         jsonb not null default '[]'::jsonb
                    check (jsonb_typeof(actions) = 'array'),

  schedule        jsonb check (
                    schedule is null or jsonb_typeof(schedule) = 'object'
                  ),

  status          text not null default 'draft'
                    check (status in (
                      'draft',
                      'pending_approval',
                      'approved',
                      'active',
                      'paused',
                      'disabled',
                      'archived'
                    )),

  rejection_reason text,

  created_by      uuid references public.profiles(id) on delete set null,
  approved_by     uuid references public.profiles(id) on delete set null,
  approved_at     timestamptz,
  updated_by      uuid references public.profiles(id) on delete set null,

  last_run_at     timestamptz,
  next_run_at     timestamptz,

  run_count       integer not null default 0 check (run_count >= 0),

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_ar_business
  on public.automation_rules(business_id);

create index if not exists idx_ar_business_status
  on public.automation_rules(business_id, status);

create index if not exists idx_ar_business_trigger_active
  on public.automation_rules(business_id, trigger_type)
  where status = 'active';

create index if not exists idx_ar_next_run
  on public.automation_rules(next_run_at)
  where status = 'active'
    and trigger_type = 'scheduled_time_reached';

alter table public.automation_rules enable row level security;

drop policy if exists automation_rules_select on public.automation_rules;
create policy automation_rules_select on public.automation_rules
  for select using (public.is_business_member(business_id));

drop policy if exists automation_rules_insert on public.automation_rules;
create policy automation_rules_insert on public.automation_rules
  for insert with check (public.is_business_manager(business_id));

drop policy if exists automation_rules_update on public.automation_rules;
create policy automation_rules_update on public.automation_rules
  for update using (public.is_business_manager(business_id));

drop policy if exists automation_rules_delete on public.automation_rules;
create policy automation_rules_delete on public.automation_rules
  for delete using (public.is_business_manager(business_id));

drop trigger if exists automation_rules_updated_at on public.automation_rules;
create trigger automation_rules_updated_at
  before update on public.automation_rules
  for each row execute function public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- automation_runs
-- ---------------------------------------------------------------------------

create table if not exists public.automation_runs (
  id                uuid primary key default uuid_generate_v4(),

  business_id       uuid not null references public.businesses(id) on delete cascade,
  rule_id           uuid not null references public.automation_rules(id) on delete cascade,

  trigger_type      text not null,
  trigger_event_id  text not null,

  entity_type       text,
  entity_id         text,

  status            text not null default 'queued'
                      check (
                        status in (
                          'queued',
                          'processing',
                          'succeeded',
                          'failed',
                          'skipped'
                        )
                      ),

  action_results    jsonb not null default '[]'::jsonb
                      check (jsonb_typeof(action_results) = 'array'),

  attempt_count     integer not null default 0
                      check (attempt_count >= 0),

  claimed_at        timestamptz,
  failed_at         timestamptz,
  succeeded_at      timestamptz,

  last_error        jsonb,

  idempotency_key   text not null,

  execution_depth   integer not null default 0
                      check (
                        execution_depth >= 0
                        and execution_depth <= 5
                      ),

  source            text not null default 'event'
                      check (
                        source in (
                          'event',
                          'schedule',
                          'manual',
                          'automation'
                        )
                      ),

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index if not exists idx_arun_idempotency
  on public.automation_runs(business_id, idempotency_key);

create index if not exists idx_arun_business_status
  on public.automation_runs(business_id, status)
  where status in ('queued', 'processing', 'failed');

create index if not exists idx_arun_stale
  on public.automation_runs(business_id, status, claimed_at)
  where status = 'processing';

create index if not exists idx_arun_rule
  on public.automation_runs(business_id, rule_id, created_at desc);

alter table public.automation_runs enable row level security;

drop policy if exists automation_runs_select on public.automation_runs;
create policy automation_runs_select on public.automation_runs
  for select using (public.is_business_member(business_id));

drop trigger if exists automation_runs_updated_at on public.automation_runs;
create trigger automation_runs_updated_at
  before update on public.automation_runs
  for each row execute function public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- automation_notifications
-- ---------------------------------------------------------------------------

create table if not exists public.automation_notifications (
  id            uuid primary key default uuid_generate_v4(),
  business_id   uuid not null references public.businesses(id) on delete cascade,
  rule_id       uuid references public.automation_rules(id) on delete set null,
  run_id        uuid references public.automation_runs(id) on delete set null,
  title         text not null check (char_length(title) > 0 and char_length(title) <= 200),
  message       text not null check (char_length(message) > 0 and char_length(message) <= 2000),
  read          boolean not null default false,
  created_at    timestamptz not null default now()
);

create index if not exists idx_anot_business
  on public.automation_notifications(business_id);

create index if not exists idx_anot_business_unread
  on public.automation_notifications(business_id, created_at desc)
  where read = false;

alter table public.automation_notifications enable row level security;

drop policy if exists automation_notifications_select on public.automation_notifications;
create policy automation_notifications_select on public.automation_notifications
  for select using (public.is_business_member(business_id));

drop policy if exists automation_notifications_insert on public.automation_notifications;
create policy automation_notifications_insert on public.automation_notifications
  for insert with check (true);

drop policy if exists automation_notifications_update on public.automation_notifications;
create policy automation_notifications_update on public.automation_notifications
  for update using (public.is_business_member(business_id));

drop policy if exists automation_notifications_delete on public.automation_notifications;
create policy automation_notifications_delete on public.automation_notifications
  for delete using (public.is_business_manager(business_id));
