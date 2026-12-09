-- Migration 034: AI reply mode (Phase 5.1)
--
-- Adds per-business AI reply mode: auto | approval | off
-- - auto: AI responds automatically (current behavior)
-- - approval: AI saves drafts in inbox, sends only after owner approval
-- - off: AI disabled, human-only responses

alter table public.ai_agent_settings
  add column if not exists reply_mode text not null default 'auto'
    check (reply_mode in ('auto', 'approval', 'off'));

comment on column public.ai_agent_settings.reply_mode is
  'AI reply mode: auto (auto-reply), approval (draft for approval), off (AI disabled)';

-- Add index for filtering
create index if not exists idx_ai_agent_settings_reply_mode
  on public.ai_agent_settings(reply_mode);

-- Update existing businesses to 'auto' (default behavior preserved)
update public.ai_agent_settings
  set reply_mode = 'auto'
  where reply_mode is null;