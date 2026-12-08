# QOTAN — Progress Tracker

Autonomous execution log for `OPENCODE_MASTER_PLAN.md`.
Status legend: `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked (see BLOCKED.md).

Branch: `qotan-launch-prep`

---

## Baseline (Phase 0.3) — 2026-10-10

- `npm run typecheck` → **pass**
- `npm run lint` → **pass** (was 75 errors, 0 warnings before Phase 1.2)
- `npm test` → **1577 passed, 0 failed, 61 skipped** (140 files; 6 skipped files) — Phase 0 baseline restored
- `npm run build` → **pass**

---

## PHASE 0 — SAFETY SETUP

- [x] 0.1 Git setup: confirmed `.env*.local` ignored, hardened `.gitignore` to ignore `.env`, `.env.*` (except `.env.example`); created branch `qotan-launch-prep` from `master`; existing uncommitted work committed in logical commits. — 2026-10-10 · `acfe7c0`
- [x] 0.2 Created PROGRESS.md, DECISIONS.md, BLOCKED.md, MANUAL_TODO.md. — 2026-10-10 · `74cbdd0`
- [x] 0.3 Quality gate baseline recorded above. — 2026-10-10

## PHASE 1 — LAUNCH BLOCKERS

- [x] 1.1 Fix failing test `tests/integration/product-intelligence-route.test.ts`. Test was wrong (calendar-fragile fixed dates); code follows documented 90-day rule. Fixed test. — 2026-10-10 · `858fd8c`
- [x] 1.2 Fix 75 ESLint no-unused-vars errors (removed unused code; `_`-prefixed intentional params). Rule untouched. — 2026-10-10 · `cb67944`
- [x] 1.3 Cron: extracted shared `lib/cron/auth.ts` (+ edge-safe `lib/cron/secret.ts`); all four routes validate their own secret consistently; `proxy.ts` allowlists `/api/cron/*` only with a valid secret and fails closed; added `x-qotan-cron-secret` + `Authorization: Bearer` support; created `vercel.json` with schedules; added tests. — 2026-10-10 · `faccbe6`
- [x] 1.4 First platform-owner bootstrap: `lib/platform/bootstrap.ts` (testable core) + `scripts/bootstrap-platform-owner.ts` CLI (`npm run bootstrap:owner -- <email>`); idempotent, writes platform audit log; documented in MANUAL_TODO.md; 8 unit tests. — 2026-10-10 · `3062867`
- [x] 1.5 Security headers (CSP, HSTS, X-Frame-Options, Referrer-Policy, X-Content-Type-Options, Permissions-Policy) via `next.config.mjs` `headers()`, testable `buildSecurityHeaders()`; auto-derives Supabase origin; verified at runtime. — 2026-10-10 · `bc0018a`
- [x] 1.6 Whapi in channel labels/dropdowns: added `whapi` to `ChannelType` in `lib/types/database.ts`, to `channelTypeSchema` (create + inbox filter), and `CHANNEL_LABELS` in `components/integrations-panel.tsx` + `components/inbox-panel.tsx` (label "WhatsApp (Whapi)"). 3 unit tests. Noted remaining backend gaps (verify probe / webhook registration) in DECISIONS. — 2026-10-10 · `f7020b2`
- [x] 1.7 Consolidated owner suspend logic: single `toggleBusinessSuspension` in `lib/platform/businesses.ts` (status flip + platform audit, NotFound handled); the API route is the one code path and the detail page calls it via a client component (`components/owner/business-actions.tsx`) that surfaces errors, replacing the duplicated silent server action. 4 unit tests. — 2026-10-10 · `a9c8041`
- [x] 1.8 AI config safety validation + diagnostics surface: new `lib/ai/safety.ts` `validateAiConfig()` flags provider/key-slot mismatches (incl. the PHASE19 OpenRouter-key-in-OpenAI-slot failure), vendor-prefixed models against raw OpenAI, and timeouts over the 60s serverless ceiling; surfaced as a "Configuration safety" section in the AI diagnostics panel via `/api/ai/diagnostics`. 16 unit tests. Also fixed stale "default openai" docstrings in `lib/ai/config.ts` + `provider-factory.ts` (default is openrouter). — 2026-10-11 · `ab6669b`
- [x] 1.9 Clean `.env.example` (removed `NEXTAUTH_*`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `QOTAN_DEMO_BUSINESS_ID`, `PAYSTACK_SECRET_KEY`, `WHATSAPP_*`; documented all real vars incl. the four `CRON_*_SECRET`), package renamed `my-project` → `qotan` (package.json + lockfile), stale vars added to MANUAL_TODO.md as "remove from deployed env" (`PAYSTACK_SECRET_KEY` noted as returning in Phase 3). — 2026-10-11 · `66ed4e9`

## PHASE 2 — LAUNCH DOCS

- [x] 2.1 Rewrite README.md to match real current state (+ `docs/SUPABASE_SETUP.md` migration range + `docs/INDEX.md` date). — 2026-10-11 · `7f087b8`
- [x] 2.2 docs/LAUNCH_GUIDE.md written (ordered launch checklist: Supabase, migrations 001–023+, Vercel env, domain/SSL, cron, first owner, backups). — 2026-10-11 · `0b5ebed`
- [x] 2.3 docs/CHANNEL_SETUP.md written (WhatsApp Meta Cloud, Whapi, Telegram, ngrok, webhook paths, troubleshooting). — 2026-10-11 · `6291979`
- [x] 2.4 docs/ADMIN_GUIDE.md written (owner console pages, access/bootstrap, suspend behavior, audit). — 2026-10-11 · `7845c1a`

## PHASE 3 — MONEY

- [x] 3.1 In-chat payments (per-business Paystack in Vault + `create_payment_link` tool) — 2026-10-11 · `4888e46`
- [x] 3.2 Paystack webhook (signature, idempotency, verify, RPC mark paid) — 2026-10-11 · `2f787bf`
- [x] 3.3 Subscriptions (plans/subscriptions tables, plan gating, owner page, MRR) — 2026-10-11 · `26959e9`
- [x] 3.4 AI cost tracking (`ai_request_logs` + owner usage) — 2026-10-11 · `110714d`

## PHASE 4 — ONBOARDING, BRIEFING, OWNER-BY-CHAT

- [x] 4.1 Guided onboarding wizard — 2026-10-11 · `74175b1`
- [x] 4.2 Daily briefing + `/api/cron/briefing` — 2026-10-11 · `6aede42`
- [x] 4.3 Owner-by-chat command handler — 2026-10-11 · `296d122`

## PHASE 5 — TRUST AND CONTROL

- [x] 5.1 Per-business `ai_reply_mode` (auto/approval/off) — 2026-10-11 · `e56e7a3`
- [x] 5.2 Topic rules (always-handoff / never-discuss) — 2026-10-11 · `5d8a833`
- [ ] 5.3 Scope guard
- [ ] 5.4 "Why did it say that" reply provenance
- [ ] 5.5 Auto handover on low confidence / frustration

## PHASE 6 — OLLAMA & PROVIDER FLEXIBILITY

- [ ] 6.1 Ollama changes (base URL, key gate, provider, token param, timeouts, health)
- [ ] 6.2 AI_FALLBACK_PROVIDER
- [ ] 6.3 docs/OLLAMA.md

## PHASE 7 — LOCAL-MARKET INTELLIGENCE

- [ ] 7.1 Pidgin/local phrases + Naira shorthand
- [ ] 7.2 Voice notes behind VOICE_TRANSCRIPTION_ENABLED
- [ ] 7.3 Image acknowledgements
- [ ] 7.4 Embeddings behind EMBEDDINGS_ENABLED (or delete lib/semantic)

## PHASE 8 — FINAL REPORT

- [ ] 8.1 Final quality gate
- [ ] 8.2 FINAL_REPORT.md
- [ ] 8.3 Update PROGRESS.md and stop

---

## PHASE 9 — HARDENING

- [x] 9.1 RPC permissions: verify/fix migrations 024, 025, 026, 027, 029, 030 for EXECUTE grants — 2026-10-11 · `9355549`
- [x] 9.2 Owner-by-chat persistence: replace in-memory confirmation store with DB table — 2026-10-11 · `1b45653`
- [x] 9.3 Whapi completion: verification probe + webhook registration — 2026-10-11 · `ea7bafe`
- [x] 9.4 Cron: review vercel.json, add CRON_BRIEFING_SECRET to docs, hourly briefing with timezone — 2026-10-11 · `f58dd25`
- [x] 9.5 Briefing delivery: enqueue to owner's linked chat via outbound queue — 2026-10-11 · `8ed621a`
- [x] 9.6 Go-live checklist: compute 4 items from real data — 2026-10-11 · `5156a09`
- [x] 9.7 RPC audit and route security — Targeted source-level review and tracker reconciliation complete. Corrected 037/038 function grants, preserved authenticated member-checked RPCs, normalized webhook auth errors, restricted subscription checkout to business managers, and added regression coverage. On 2026-12-08, applied and verified a narrow production grant hotfix for the Vault reader/writer and `is_platform_member`; the production project still has no migration ledger, so future schema changes need baseline reconciliation. The current inventory finds 43 service-role route files; a handler-by-handler re-audit remains open. See MANUAL_TODO.md. — 2026-12-08
- [ ] 9.8 Platform billing: repaired server-only key configuration, NGN-to-kobo amount handling, pending checkout records, amount/currency verification, and both Paystack webhook signature formats. Automated tests pass. Still not ready for paid public use: Vercel test/live secrets and the end-to-end payment are unverified, one-period charges do not renew automatically, and customers lack a plan-management page.
- [x] 9.9 Conversational knowledge and entitlement hardening — business facts now use the most recent bounded conversation context to resolve clear references; incomplete products ask for a name/price; owner changes remain reviewable and require confirmation. Expired trials and paid periods no longer remain entitled by status alone. Automated coverage added for these paths.
- [ ] 9.10 Cost rates: extend MODEL_PRICING for .env.example models
- [x] 9.11 Refresh MANUAL_TODO.md, PROJECT_AUDIT.md, and launch readiness notes — 2026-12-08
- [x] 9.12 Final verification — typecheck, lint, production build, and full suite (**1,793 passed / 61 skipped**, 138 files passed / 6 skipped) — 2026-12-08. Runtime health did not complete a Supabase request from this environment, and a real AI response remains unverified.
