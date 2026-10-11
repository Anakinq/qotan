-- verify-rpc-privileges.sql
-- Read-only query: lists every SECURITY DEFINER function in the public schema
-- with EXECUTE privileges for anon and/or authenticated roles.
-- Run via: psql "postgresql://postgres:PASSWORD@localhost:54322/postgres?pgbouncer=true" -f scripts/verify-rpc-privileges.sql
--
-- Output columns:
--   proname          | function name
--   args             | function argument names
--   anon_can_run     | 'y' if anon can EXECUTE, 'n' otherwise
--   logged_in_can_run| 'y' if authenticated can EXECUTE, 'n' otherwise
--   order            | ordering by privilege state

select p.proname, pg_get_function_identity_arguments(p.oid) as args, has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_run, has_function_privilege('authenticated', p.oid, 'EXECUTE') as logged_in_can_run from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef order by anon_can_run desc, logged_in_can_run desc, p.proname;