# Qotan Launch Guide

A practical, ordered checklist to deploy Qotan to production (Vercel + Supabase).

## 1. Pre-deploy

- [ ] Create Supabase production project (see `docs/SUPABASE_SETUP.md`).
- [ ] Apply all migrations in numeric order from `supabase/migrations/` (001 → latest, 023+). Never edit migrations 001–023.
- [ ] Create `.env.local` locally for verification and ensure it is not committed.
- [ ] Run full quality gates: `npm run typecheck && npm run lint && npm test && npm run build` (all green).

## 2. Deploy to Vercel

- [ ] Connect Git repo to Vercel, target branch `main` (or the chosen production branch).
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

### Cron secrets (all four required if using scheduled jobs)
These are checked per route (`x-qotan-cron-secret` or `Authorization: Bearer`). Vercel Cron sends `Authorization: Bearer $CRON_SECRET`; you can set all four to the same value if you prefer a single shared secret:
- `CRON_CHANNELS_SECRET`
- `CRON_AUTOMATIONS_SECRET`
- `CRON_MARKETING_SECRET`
- `CRON_AUDIT_CLEANUP_SECRET`

Generate strong secrets (e.g. `openssl rand -base64 32`).

## 3. Domain, SSL, and Webhooks

- [ ] Configure custom domain in Vercel (provision SSL).
- [ ] Update `NEXT_PUBLIC_APP_URL` to the live HTTPS domain (before registering channel webhooks).
- [ ] Review `vercel.json` cron definitions (channels, automations, marketing, audit-cleanup, briefing). Ensure they are enabled in Vercel after deploy.
- [ ] For each channel, register webhooks pointing to `/api/webhooks/[channel]` using HTTPS only. See `docs/CHANNEL_SETUP.md`.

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

- [ ] Verify all four cron jobs are active in Vercel Cron dashboard (channels, automations, marketing, audit-cleanup). Briefing is added in Phase 4.2.
- [ ] Confirm proxy allows `/api/cron/*` only when a valid secret is present (already enforced).
- [ ] Monitor logs and `/api/ai/diagnostics` for AI config health; investigate any safety warnings/errors.

## 6. Security & cleanup

- [ ] Remove stale environment variables from deployed environments (listed in `MANUAL_TODO.md` item 4). Do not delete them from `.env.example` history unnecessarily; they are unused by code.
- [ ] Ensure channel secrets remain in Supabase Vault (per-business) — never in env vars.
- [ ] Backups: Supabase provides automated backups on paid plans. Configure according to your retention requirements.

## 7. Go-live checklist

- [ ] Full build + tests green in production build.
- [ ] Health checks pass (`/api/health`).
- [ ] AI diagnostics show "Configuration looks safe" (or only acceptable warnings).
- [ ] Platform owner can access `/owner/*` and see metrics.
- [ ] Business signup/login works end-to-end.
- [ ] Channels configured per business (see `docs/CHANNEL_SETUP.md`).