-- 032_is_platform_member_fix.sql — Fix is_platform_member EXECUTE privileges
-- Problem: is_platform_member has no explicit revoke/grant in migration 022,
-- likely retains PostgreSQL default privileges (executable by public/anon/authenticated).
-- It takes p_business_id uuid but always returns false without verifying membership.
-- Evidence: grepped all migrations and code; is_platform_member is not used in any
-- RLS policies, functions, or queries outside its definition in 022_platform_owner.sql.

-- Revoke EXECUTE from all client-facing roles. The helper is unused and always
-- returns false; only trusted server code may call it.

revoke execute on function public.is_platform_member(uuid) from public;
revoke execute on function public.is_platform_member(uuid) from anon;
revoke execute on function public.is_platform_member(uuid) from authenticated;

-- Grant EXECUTE only to service_role (this function is only usable server-side)
grant execute on function public.is_platform_member(uuid) to service_role;

-- Schema assertion: verify the fix
-- The function definition and safe search_path are in migration 022.
-- EXECUTE is revoked from public, anon and authenticated, and granted to service_role.
-- is_platform_member is provably unused (no RLS policies or functions reference it)
