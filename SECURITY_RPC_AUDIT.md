# SECURITY RPC AUDIT — QOTAN Database Functions (Migrations 001–038)

**Auditor:** Autonomous senior engineer  
**Scope:** SECURITY DEFINER RPCs reviewed in the numbered migrations through 038
**Method:** Static review of function definitions, ACL statements, application call sites, and schema assertions
**Status:** Source-level review only. The live database catalog was not queried; 61 database/provider integration tests were skipped by the full suite.

---
## A1. Summary Table — Reviewed SECURITY DEFINER RPCs (Migrations 001–038)

| # | Function | File (Migration) | CREATE FUNCTION Line | REVOKE Line(s) | GRANT Line(s) | Parameters | Returns | Identity Source | Checks Caller Membership via auth.uid()? | search_path | Role Grant |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `public.is_business_member(p_business_id uuid)` | 003 (003_foundation_repair.sql) | 207 | 255 (revoke from public); 279 (revoke from anon) | 280 (grant to authenticated) | p_business_id uuid | boolean | `auth.uid()` inside function | ✅ Yes: `select ... from business_members where user_id = auth.uid()` | public | authenticated |
| 2 | `public.is_business_owner(p_business_id uuid)` | 005 (005_business_knowledge.sql) | 253 | 269-270 (revoke from public, anon) | 271-272 (grant to authenticated) | p_business_id uuid | boolean | `auth.uid()` inside function | ✅ Yes: `select ... from business_members where role = 'owner'` | public | authenticated |
| 3 | `public.is_business_manager(p_business_id uuid)` | 005 (005_business_knowledge.sql) | 261 | 270 (revoke from public) | 272 (grant to authenticated) | p_business_id uuid | boolean | `auth.uid()` inside function | ✅ Yes: `select ... from business_members where role in ('owner','admin')` | public | authenticated |
| 4 | `public.is_business_open(p_business_id uuid, p_at timestamptz default null)` | 005 (005_business_knowledge.sql) | 406 | 474 (revoke from public, anon) | 475 (grant to authenticated) | p_business_id uuid, p_at timestamptz | jsonb | `auth.uid()` inside function | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 5 | `public.adjust_inventory(p_business_id uuid, p_product_id uuid, p_delta integer, p_type text, p_reason text default null, p_reference_id uuid default null)` | 004 (004_business_core.sql) | 457 | 469 (revoke from public) | 470 (grant to authenticated) | 6 params including p_business_id, p_product_id | void | `auth.uid()` captured inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 6 | `public.set_inventory_threshold(p_business_id uuid, p_product_id uuid, p_threshold integer)` | 004 (004_business_core.sql) | 508 | 515 (revoke from public) | 516 (grant to authenticated) | 3 params including p_business_id | void | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 7 | `public.create_order(p_business_id uuid, p_customer_id uuid, p_items jsonb, p_discount numeric default 0, p_notes text default null, p_currency text default 'NGN')` | 004 (004_business_core.sql) | 523 | 638 (revoke from public, anon) | 639 (grant to authenticated) | 6 params including p_business_id | jsonb | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 8 | `public.set_order_status(p_business_id uuid, p_order_id uuid, p_new_status text, p_notes text default null)` | 004/016 (business core/intelligence) | 651 / 312 | 756 / 423 (revoke from public, anon) | 757 / 424 (grant to authenticated) | 4 params | jsonb | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 9 | `public.set_payment_status(p_business_id uuid, p_order_id uuid, p_new_status text)` | 004 (004_business_core.sql) | 763 | 819 (revoke from public, anon) | 820 (grant to authenticated) | 3 params | jsonb | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 10 | `public.set_order_notes(p_business_id uuid, p_order_id uuid, p_notes text)` | 004 (004_business_core.sql) | 825 | 853 (revoke from public, anon) | 854 (grant to authenticated) | 3 params | jsonb | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 11 | `public.record_payment_intent(p_business_id uuid, p_order_id uuid, p_provider text, p_provider_reference text)` | 024 (024_ai_payments.sql) | 21 | 83-85 (revoke from public, anon, authenticated) | 86 (grant to service_role only) | 4 params | jsonb | service-role context | ❌ No — server-side only; scopes using supplied business and order IDs | public | service_role |
| 12 | `public.finalize_payment(p_business_id uuid, p_provider text, p_provider_reference text, p_status text, p_paid_at timestamptz default now())` | 024 (024_ai_payments.sql) | 94 | 175-177 (revoke from public, anon, authenticated) | 178 (grant to service_role only) | 5 params | jsonb | service-role context | ❌ No — server-side only | public | service_role |
| 13 | `public.confirm_order_stock(p_business_id uuid, p_order_id uuid)` | 025 (025_order_stock.sql) | 11 | 76-78 (revoke from public, anon, authenticated) | 79 (grant to service_role only) | 2 params | jsonb | service-role context | ❌ No — server-side only | public | service_role |
| 14 | `public.start_default_subscription()` (trigger) | 026 (026_subscriptions.sql) | 92 | 121-124 (revoke from public, anon, authenticated) | 124 (grant to service_role only) | N/A (autofires on businesses insert) | trigger | service-role only (invoked by trigger) | ❌ N/A | public | service_role |
| 15 | `public.get_channel_secret(p_connection_id uuid)` | 009 (009_channels.sql) | 220 | 243 (revoke from public, anon, authenticated) | 244 (grant to service_role only) | p_connection_id uuid | text | service-role context (no caller-supplied identity) | ❌ No — server-side only | public | service_role |
| 16 | `public.get_channel_outbound_secret(p_connection_id uuid)` | 011 (011_channels_outbound.sql) | 135 | 158-159 (revoke from public, anon, authenticated) | 159 (grant to service_role only) | p_connection_id uuid | text | service-role context | ❌ No — server-side only | public | service_role |
| 17 | `public.get_connector_secret(p_connection_id uuid)` | 015 (015_connectors.sql) | 205 | 228-229 (revoke from public, anon, authenticated) | 229 (grant to service_role only) | p_connection_id uuid | text | service-role context | ❌ No — server-side only | public | service_role |
| 18 | `public.connector_connection_available(p_connection_id uuid, p_business_id uuid)` | 015 (015_connectors.sql) | 239 | 251-252 (revoke from public, anon, authenticated) | 252 (grant to service_role only) | 2 params | boolean | service-role context | ❌ No — server-side only | public | service_role |
| 19 | `public.connector_upsert_product(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 015 (015_connectors.sql) | 276 | 392 (revoke from public, anon, authenticated) | 393 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 20 | `public.connector_upsert_customer(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 015 (015_connectors.sql) | 408 | 493 (revoke from public, anon, authenticated) | 494 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 21 | `public.connector_upsert_inventory(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_product_id uuid, p_quantity integer, p_low_stock_threshold integer)` | 015 (015_connectors.sql) | 508 | 544 (revoke from public, anon, authenticated) | 545 (grant to service_role only) | 6 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 22 | `public.connector_import_order(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 015 (015_connectors.sql) | 561 | 690 (revoke from public, anon, authenticated) | 691 (grant to service_role only) | 4 params | void | service-role context | ❌ No — server-side only | public | service_role |
| 23 | `public.adjust_variant_inventory(p_business_id uuid, p_variant_id uuid, p_delta integer, p_type text, p_reason text default null, p_reference_id uuid default null)` | 016 (016_phase6_intelligence.sql) | 538 | 618 (revoke from public) | 619 (grant to authenticated) | 6 params including p_business_id | jsonb | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 24 | `public.get_product_relationships(p_business_id uuid, p_product_id uuid, p_limit integer default 10)` | 016 (016_phase6_intelligence.sql) | 626 | 669 (revoke from public, anon) | 670 (grant to authenticated) | 3 params | jsonb | `auth.uid()` inside; `is_business_member` called | ✅ Yes: calls `is_business_member(p_business_id)` | public | authenticated |
| 25 | `public.connector_upsert_product_v2(p_business_id uuid, p_connection_id uuid, p_external_ref text, p_payload jsonb)` | 016 (016_phase6_intelligence.sql) | 676 | 999-1000 (revoke from public, anon, authenticated) | 1000 (grant to service_role only) | 4 params | jsonb | service-role context | ❌ No — server-side only | public | service_role |
| 26 | `public.create_secret(secret text, name text)` | 003 (003_foundation_repair.sql) | 215 | 255 (revoke from public) | 258 (grant to service_role only) | secret text, name text | uuid | security definer; only service_role can execute EXECUTE | ❌ No — no auth.uid(); runs as definer but only service_role has EXECUTE | public | service_role |
| 27 | `public.get_business_secret(p_business_id uuid, p_provider text)` | 003 (003_foundation_repair.sql) | 224 | 256 (revoke from public) | 259 (grant to service_role only) | p_business_id uuid, p_provider text | text | security definer; only service_role can execute EXECUTE | ❌ No — looks up business by p_business_id directly, no auth.uid() check; but only service_role has EXECUTE | public | service_role |
| 28 | `public.is_platform_owner()` | 022 (022_platform_owner.sql) | 66 | 80 (revoke from public, anon) | 82 (grant to authenticated only) | none | boolean | checks `auth.uid()` against `platform_admins` | ✅ Yes: `select exists(select 1 from platform_admins where user_id = auth.uid() and role = 'qotan_owner')` | public | authenticated |
| 29 | `public.is_platform_admin()` | 022 (022_platform_owner.sql) | 70 | 81 (revoke from public, anon) | 83 (grant to authenticated only) | none | boolean | checks `auth.uid()` against `platform_admins` | ✅ Yes: `select exists(select 1 from platform_admins where user_id = auth.uid() and role in ('qotan_owner','qotan_admin'))` | public | authenticated |
| 30 | `public.is_platform_member(p_business_id uuid)` | 022 (022_platform_owner.sql), fixed in 032 and reasserted in 038 | 74 | revoked from public, anon, authenticated | granted to service_role | p_business_id uuid | boolean (always false) | no auth.uid() check | ❌ No — compatibility helper always returns false | public | service_role |
| 31 | `public.check_owner_chat_confirmation_rate_limit(p_link_id uuid)` | 031 (031_owner_chat_confirmations.sql) | 53 | 72-74 (revoke from public, anon, authenticated) | 75 (grant to service_role) | p_link_id uuid | boolean | service-role context | ❌ No — server-side rate-limit check | public | service_role |

---
## A2. Tenant scoping and caller authorization

### Business scoping
`p_business_id` scopes queries and mutations; it does not establish caller identity. Functions still need to verify `auth.uid()` membership/role or be callable only by trusted server code. Examples that combine tenant scoping with caller membership checks include `adjust_inventory` and `set_order_status`.

### Caller membership and role checks (12 functions)
These functions establish caller identity using `auth.uid()` directly or through `is_business_member(p_business_id)`:
1. `is_business_member` (direct check)
2. `is_business_owner` (direct owner-role check)
3. `is_business_manager` (direct owner/admin-role check)
4. `is_business_open`
5. `adjust_inventory`
6. `set_inventory_threshold`
7. `create_order`
8. `set_order_status`
9. `set_payment_status`
10. `set_order_notes`
11. `adjust_variant_inventory`
12. `get_product_relationships`

**Key distinction:** A passed-in business id scopes a query; it does not establish caller identity. User-callable functions must verify membership/role using `auth.uid()` or an equivalent trusted check. Service-only functions do not use browser identity; their safety depends on service-role-only grants and server-side authorization at call sites.

---
## A3. Flagged Functions (Identity and Membership)

### `public.create_secret(secret text, name text)` (migration 003)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public (line 255), granted only to service_role (line 258). Only service_role can call it.
- **Takes business id without verifying membership:** ❌ **No** — no business id parameter; stores a secret value into Vault via `vault.create_secret()`.
- **Verdict:** Safe. Only service_role can execute; no business membership check needed.

### `public.get_business_secret(p_business_id uuid, p_provider text)` (migration 003)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public (line 256), granted only to service_role (line 259). Only service_role can call it.
- **Takes business id without verifying membership:** ⚠️ **Yes** — it looks up the business row directly and does not check `auth.uid()`. Since only `service_role` can execute it, every application call site must authorize the selected business before invoking the RPC.
- **Verdict:** The database grants restrict it to `service_role`; verify authorization at each server call site. Revoking from `public` alone does not remove direct grants to `anon`/`authenticated`.

### `public.is_platform_owner()` (migration 022)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public, anon (line 80), granted only to authenticated (line 82).
- **Takes business id without verifying membership:** ❌ **No** — no business id parameter; checks `platform_admins` table via `auth.uid()`.
- **Verdict:** Safe. Only authenticated users can execute; it verifies the caller is a platform owner.

### `public.is_platform_admin()` (migration 022)
- **Executable by anon/authenticated:** ❌ **No** — EXECUTE revoked from public, anon (line 81), granted only to authenticated (line 83).
- **Takes business id without verifying membership:** ❌ **No** — no business id parameter; checks `platform_admins` table via `auth.uid()`.
- **Verdict:** Safe. Only authenticated users can execute; it verifies the caller is a platform admin.

### `public.is_platform_member(p_business_id uuid)` (migration 022, fixed in 032 and reasserted in 038)
- **Executable by anon/authenticated:** ❌ **No** — Migrations 032 and 038 revoke EXECUTE from `public`, `anon`, and `authenticated`.
- **Takes business id without verifying membership:** ✅ **Yes** — it takes `p_business_id uuid` but **always returns false** (`select false;`); it does not check `auth.uid()` against any membership table, and it does not use the business_id for any lookup.
- **Verdict:** Safe as an unused compatibility helper; it must not be treated as an authorization check.

---
## A4. Privilege migration review

The uncommitted migration 037 originally used incomplete function signatures and revoked authenticated access from member-checked business RPCs. Those statements would have failed to resolve the intended overloads and could have broken RLS and business calls. The corrected migration reasserts service-role-only grants only for payment settlement, Vault access, channel secrets, connector imports, and other trusted server paths. It preserves authenticated grants on member-checked business RPCs and platform predicates.

Migration 038 reasserts service-only access to `check_owner_chat_confirmation_rate_limit(uuid)` and the unused `is_platform_member(uuid)` helper. Migration 032 now explicitly revokes the helper from `authenticated` as well. Source-level schema assertions cover the function signatures and intended role boundaries. On 2026-12-08, the equivalent narrow grants were applied directly to the live project through the Supabase SQL connection and immediately verified. They are not recorded in a migration ledger because the connected database has no `supabase_migrations.schema_migrations` table.

---
## A5. Audit limitation

Migration files describe intended source state, not the currently applied database state. The live check below is a point-in-time read-only inspection of the connected QOTAN project and does not prove historical access or future state.

---
## A6. Live verification

The read-only query in [`scripts/verify-rpc-privileges.sql`](scripts/verify-rpc-privileges.sql) checks `pg_proc.prosecdef`, effective EXECUTE access for `anon`, `authenticated`, and `service_role`, function settings/ACLs, and policies from `pg_policies`.

**Live status (2026-12-08):** Read-only catalog checks against the connected QOTAN production project confirmed all 57 ordinary `public` tables have RLS enabled, with 128 policies across those tables. The first check found that `anon` and `authenticated` could execute `public.get_business_secret(uuid,text)` and `public.create_secret(text,text)`, and client roles could execute `public.is_platform_member(uuid)`. A narrow direct SQL hotfix then revoked client-role execution from all three and granted execution only to `service_role`. A follow-up catalog check verified `anon_execute=false`, `authenticated_execute=false`, and `service_role_execute=true` for each. Record and reconcile this change with the repository before future database deployments; do not replay the numbered migration history until its baseline is understood.

The live function definition for `get_business_secret` also includes a Telegram provider branch not present in the original local migration definition, confirming schema/source drift. No matching call to `/rest/v1/rpc/get_business_secret` appeared in available last-24-hour edge logs; this does not establish that no earlier call occurred.

**Migration-history caution:** The connected database has no `supabase_migrations.schema_migrations` table and the Supabase migration list is empty. This may mean the project was not managed through the CLI; it does not mean the schema is empty. Because the migrations directory also contains alternate combined snapshots, reconcile the live schema and history before any `db push`. Validate a narrow privilege-only migration on staging, then apply and verify the specific live grants in a controlled production change. Do not replay the numbered migration set blindly.

---
## A7. Recommendations (Updated)

1. ✅ **Maintain current pattern:** Derive identity server-side inside each function (via `p_business_id` + `auth.uid()`)
2. ✅ **Maintain EXECUTE revocation** from `public, anon, authenticated` on all service-role-only functions
3. ✅ **Maintain `search_path = public`** on all SECURITY DEFINER functions
4. ✅ **Continue the pattern** of granting execute only to `service_role` on vault-reading functions
5. ✅ **Add schema assertion tests** for new functions (follow existing `schema-assertions.test.ts` pattern)
6. ✅ **Never add RPC endpoints** that accept caller-supplied user/actor/business IDs without server-side verification
7. ✅ **Fix `is_platform_member`:** Migrations 032 and 038 revoke client-role EXECUTE and grant only to `service_role`.
8. ✅ **Audit scope:** Source review extends through migration 038; continue it for later RPCs.
9. **Live verification:** Re-run `scripts/verify-rpc-privileges.sql` after the production grant repair and confirm secret functions are executable only by `service_role`.

---
## A8. Files Affected

- **`SECURITY_RPC_AUDIT.md`** — corrected source-level inventory and limitations
- **`scripts/verify-rpc-privileges.sql`** — read-only live catalog verification query
- **`supabase/migrations/032_is_platform_member_fix.sql`** — client-role revocation
- **`supabase/migrations/037_rpc_privilege_fix.sql` and `038_rpc_additional.sql`** — server-only grants reasserted with complete signatures
- **`supabase/migrations/schema-assertions.test.ts`** — role-boundary assertions for migrations 032, 037, and 038
