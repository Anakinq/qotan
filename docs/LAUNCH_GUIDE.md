# Qotan Launch Guide

A practical, ordered checklist to deploy Qotan to production (Vercel + Supabase).

## 1. Pre-deploy

- [ ] Create or confirm the Supabase production project (see `docs/SUPABASE_SETUP.md`).
- [ ] Reconcile the database schema and migration history before applying migrations. For a new empty project, apply the canonical numbered migrations in order. For an existing QOTAN project, do not replay all numbered or combined snapshots blindly; compare the live schema, validate the required delta on staging, then deploy through the normal change process.
- [ ] Create `.env.local` locally for verification and ensure it is not committed.
- [ ] Run full quality gates: `npm run typecheck && npm run lint && npm test && npm run build` (all green).

## 2. Deploy to Vercel

- [ ] Connect Git repo to Vercel, target branch `master` (the current production branch, unless intentionally changed).
- [ ] Build command: `npm run build`; output: `.next`.
- [ ] Set all required environment variables (Production + Preview) in Vercel → Project → Settings → Environment Variables.

### Required env vars (code reads these)
- `NEXT_PUBLIC_APP_URL` — https://your-domain.com (set before webhooks)
- `NEXT_PUBLIC_SUPABASE_URL` — https://xxx.supabase.co
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — public anon key
- `SUPABASE_URL` — https://xxx.supabase.co (canonical; some code uses this)
- `SUPABASE_SERVICE_ROLE_KEY` — service role key (server-only; never exposed to browser)

### AI (Customer Agent) — optional but recommended
- `AI_PROVIDER` — `openrouter` (default) or `openai`
- `OPENROUTER_API_KEY` — required if `AI_PROVIDER=openrouter`
- `OPENAI_API_KEY` — required if `AI_PROVIDER=openai`
- `OPENAI_MODEL` — vendor-prefixed for OpenRouter (e.g. `openai/gpt-4o-mini`), plain name for OpenAI (e.g. `gpt-4o-mini`)
- Tuning (optional): `OPENAI_TEMPERATURE=0.4`, `OPENAI_MAX_TOKENS=512`, `OPENAI_TIMEOUT_MS=15000`, `OPENAI_RETRY_COUNT=1`, `OPENAI_HISTORY_LIMIT=20`

Notes: The AI diagnostics panel surfaces safety issues (key/provider/model mismatches). Keys must live in the slot matching `AI_PROVIDER`.

### Cron secrets (all five required if using scheduled jobs)
Each route checks its own secret in the `x-qotan-cron-secret` header. Set all five route secrets below as strong random values in Vercel Production and add the matching values to Supabase Vault using the names shown:
- `CRON_CHANNELS_SECRET`
- `CRON_AUTOMATIONS_SECRET`
- `CRON_MARKETING_SECRET`
- `CRON_AUDIT_CLEANUP_SECRET`
- `CRON_BRIEFING_SECRET`

Use these Supabase Vault names: `qotan_cron_channels_secret`, `qotan_cron_automations_secret`, `qotan_cron_marketing_secret`, `qotan_cron_audit_cleanup_secret`, and `qotan_cron_briefing_secret`. Also add `qotan_app_url` with the public production HTTPS origin (no path); it must be reachable without Vercel deployment authentication. Never put secret values in migrations or source control. Generate strong random values (e.g. `openssl rand -base64 32`).

Supabase Cron (`pg_cron` + `pg_net`) runs the schedules defined in `supabase/migrations/039_supabase_cron.sql`. Add the Vault entries before applying the migration. To avoid duplicate runs during the transition, deploy the production version with the Vercel `crons` configuration removed first, then apply the Supabase migration. Monitor executions in Supabase **Integrations → Cron** and review the application logs for failed requests.

Moving scheduled work off Vercel avoids its Hobby cron frequency limit; it does not change other Vercel plan restrictions. Confirm the hosting plan is eligible for the intended use.

## 3. Domain, SSL, and Webhooks

