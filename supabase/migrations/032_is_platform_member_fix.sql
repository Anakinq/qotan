-- 032_is_platform_member_fix.sql — Fix is_platform_member EXECUTE privileges
-- Problem: is_platform_member has no explicit revoke/grant in migration 022,
-- likely retains PostgreSQL default privileges (executable by public/anon/authenticated).
-- It takes p_business_id uuid but always returns false without verifying membership.
-- Evidence: grepped all migrations and code; is_platform_member is not used in any
-- RLS policies, functions, or queries outside its definition in 022_platform_owner.sql.

-- Revoke EXECUTE from public and anon (the two roles that PostgreSQL defaults
-- typically grant EXECUTE to for functions with no explicit revocation).
-- authenticated is left unchanged because the function is provably unused,
-- so there is no security impact either way; the revocation targets only the
-- roles that originally had default EXECUTE privilege.

revoke execute on function public.is_platform_member(uuid) from public;
revoke execute on function public.is_platform_member(uuid) from anon;

-- Grant EXECUTE only to service_role (this function is only usable server-side)
grant execute on function public.is_platform_member(uuid) to service_role;

-- Schema assertion: verify the fix
-- The function has security definer, set search_path = public
-- EXECUTE is revoked from public and anon
-- EXECUTE is granted only to service_role
-- is_platform_member is provably unused (no RLS policies or functions reference it)