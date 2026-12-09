-- Read-only live verification for SECURITY DEFINER functions and RLS policies.
-- Run against the target Supabase database after applying migrations.

-- Effective EXECUTE access includes grants inherited through PUBLIC.
SELECT
  n.nspname AS schema_name,
  p.oid::regprocedure AS function_signature,
  pg_get_userbyid(p.proowner) AS owner_name,
  p.prosecdef AS security_definer,
  p.proconfig AS function_settings,
  p.proacl AS raw_acl,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosecdef
ORDER BY p.proname, pg_get_function_identity_arguments(p.oid);

-- Policies show the actual row filters and the roles to which each applies.
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;
