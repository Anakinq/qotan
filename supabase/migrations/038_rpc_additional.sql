-- Migration 038: reassert privileges for late owner/platform RPCs.

-- Used only by the trusted owner-chat confirmation flow.
revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from public, anon, authenticated;
grant execute on function public.check_owner_chat_confirmation_rate_limit(uuid) to service_role;

-- Unused compatibility helper; do not expose it to client roles.
revoke all on function public.is_platform_member(uuid) from public, anon, authenticated;
grant execute on function public.is_platform_member(uuid) to service_role;

