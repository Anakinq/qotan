-- =============================================================================
-- 020_teach_qotan.sql
-- Phase 13: Teach QOTAN — Knowledge Proposals.
--
-- Adds the knowledge_proposals table for vendor-driven knowledge updates.
-- Vendors can teach QOTAN new or changed business knowledge conversationally.
-- The system creates structured proposals that vendors confirm before mutation.
--
-- Append-only: runs exactly once in order after 019.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- KNOWLEDGE PROPOSALS
-- Stores proposed knowledge changes before they become authoritative business data.
-- Supports the proposal lifecycle: pending -> confirmed -> applied | rejected | expired | failed
-- -----------------------------------------------------------------------------
create table if not exists public.knowledge_proposals (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  
  -- Knowledge area classification
  knowledge_area text not null check (knowledge_area in (
    'products', 'prices', 'inventory', 'hours', 'location',
    'delivery', 'payment', 'faqs', 'policies'
  )),
  
  -- Operation type
  operation text not null check (operation in ('create', 'update', 'delete')),
  
  -- Target identification (for update/delete operations)
  target_id uuid,
  target_name text not null,
  
  -- Proposed change data
  proposed_data jsonb not null,
  
  -- Current data snapshot for conflict detection (populated at creation)
  current_data jsonb,
  
  -- Human-readable explanation
  explanation text not null,
  
  -- Proposal lifecycle
  status text not null default 'pending' check (status in (
    'pending', 'confirmed', 'rejected', 'expired', 'applied', 'failed'
  )),
  
  -- Confirmation metadata
  confirmed_at timestamptz,
  confirmed_by uuid references public.profiles(id) on delete set null,
  
  -- Application metadata
  applied_at timestamptz,
  applied_by uuid references public.profiles(id) on delete set null,
  
  -- Error tracking
  error jsonb,
  
  -- Timestamps
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.knowledge_proposals is
  'Phase 13: vendor-driven knowledge update proposals. Structured changes that vendors confirm before mutation.';

-- Indexes for performance
create index if not exists idx_knowledge_proposals_business on public.knowledge_proposals(business_id);
create index if not exists idx_knowledge_proposals_business_status on public.knowledge_proposals(business_id, status);
create index if not exists idx_knowledge_proposals_business_area on public.knowledge_proposals(business_id, knowledge_area);
create index if not exists idx_knowledge_proposals_user on public.knowledge_proposals(user_id);
create index if not exists idx_knowledge_proposals_conversation on public.knowledge_proposals(conversation_id);

-- At most one ACTIVE proposal per (business, knowledge_area, target) for updates
-- This prevents conflicting updates to the same knowledge item
create unique index if not exists idx_knowledge_proposals_active_target
  on public.knowledge_proposals (business_id, knowledge_area, target_id)
  where status in ('pending', 'confirmed') and target_id is not null;

-- Updated_at trigger
drop trigger if exists knowledge_proposals_updated_at on public.knowledge_proposals;
create trigger knowledge_proposals_updated_at
  before update on public.knowledge_proposals
  for each row execute procedure public.update_updated_at_column();

-- -----------------------------------------------------------------------------
-- ROW LEVEL SECURITY
-- -----------------------------------------------------------------------------
alter table public.knowledge_proposals enable row level security;

-- Viewable by business members
drop policy if exists "knowledge_proposals viewable to business members" on public.knowledge_proposals;
create policy "knowledge_proposals viewable to business members"
  on public.knowledge_proposals
  for select using (public.is_business_member(business_id));

-- Insertable by business members (owners, admins, staff can create proposals)
drop policy if exists "knowledge_proposals insertable by business members" on public.knowledge_proposals;
create policy "knowledge_proposals insertable by business members"
  on public.knowledge_proposals
  for insert with check (public.is_business_member(business_id));

-- Updatable by business managers (owners and admins can confirm/reject/apply)
drop policy if exists "knowledge_proposals manageable by owners and admins" on public.knowledge_proposals;
create policy "knowledge_proposals manageable by owners and admins"
  on public.knowledge_proposals
  for update using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));
