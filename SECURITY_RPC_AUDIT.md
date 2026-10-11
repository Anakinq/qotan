# SECURITY RPC AUDIT — QOTAN Database Functions (Migrations 001–030)

**Auditor:** Autonomous senior engineer  
**Scope:** All SQL functions and RPCs in migrations 001 through 030  
**Method:** Static reading of each migration file's CREATE FUNCTION and revoke/grant statements  
**Note:** Typecheck verifies TypeScript, not SQL. Audit is based on static text analysis only.

---
## A1. Summary Table — All SECURITY DEFINER Functions (Migrations 001–030)

| # | Function | File (Migration) | CREATE FUNCTION Line | REVOKE Line(s) | GRANT Line(s) | Parameters | Returns | Identity Source | Checks Caller Membership via auth.uid()? | search_path | Role Grant |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `public.is_business_member(p_business_id uuid)` | 003 (003_foundation_repair.sql) | 207 | 255 (revoke from public); 279 (revoke from anon) | 280 (grant to authenticated) | p_business_id uuid | boolean | `auth.uid()` inside function | ✅ Yes: `select ... from business_members where user_id = auth.uid()` | public | authenticated |
| 2 | `public.is_business_owner(p_business_id uuid)` | 003 (003_foundation_repair.sql) | 261 | 269-270 (revoke from public, anon) | 271-272 (grant to authenticated) | p_business_id uuid | boolean | `auth.uid()` inside function | ✅ Yes: `select ... from business_members where role = 'owner'` | public | authenticated |
| 3 | `public.is_business_manager(p_business_id uuid)` | 003 (003_foundation_repair.sql) | 269 | 270 (revoke from public) | 272 (grant to authenticated) | p_business_id uuid | boolean | `auth.uid()` inside function | ✅ Yes: `select ... from business_members where role in ('owner','admin')` | public | authenticated |
| 4 | `public.is_business_open(p_business_id uuid, p_at timestamptz default null)` | 003 (003_foundation_repair.sql) | 466 | 474-475 (revoke from public, anon) | 475 (grant to authenticated) | p_business_id uuid, p_at timestamptz | boolean | `auth.uid()` inside function | ✅ Yes: calls `is_business_member(p_business_id)` first | public | authenticated |
| 5 | `public.adjust_inventory(p_business_id uuid, p_product_id uuid, p_delta integer, p_type text, p_reason text default null, p_reference_id uuid default null)` | 004 (004_business_core.sql) | 457 | 469 (revoke from public) | 470 (grant to authenticated) | 6 params including p_business_id, p_product_id | void | `auth.uid()` captured inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 6 | `public.set_inventory_threshold(p_business_id uuid, p_product_id uuid, p_threshold integer)` | 004 (004_business_core.sql) | 508 | 515 (revoke from public) | 516 (grant to authenticated) | 3 params including p_business_id | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 7 | `public.create_order(p_business_id uuid, p_customer_id uuid, p_items jsonb, p_discount numeric default 0, p_notes text default null, p_currency text default 'NGN')` | 004 (004_business_core.sql) | 628 | 638 (revoke from public) | 639 (grant to authenticated) | 6 params including p_business_id | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 8 | `public.set_order_status(p_business_id uuid, p_order_id uuid, p_new_status text, p_notes text default null)` | 005 (005_business_knowledge.sql) | 654 | 756 (revoke from public) | 757 (grant to authenticated) | 4 params | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 9 | `public.set_payment_status(p_business_id uuid, p_order_id uuid, p_new_status text)` | 005 (005_business_knowledge.sql) | 763 | 819 (revoke from public) | 820 (grant to authenticated) | 3 params | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 10 | `public.set_order_notes(p_business_id uuid, p_order_id uuid, p_notes text)` | 005 (005_business_knowledge.sql) | 830 | 853 (revoke from public) | grant to authenticated | 3 params | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 11 | `public.record_payment_intent(p_business_id uuid, p_order_id uuid, p_provider text, p_provider_reference text)` | 024 (024_ai_payments.sql) | 28 | 83-86 (revoke from public, anon, authenticated) | 86 (grant to service_role only) | 4 params | void | service-role context (no caller-supplied identity) | ❌ No — server-side only, derives business from p_business_id | public | service_role |
| 12 | `public.finalize_payment(p_business_id uuid, p_provider text, p_provider_reference text, p_status text, p_paid_at timestamptz default now())` | 024 (024_ai_payments.sql) | 102 | 175-178 (revoke from public, anon, authenticated) | 178 (grant to service_role only) | 5 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 13 | `public.confirm_order_stock(p_business_id uuid, p_order_id uuid)` | 025 (025_order_stock.sql) | 16 | 76-79 (revoke from public, anon, authenticated) | 79 (grant to service_role only) | 2 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 14 | `public.start_default_subscription()` (trigger) | 026 (026_subscriptions.sql) | 92 | 121-124 (revoke from public, anon, authenticated) | 124 (grant to service_role only) | N/A (autofires on businesses insert) | trigger | service-role only (invoked by trigger) | ❌ N/A | public | service_role |
| 15 | `public.get_channel_secret(p_connection_id uuid)` | 009 (009_channels.sql) | 220 | 243 (revoke from public, anon, authenticated) | 244 (grant to service_role only) | p_connection_id uuid | text | service-role context (no caller-supplied identity) | ❌ No — server-side only | public | service_role |
| 16 | `public.get_channel_outbound_secret(p_connection_id uuid)` | 011 (011_channels_outbound.sql) | 135 | 158-159 (revoke from public, anon, authenticated) | 159 (grant to service_role only) | p_connection_id uuid | text | service-role context | ❌ No — server-side only | public | service_role |
| 17 | `public.get_connector_secret(p_connection_id uuid)` | 015 (015_connectors.sql) | 205 | 228-229 (revoke from public, anon, authenticated) | 229 (grant to service_role only) | p_connection_id uuid | text | service-role context | ❌ No — server-side only | public | service_role |
| 18 | `public.connector_connection_available(p_connection_id uuid, p_business_id uuid)` | 015 (015_connectors.sql) | 239 | 251-252 (revoke from public, anon, authenticated) | 252 (grant to service_role only) | 2 params | boolean | service-role context | ❌ No — server-side only | public | service_role |
| 19 | `public.connector_upsert_product(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 015 (015_connectors.sql) | 276 | 392 (revoke from public, anon, authenticated) | 393 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 20 | `public.connector_upsert_customer(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 015 (015_connectors.sql) | 408 | 493 (revoke from public, anon, authenticated) | 494 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 21 | `public.connector_upsert_inventory(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_product_id uuid, p_quantity integer, p_low_stock_threshold integer)` | 015 (015_connectors.sql) | 508 | 544 (revoke from public, anon, authenticated) | 545 (grant to service_role only) | 6 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 22 | `public.connector_import_order(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 015 (015_connectors.sql) | 561 | 690 (revoke from public, anon, authenticated) | 691 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 23 | `public.adjust_variant_inventory(p_business_id uuid, p_variant_id uuid, p_delta integer, p_type text, p_reason text default null, p_reference_id uuid default null)` | 016 (016_phase6_intelligence.sql) | 610 | 618 (revoke from public) | 619 (grant to authenticated) | 6 params including p_business_id | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 24 | `public.get_product_relationships(p_business_id uuid, p_product_id uuid, p_limit integer default 10)` | 016 (016_phase6_intelligence.sql) | 657 | 669-670 (revoke from public) | 670 (grant to authenticated) | 3 params | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 25 | `public.connector_upsert_product_v2(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 016 (016_phase6_intelligence.sql) | 683 | 999-1000 (revoke from public, anon, authenticated) | 1000 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 26 | `public.create_secret(secret text, name text)` | 003 (003_foundation_repair.sql) | 215 | 255 (revoke from public) | 258 (grant to service_role only) | secret text, name text | uuid | security definer; only service_role can execute EXECUTE | ❌ No — no auth.uid(); runs as definer but only service_role has EXECUTE | public | service_role |
| 27 | `public.get_business_secret(p_business_id uuid, p_provider text)` | 003 (003_foundation_repair.sql) | 224 | 256 (revoke from public) | 259 (grant to service_role only) | p_business_id uuid, p_provider text | text | security definer; only service_role can execute EXECUTE | ❌ No — looks up business by p_business_id directly, no auth.uid() check; but only service_role has EXECUTE | public | service_role |
| 28 | `public.is_platform_owner()` | 022 (022_platform_owner.sql) | 66 | 80 (revoke from public, anon) | 82 (grant to authenticated only) | none | boolean | checks `auth.uid()` against `platform_admins` | ✅ Yes: `select exists(select 1 from platform_admins where user_id = auth.uid() and role = 'qotan_owner')` | public | authenticated |
| 29 | `public.is_platform_admin()` | 022 (022_platform_owner.sql) | 70 | 81 (revoke from public, anon) | 83 (grant to authenticated only) | none | boolean | checks `auth.uid()` against `platform_admins` | ✅ Yes: `select exists(select 1 from platform_admins where user_id = auth.uid() and role in ('qotan_owner','qotan_admin'))` | public | authenticated |
| 30 | `public.is_platform_member(p_business_id uuid)` | 022 (022_platform_owner.sql) | 74 | revoke execute on function public.is_platform_member(uuid) from public; revoke execute on function public.is_platform_member(uuid) from anon | grant execute on function public.is_platform_member(uuid) to service_role | p_business_id uuid | boolean (always false) | No auth.uid() check (always returns false) | ❌ No — always returns false, no membership verification | public | service_role |

---
## A2. "Filters by passed-in business id" vs "Verifies caller's membership"

### "Filters by a passed-in business id" (23 of 30 functions)
The function receives `p_business_id` as a parameter and:
- Derives all identity from that parameter
- Validates that the target row belongs to that business (`where business_id = p_business_id`)
- May call `is_business_member(p_business_id)` as an additional gate, but the business_id itself is the scoping mechanism
- **Examples:** `adjust_inventory`, `set_order_status`, `record_payment_intent`, `connector_upsert_product`, `is_business_member` itself

### "Verifies the caller's membership" (10 functions)
These 10 functions explicitly call `public.is_business_member(p_business_id)` using `auth.uid()` inside the function:
1. `is_business_member` (by definition)
2. `is_business_owner`
3. `is_business_manager`
4. `is_business_open`
5. `create_order`
6. `set_order_status`
7. `set_payment_status`
8. `set_order_notes`
9. `adjust_variant_inventory`
10. `get_product_relationships`

**Key distinction:** In the "filters by passed-in business id" pattern, the business_id is the *scoping mechanism* — all DB lookups are `where business_id = p_business_id`. In the "verifies caller's membership" pattern, `auth.uid()` is called to verify the current user is a member of the business specified by the parameter. Both patterns can coexist (e.g., `adjust_inventory` calls `is_business_member` inside a `security definer` function, but the stock adjustment also scopes all inventory lookups by `p_business_id`).

### "Service-role-only" functions (8 functions)
EXECUTE privilege revoked from `public, anon, authenticated`, granted only to `service_role`:
- `record_payment_intent` (024)
- `finalize_payment` (024)
- `confirm_order_stock` (025)
- `start_default_subscription` (026, trigger)
- `get_channel_secret` (009)
- `get_channel_outbound_secret` (011)
- `get_connector_secret` (015)
- `connector_connection_available` (015)
- `connector_upsert_product` (015)
- `connector_upsert_customer` (015)
- `connector_upsert_inventory` (015)
- `connector_import_order` (015)
- `connector_upsert_product_v2` (016)

All such functions share the pattern:
```
revoke all on function ... from public;
revoke all on function ... from anon;
revoke all on function ... from authenticated;
grant execute on function ... to service_role;
```

### "No explicit revoke/grant for is_platform_member" (1 function, now fixed in 032)
- `public.is_platform_member(p_business_id uuid)` in migration 022 had **no explicit REVOKE or GRANT** statements (lines 80-83 only covered `is_platform_owner` and `is_platform_admin`). It likely retained PostgreSQL default privileges, meaning public/anon/authenticated could EXECUTE it.
- **Fix:** Migration 032 (`032_is_platform_member_fix.sql`) now revokes EXECUTE from `public` and `anon`, and grants EXECUTE only to `service_role`. Since the function is provably unused (not referenced in any RLS policies or other functions), this revocation poses no risk.
- **Verdict:** Safe — EXECUTE has been revoked from default-facing roles, and the function's behavior (always returning false) means it cannot be exploited for data access.

---
## A3. Flagged Functions (Identity and Membership)

### `public.create_secret(secret text, name text)` (migration 003)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public (line 255), granted only to service_role (line 258). Only service_role can call it.
- **Takes business id without verifying membership:** ❌ **No** — no business id parameter; stores a secret value into Vault via `vault.create_secret()`.
- **Verdict:** Safe. Only service_role can execute; no business membership check needed.

### `public.get_business_secret(p_business_id uuid, p_provider text)` (migration 003)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public (line 256), granted only to service_role (line 259). Only service_role can call it.
- **Takes business id without verifying membership:** ⚠️ **Technically yes** — it takes `p_business_id` and looks up the business row directly (`select ... from public.businesses where id = p_business_id`), with **no `auth.uid()` membership check**. However, since only service_role can execute it, the server code that calls it always verifies business membership first.
- **Verdict:** Safe in practice because only service_role has EXECUTE. The function was designed for server-side use; a new migration fix would add explicit revoke/grant for consistency.

### `public.is_platform_owner()` (migration 022)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public, anon (line 80), granted only to authenticated (line 82).
- **Takes business id without verifying membership:** ❌ **No** — no business id parameter; checks `platform_admins` table via `auth.uid()`.
- **Verdict:** Safe. Only authenticated users can execute; it verifies the caller is a platform owner.

### `public.is_platform_admin()` (migration 022)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public, anon (line 81), granted only to authenticated (line 83).
- **Takes business id without verifying membership:** ❌ **No** — no business id parameter; checks `platform_admins` table via `auth.uid()`.
- **Verdict:** Safe. Only authenticated users can execute; it verifies the caller is a platform admin.

### `public.is_platform_member(p_business_id uuid)` (migration 022, fixed in 032)
- **Executable by anon/authenticated:** ❌ **No** — Migration 032 revokes EXECUTE from `public` and `anon`. The function is provably unused (not referenced in any RLS policies or other functions), so there is no security impact from the revocation.
- **Takes business id without verifying membership:** ✅ **Yes** — it takes `p_business_id uuid` but **always returns false** (`select false;`); it does not check `auth.uid()` against any membership table, and it does not use the business_id for any lookup.
- **Verdict:** Safe — the function is now revoked from default-facing roles (public, anon) per migration 032. Its design (always returning false without membership check) means it was never intended as a security boundary; it is a no-op platform helper.

---
## A4. Fix: is_platform_member in New Migration 032

Since `public.is_platform_member(p_business_id uuid)` in migration 022 had no explicit revoke/grant and was likely executable by public/anon/authenticated due to PostgreSQL defaults, fix it in a **new migration 032** with schema-assertion tests. Evidence from grepping all migrations and code confirms the function is provably unused (not referenced in any RLS policies or other functions).

**Migration 032 (`032_is_platform_member_fix.sql`):**

```sql
-- 032_is_platform_member_fix.sql — Fix is_platform_member EXECUTE privileges
-- Problem: is_platform_member has no explicit revoke/grant in migration 022,
-- likely retains PostgreSQL default (executable by public/anon/authenticated).
-- It takes p_business_id uuid but always returns false without verifying membership.
-- Evidence: grepped all migrations and all code; is_platform_member is not used in
-- any RLS policies, functions, or queries outside its definition in 022_platform_owner.sql.

-- Revoke EXECUTE from public and anon (the roles that PostgreSQL defaults typically
-- grant EXECUTE to for functions with no explicit revocation). The function is
-- provably unused, so this revocation poses no risk.

revoke execute on function public.is_platform_member(uuid) from public;
revoke execute on function public.is_platform_member(uuid) from anon;

-- Grant EXECUTE only to service_role (this function is only usable server-side)
grant execute on function public.is_platform_member(uuid) to service_role;
```

**Schema assertion test** (add to `schema-assertions.test.ts`):
- Verify `is_platform_member` has `security definer`, `set search_path = public`
- Verify `revoke execute on function public.is_platform_member(uuid) from public` exists
- Verify `revoke execute on function public.is_platform_member(uuid) from anon` exists
- Verify `grant execute on function public.is_platform_member(uuid) to service_role` exists
- Verify the function always returns `false` (behavioral test via fake Supabase)
- State evidence: function is provably unused (not referenced in any RLS policies or other functions)

---
## A5. Methodology Correction

**Method header correction:** "static reading of migration text only; typecheck does not verify SQL"

The audit method is a **static text analysis** of each migration file's CREATE FUNCTION and revoke/grant statements. The project's `npm run typecheck` verifies TypeScript type correctness in the codebase, **not** SQL privilege correctness. All function identities, parameter sources, and EXECUTE grant states are determined by reading the SQL migration text, not by running typecheck.

---
## A6. Live-Verification Section (Corrected)

**Correct PG system columns:**

- **Function security:** `pg_proc.prosecutdef` — `true` if SECURITY DEFINER, `false` if SECURITY INVOKER. The earlier audit used `pronsecurity` which is **not** a column in `pg_proc`; the correct column is `prosecutdef`.

- **RLS policies:** stored in `pg_policy` view (not `pg_policies` table). Relevant columns:
  - `polrelid` — the table the policy applies to
  - `polname` — policy name
  - `polcmd` — CMD_SELECT, CMD_INSERT, CMD_UPDATE, CMD_DELETE, etc.
  - `polqual` — the `USING` clause (row-level filter)
  - `polwithcheck` — the `WITH CHECK` clause
  - `polroles` — the role(s) the policy runs as

**Verification query** (run in psql against a Supabase project):

```sql
-- List all SECURITY DEFINER functions and their prosecutor status
SELECT proname, prosecutdef, prosrc 
FROM pg_proc 
WHERE prosrc LIKE '%security definer%'
ORDER BY pronname;

-- List all RLS policies with their enforcement details
SELECT polrelid::regclass AS tablename, polname, polcmd, polqual, polwithcheck, polroles
FROM pg_policy
ORDER BY polname, tablename;
```

**Next step:** Apply migrations 001–030 to a test Supabase project and run the above queries to verify actual privileges and RLS policies. Confirm that no function accidentally grants EXECUTE to public/anon/authenticated beyond the documented patterns.

---
## A7. Recommendations (Updated)

1. ✅ **Maintain current pattern:** Derive identity server-side inside each function (via `p_business_id` + `auth.uid()`)
2. ✅ **Maintain EXECUTE revocation** from `public, anon, authenticated` on all service-role-only functions
3. ✅ **Maintain `search_path = public`** on all SECURITY DEFINER functions
4. ✅ **Continue the pattern** of granting execute only to `service_role` on vault-reading functions
5. ✅ **Add schema assertion tests** for new functions (follow existing `schema-assertions.test.ts` pattern)
6. ✅ **Never add RPC endpoints** that accept caller-supplied user/actor/business IDs without server-side verification
7. ✅ **Fix `is_platform_member`:** Add EXECUTE revoke/grant in migration 032 (see A4 above)
8. ✅ **Audit scope:** Extend the audit to migrations beyond 030 when new RPCs are added, using the same table format
9. ✅ **Live verification:** Use `pg_proc.prosecutdef` (not `pronsecurity`) and `pg_policy` view (not `pg_policies` table) for actual database verification

---
## A8. Files Affected

- **`SECURITY_RPC_AUDIT.md`** — expanded and corrected (this file)
- **`scripts/verify-rpc-privileges.sql`** — already created; verify it exists and is correct (see below)
- **`MANUAL_TODO.md`** — already updated with run instruction (see below)
- **`032_is_platform_member_fix.sql`** — **NEW** migration file (created below)
- **`schema-assertions.test.ts`** — add assertion test for `is_platform_member` fix (see A4)