-- Align outbound queue status constraints with the worker lifecycle.
-- Older channel_outbound_messages tables may still allow 'pending' instead
-- of the 'queued' status written by current workers.

alter table public.channel_outbound_messages
  drop constraint if exists channel_outbound_messages_status_check;

update public.channel_outbound_messages
  set status = 'queued'
  where status = 'pending';

alter table public.channel_outbound_messages
  add constraint channel_outbound_messages_status_check
  check (status in ('queued', 'processing', 'sent', 'failed'));