- [ ] Configure custom domain in Vercel (provision SSL).
- [ ] Update `NEXT_PUBLIC_APP_URL` to the live HTTPS domain (before registering channel webhooks).
- [ ] Confirm the Vercel project has no Cron schedules; scheduled work is managed by Supabase Cron.
- [ ] For each channel, register webhooks pointing to `/api/webhooks/[channel]` using HTTPS only. See `docs/CHANNEL_SETUP.md`.

## 3.1 Supabase Auth and account protection

- [ ] Configure a custom SMTP sender on the production domain; test signup confirmation, password reset, and delivery at common providers.
- [ ] Enable CAPTCHA and appropriate rate limits for public signup and password-reset flows.
- [ ] Set a strong minimum password length and enable leaked-password protection when the project plan supports it.
- [ ] Require MFA for platform owners and administrators.
- [ ] Verify that email confirmations, redirect URLs, allowed origins, and recovery links use the production HTTPS domain.

## 4. Platform owner bootstrap

The first platform owner must exist as a profile (signed up) before being promoted:
1. Sign up as the intended platform owner in production (`/auth/signup`).
2. Bootstrap them as `qotan_owner`:
   ```bash
   npm run bootstrap:owner -- owner@example.com
   ```
   Requires `SUPABASE_URL`/`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the environment where you run this. Idempotent; leaves existing role untouched. Writes a platform audit log.

See `MANUAL_TODO.md` item 2 for details.

## 5. Cron & Monitoring

- [ ] Verify all five cron jobs are active in Supabase **Integrations → Cron** and requests reach the production endpoints.
- [ ] Confirm proxy allows `/api/cron/*` only when a valid secret is present (already enforced).
- [ ] Monitor logs and `/api/ai/diagnostics` for AI config health; investigate any safety warnings/errors.
- [ ] Add an uptime check for `/api/health` and an error alert channel before inviting public users.
- [ ] Load-test the staging deployment with realistic concurrent businesses and conversations; inspect slow database queries and provider timeouts.

## 6. Security & cleanup

- [ ] Remove stale environment variables from deployed environments (listed in `MANUAL_TODO.md` item 4). Do not delete them from `.env.example` history unnecessarily; they are unused by code.
- [ ] Ensure channel secrets remain in Supabase Vault (per-business) — never in env vars.
- [ ] Backups: confirm the plan's backup retention, enable PITR if required, and perform a restore drill before launch.
- [ ] Publish privacy and terms pages, explain how customer messages and business data are used and retained, and document export/deletion and support contact paths.

## 7. Go-live checklist

- [ ] Full build + tests green in production build.
- [ ] Health checks pass (`/api/health`).
- [ ] AI diagnostics show "Configuration looks safe" (or only acceptable warnings).
- [ ] Platform owner can access `/owner/*` and see metrics.
- [ ] Business signup/login works end-to-end.
- [ ] Channels configured per business (see `docs/CHANNEL_SETUP.md`).
- [ ] Complete one end-to-end test for each enabled channel from inbound customer message through reply, order creation, human handover, and recovery after a provider failure.
- [ ] Configure a server-only `PAYSTACK_SECRET_KEY` and matching `PAYSTACK_MODE=test` in the test deployment. The test key must start with `sk_test_`; run checkout, amount verification, duplicate webhook, and delayed webhook checks before enabling paid plans.
- [ ] If available in the Paystack dashboard, configure its test webhook signing secret as server-only `PAYSTACK_WEBHOOK_SECRET` (`whsec_...`). Set the webhook URL to `/api/webhooks/paystack-platform`; the endpoint verifies the current timestamped `Paystack-Signature` or the legacy `x-paystack-signature`.
- [ ] The platform checkout currently charges one billing period at a time. Automatic recurring renewals and a customer-facing plan management page are still required before selling paid subscriptions publicly.
- [ ] Verify the business-level Paystack integration separately at `/api/webhooks/paystack` using a business's test key. Keep that API secret active because the current order-payment webhook verifies its legacy signature and re-checks the transaction with Paystack.
