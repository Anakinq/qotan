-- 008_action_engine.sql
-- Phase 4.3: controlled action-engine state.
--
-- action_requests is the single persistence point for the AI action engine:
--   * confirmation lifecycle (proposed -> confirmed -> executed|failed)
--   * decline / expiry transitions (proposed -> rejected|expired)
--   * idempotency (one active proposal per (business, conversation, action, key))
--   * audit-friendly result/error payloads
--
-- The engine only ever calls the existing SECURITY DEFINER RPCs
-- (create_order / set_order_status / set_order_notes) from the member session
-- client, so every mutation keeps its Phase 2 invariants (server-side totals,
-- stock discipline, legal transitions, tenant scoping). This table stores the
-- engine's own bookkeeping; it performs no business mutation by itself.

create table if not exists public.action_requests (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  action text not null check (action in ('CREATE_ORDER', 'CANCEL_ORDER', 'UPDATE_ORDER')),
  idempotency_key text not null,
  parameters jsonb not null,
  parameters_hash text not null,
  status text not null default 'proposed'
    check (status in ('proposed', 'confirmed', 'executed', 'failed', 'rejected', 'expired')),
  result jsonb,
  error jsonb,
  expires_at timestamptz,
  executed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.action_requests is
  'Phase 4.3 action-engine bookkeeping: confirmation lifecycle + idempotency. Does not mutate business data itself.';

-- At most one ACTIVE proposal per identity: 'proposed' and 'confirmed' rows
-- are the live confirmation state. Executed/failed/rejected/expired rows may
-- repeat the same key, which allows a fresh proposal for the same request.
create unique index if not exists action_requests_active_key_uidx
  on public.action_requests (business_id, conversation_id, action, idempotency_key)
  where (status in ('proposed', 'confirmed'));

create index if not exists action_requests_conversation_idx
  on public.action_requests (business_id, conversation_id, status, created_at desc);

create index if not exists action_requests_customer_idx
  on public.action_requests (customer_id);

create index if not exists action_requests_key_idx
  on public.action_requests (business_id, conversation_id, action, idempotency_key);

drop trigger if exists action_requests_updated_at on public.action_requests;
create trigger action_requests_updated_at
  before update on public.action_requests
  for each row execute procedure public.update_updated_at_column();

alter table public.action_requests enable row level security;

drop policy if exists "action_requests viewable to business members" on public.action_requests;
create policy "action_requests viewable to business members"
  on public.action_requests
  for select using (public.is_business_member(business_id));

drop policy if exists "action_requests insertable by business members" on public.action_requests;
create policy "action_requests insertable by business members"
  on public.action_requests
  for insert with check (public.is_business_member(business_id));

drop policy if exists "action_requests updatable by business members" on public.action_requests;
create policy "action_requests updatable by business members"
  on public.action_requests
  for update using (public.is_business_member(business_id));
