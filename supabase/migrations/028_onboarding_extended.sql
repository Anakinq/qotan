-- Migration 028: Extended onboarding states for Phase 4.1 (guided wizard)
--
-- Adds three new states to the onboarding_state CHECK constraint:
--   connect_channel  — connect a messaging channel (WhatsApp/Telegram)
--   import_data      — import products/FAQs via CSV connector
--   go_live_checklist — final verification before going live

alter table public.businesses
  drop constraint if exists businesses_onboarding_state_check;

alter table public.businesses
  add constraint businesses_onboarding_state_check
    check (onboarding_state in (
      'not_started',
      'activating',
      'command_center',
      'customers',
      'knowledge',
      'teach_qotan',
      'connect_channel',
      'import_data',
      'automations',
      'command_console',
      'first_ai_interaction',
      'go_live_checklist',
      'complete',
      'skipped'
    ));

comment on column public.businesses.onboarding_state is 'QOTAN activation tour state machine: not_started → activating → … → complete/skipped';