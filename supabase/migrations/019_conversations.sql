-- =============================================================================
-- 019_conversations.sql
-- Phase 10: Conversation Engine & Customer Service Foundation
--
-- Extends ai_conversations with:
--   * assigned_to / assigned_at   staff assignment for human handoff
--   * expanded lifecycle          'escalated' and 'resolved' states
--   * assignment index            fast lookups for staff inbox queries
--
-- Does NOT:
--   * create new tables (ai_conversations already exists)
--   * change existing RLS (existing member UPDATE policy covers new columns)
--   * touch Phase 9 automation tables
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Staff assignment columns
-- -----------------------------------------------------------------------------
alter table public.ai_conversations
  add column if not exists assigned_to uuid references public.profiles(id) on delete set null;

alter table public.ai_conversations
  add column if not exists assigned_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. Expand lifecycle states: add 'escalated' and 'resolved'
--    PostgreSQL does not support ALTER CHECK, so we drop and recreate.
-- -----------------------------------------------------------------------------
do $$
declare
  v_name text;
begin
  -- Find and drop the existing status check constraint
  for v_name in
    select conname
    from pg_constraint
    where conrelid = 'public.ai_conversations'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%'
      and pg_get_constraintdef(oid) like '%open%'
  loop
    execute format('alter table public.ai_conversations drop constraint %I', v_name);
  end loop;

  -- Recreate with expanded lifecycle
  alter table public.ai_conversations
    add constraint ai_conversations_status_check
    check (status in (
      'open',
      'closed',
      'waiting_for_customer',
      'waiting_for_business',
      'escalated',
      'resolved'
    ));
end $$;

-- -----------------------------------------------------------------------------
-- 3. Assignment indexes
-- -----------------------------------------------------------------------------
create index if not exists idx_ai_conversations_assigned_to
  on public.ai_conversations (assigned_to)
  where assigned_to is not null;

create index if not exists idx_ai_conversations_business_status_updated
  on public.ai_conversations (business_id, status, updated_at desc);

-- -----------------------------------------------------------------------------
-- 4. Staff assignment audit event type
--    (No new table needed; uses existing integration_audit_logs)
-- -----------------------------------------------------------------------------
