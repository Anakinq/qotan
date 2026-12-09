# QOTAN — Manual Tasks (human required)

Ordered by priority. Nothing here blocks the autonomous work; these are things only a human can do.

---

## RPC Privilege Verification

1. **Verify RPC execute privileges.** When a local/disposable Supabase database and `psql` are available, run `scripts/verify-rpc-privileges.sql` against that database. Confirm:
   - All SECURITY DEFINER functions have `search_path = public`
   - Functions with `security definer` do NOT grant EXECUTE to `public, anon, authenticated` (unless intended)
   - Service-role-only functions have EXECUTE granted only to `service_role`
   - No function accidentally grants EXECUTE to anon/authenticated beyond the documented patterns
   - See `SECURITY_RPC_AUDIT.md` for the source-level inventory reviewed through migration 038.
   - Live catalog checks on 2026-12-08 confirmed the intended server-only grants after the direct production hotfix. Reconcile migration history before any future schema deployment.

### Current production database status (2026-12-08)

The earlier client access to Vault helpers was a P0 exposure. The direct production hotfix has been applied, and catalog checks confirm 17 intended server-only SECURITY DEFINER RPCs deny `anon` and `authenticated` and allow `service_role`, including the Vault and payment/connector RPCs. The 14 remaining client-callable SECURITY DEFINER functions are member/role-scoped business actions or authorization predicates; do not blanket-revoke them. The connected project was `ACTIVE_HEALTHY`; Supabase's issue scan found warnings, not a critical security issue.

This fix was applied directly because the live project has no `supabase_migrations.schema_migrations` table and the CLI migration list is empty. Reconcile the existing schema/history before any future migration push; do not replay all numbered migrations. Review historical access logs and rotate affected integration credentials if earlier exposure cannot be ruled out. The last 24 hours of available edge logs showed no call to `get_business_secret`; that does not rule out earlier access.

The live project has RLS enabled on all 57 ordinary `public` tables and 128 policies. Remaining Supabase warnings: leaked-password protection is disabled; 15 RLS policies re-evaluate auth helpers per row; 51 foreign keys lack covering indexes; `pg_trgm` is installed in `public`; and two functions have mutable search paths. Follow Supabase's production checklist and review these items before scaling.

Other last-24-hour signals need triage before a public launch: 28 HTTP 521 responses (11 `/auth/v1/health`, 11 `/rest-admin/v1/ready`, 6 `/auth/v1/token`); Postgres logs include 5 `57P01` FATAL events, 4 `42P01` missing-relation errors, and 2 `23505` unique violations; Auth logs include 3 `over_email_send_rate_limit` responses (429). The project was `ACTIVE_HEALTHY` when inspected, but correlate these events with deploys and requests and confirm they are understood.

## Before launch

2. **Reconcile database migration history.** Compare the live schema against canonical migrations and establish reliable tracking before any `db push`; validate schema changes on staging. The RPC grant hotfix is already live, but no migration ledger exists. Do not replay every numbered migration or alternate combined snapshot.
3. **Seed the first platform owner.** After deploying env vars and applying migrations, run the bootstrap script (added in task 1.4). The target person must have signed up first (a `profiles` row must exist):
   ```
   npm run bootstrap:owner -- your-email@example.com
   ```
   (equivalent: `node --env-file-if-exists=.env.local scripts/bootstrap-platform-owner.ts your-email@example.com`)
   Requires `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) + `SUPABASE_SERVICE_ROLE_KEY` in the environment. It inserts one `qotan_owner` row and writes a platform audit log. Idempotent — safe to re-run; an existing platform role is left untouched. Do not share the service-role key.
4. **Set Vercel environment variables** (Production + Preview) — see `docs/LAUNCH_GUIDE.md` for the full list. At minimum: Supabase URL/keys, `NEXT_PUBLIC_APP_URL`, AI provider key/model, and every cron secret.
5. **Remove stale env vars from deployed environments** (they are unused by the code): `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `QOTAN_DEMO_BUSINESS_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Platform `PAYSTACK_SECRET_KEY` is now a server-only runtime variable; per-business Paystack/channel secrets remain in Supabase Vault.
6. **Configure the domain + SSL** in Vercel, then set `NEXT_PUBLIC_APP_URL` to the real domain **before** registering channel webhooks.
7. **Start channel approvals early** — Meta WhatsApp business verification + app review + message-template approval takes days-to-weeks. Telegram needs none.
8. **Confirm cron schedules** are active in the Vercel dashboard after deploy (channels, automations, marketing, audit-cleanup, briefing).
9. **Enable Supabase backups + point-in-time recovery**, and document the restore procedure. Export all keys/secrets to a password manager.
10. **Confirm plan prices and renewal terms.** The live catalog currently lists Starter at ₦15,000/month and Growth at ₦45,000/month; confirm those are the intended public prices and clearly disclose that checkout currently buys one billing period at a time.
11. **Connect Paystack in the Vercel test environment.** Set `PAYSTACK_MODE=test` and server-only `PAYSTACK_SECRET_KEY=sk_test_…`; if available, also set `PAYSTACK_WEBHOOK_SECRET=whsec_…`. Register `https://<domain>/api/webhooks/paystack-platform` and test success, failure, amount mismatch, duplicate, delayed, and stale-signature events. Never paste secrets into chat or commit them.
12. **Configure Whapi channel** - add Whapi credentials to Vault, register webhook, test verification probe, verify connection reaches "connected".
13. **Verify AI provider in Vercel Preview.** A one-message live check from this environment returned a network error, so verify `/api/ai/diagnostics` after setting the provider key/model in Vercel. Add a small, reviewed evaluation set for business facts, prices, ambiguity, order totals, privacy, and handoff before enabling automatic replies.
14. **Legal/ops**: publish privacy policy + terms; confirm data-processing notes (you store customer messages); set a support email in `platform_settings`.
15. **Finish paid subscription UX before charging customers.** Add a customer-facing plan page, renewal/cancellation behavior, and verified payment reconciliation. Current platform checkout is a one-period charge; automatic renewal and customer plan management are not implemented.

## After launch / monitoring

16. Migrate in-memory rate limiting to a distributed store before scaling beyond one serverless instance; the current limiter is per-instance.
