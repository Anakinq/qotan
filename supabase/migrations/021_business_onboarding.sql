-- Phase 20: Business onboarding state for QOTAN Activation
-- One column per business, default not_started for new businesses.
-- Existing businesses (created before this migration) are marked completed so they never see the tour.

alter table public.businesses
  add column if not exists onboarding_state text not null default 'not_started'
  check (onboarding_state in ('not_started','activating','command_center','customers','knowledge','teach_qotan','automations','command_console','first_ai_interaction','complete','skipped'));

-- Backfill: mark businesses older than 1 hour as complete (existing users must NOT be forced)
update public.businesses
  set onboarding_state = 'complete'
  where onboarding_state = 'not_started'
    and created_at < now() - interval '1 hour';

-- Ensure new businesses start as not_started (default already, but explicit for clarity)
comment on column public.businesses.onboarding_state is 'QOTAN activation tour state machine: not_started → activating → … → complete/skipped';

-- RLS: businesses already have update policy for owners/admins; onboarding_state inherits that.
-- No extra policy needed.
