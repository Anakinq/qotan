-- Add an atomic in-progress state so a proposal cannot be applied twice.
-- Existing proposal data and RLS policies are preserved.

alter table public.knowledge_proposals
  drop constraint if exists knowledge_proposals_status_check;

alter table public.knowledge_proposals
  add constraint knowledge_proposals_status_check
  check (status in ('pending', 'confirmed', 'applying', 'rejected', 'expired', 'applied', 'failed'));

create index if not exists idx_knowledge_proposals_pending_conversation_expiry
  on public.knowledge_proposals (business_id, conversation_id, expires_at)
  where status = 'pending';

notify pgrst, 'reload schema';
