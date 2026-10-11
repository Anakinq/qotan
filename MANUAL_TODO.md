# QOTAN — Manual Tasks (human required)

Ordered by priority. Nothing here blocks the autonomous work; these are things only a human can do.

---

## RPC Privilege Verification

1. **Verify RPC execute privileges.** Run `psql "postgresql://postgres:PASSWORD@localhost:54322/postgres?pgbouncer=true" -f scripts/verify-rpc-privileges.sql` against the local/dev Supabase project. Confirm:
   - All SECURITY DEFINER functions have `search_path = public`
   - Functions with `security definer` do NOT grant EXECUTE to `public, anon, authenticated` (unless intended)
   - Service-role-only functions have EXECUTE granted only to `service_role`
   - No function accidentally grants EXECUTE to anon/authenticated beyond the documented patterns
   - See `SECURITY_RPC_AUDIT.md` for the full documented inventory (migrations 001–030).

## Before launch

2. **Apply database migrations.** In the production Supabase project, apply `supabase/migrations/001_*.sql` … through the latest new migration, in numeric order. Never run them against a shared/real DB from this agent.
3. **Seed the first platform owner.** After deploying env vars and applying migrations, run the bootstrap script (added in task 1.4). The target person must have signed up first (a `profiles` row must exist):
   ```
   npm run bootstrap:owner -- your-email@example.com
   ```
   (equivalent: `node --env-file-if-exists=.env.local scripts/bootstrap-platform-owner.ts your-email@example.com`)
   Requires `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) + `SUPABASE_SERVICE_ROLE_KEY` in the environment. It inserts one `qotan_owner` row and writes a platform audit log. Idempotent — safe to re-run; an existing platform role is left untouched. Do not share the service-role key.
4. **Set Vercel environment variables** (Production + Preview) — see `docs/LAUNCH_GUIDE.md` for the full list. At minimum: Supabase URL/keys, `NEXT_PUBLIC_APP_URL`, AI provider key/model, and every cron secret.
5. **Remove stale env vars from deployed environments** (they are unused by the code): `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `QOTAN_DEMO_BUSINESS_ID`, `PAYSTACK_SECRET_KEY`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. Per-business channel secrets live in Supabase Vault, not env; payment keys return in Phase 3 (platform-level `PAYSTACK_SECRET_KEY`).
6. **Configure the domain + SSL** in Vercel, then set `NEXT_PUBLIC_APP_URL` to the real domain **before** registering channel webhooks.
7. **Start channel approvals early** — Meta WhatsApp business verification + app review + message-template approval takes days-to-weeks. Telegram needs none.
8. **Confirm cron schedules** are active in the Vercel dashboard after deploy (channels, automations, marketing, audit-cleanup, briefing).
9. **Enable Supabase backups + point-in-time recovery**, and document the restore procedure. Export all keys/secrets to a password manager.
10. **Edit subscription prices** - the seeded plans use placeholder NGN amounts (see DECISIONS.md) and must be replaced with real prices before billing goes live.
11. **Configure platform Paystack** - set `PAYSTACK_SECRET_KEY` in Vercel env (platform-level), add to Vault, run migration 032, test checkout + webhook end-to-end.
12. **Configure Whapi channel** - add Whapi credentials to Vault, register webhook, test verification probe, verify connection reaches "connected".
13. **Verify AI cost tracking** - confirm `MODEL_PRICING` in `lib/ai/cost.ts` matches current provider rates, update as needed.
14. **Legal/ops**: publish privacy policy + terms; confirm data-processing notes (you store customer messages); set a support email in `platform_settings`.

## After launch / monitoring

15. Add an external error tracker (e.g. Sentry) and an uptime check against `/api/health`.
16. Migrate in-memory rate limiting to a distributed store if you scale beyond one instance.