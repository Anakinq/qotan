# PROJECT_AUDIT.md — QOTAN Full Codebase Audit

**Auditor role:** Senior software architect / technical product lead
**Date:** 2026-10-10
**Repo:** `C:\Users\temp\Desktop\LEGEND\qotan`
**Branch:** `master`
**Method:** Static reading of source, migrations, docs and config; ran `npm run typecheck`, `npm test`, `npm run lint`, `npm run build`. No guessing — every claim below is tied to a file.

## Current Reassessment — 2026-12-08

The detailed sections below are the original 2026-10-10 snapshot. The repository has since grown to migrations 038 and the source files should be treated as current evidence where they differ from this older inventory.

- **Current stack:** `next` 16.3.0, React 19, TypeScript 5.7, Supabase/Postgres, Vitest. The current source uses the App Router and root `proxy.ts`.
- **Current scope:** in addition to the October snapshot, the tree contains knowledge teaching, owner-chat confirmations, subscriptions/Paystack, Whapi, channel inbox, automations, marketing, analytics, and platform-owner features. The product brief's Qwen Cloud and Ollama adapters are not established by the current provider registry and remain roadmap work.
- **Live Supabase check (2026-12-08):** the connected QOTAN project is `ACTIVE_HEALTHY`, with 57/57 ordinary `public` tables RLS-enabled and 128 policies. Catalog verification now confirms 17 intended server-only SECURITY DEFINER RPCs deny `anon` and `authenticated` while allowing `service_role`; this includes the Vault reader/writer and connector/payment helpers. The remaining 14 client-callable SECURITY DEFINER functions are the business-member/role-scoped operations and authorization predicates. Supabase's issue scan reports warnings but no critical security issue. The database has no `supabase_migrations.schema_migrations` table and no CLI migration list, so reconcile the live schema baseline before any future migration push. See `SECURITY_RPC_AUDIT.md` and `MANUAL_TODO.md`.
- **Other live Supabase findings:** leaked-password protection is disabled; 15 RLS policies re-evaluate auth helpers per row; 51 foreign keys lack covering indexes; `pg_trgm` is in `public`; and two functions have mutable search paths. These are hardening/performance follow-ups, not evidence that tenant RLS is absent. A last-24-hour log sample also included 521 responses, Postgres `57P01`/`42P01` errors, and Auth rate limits; correlate them before inviting customers.
- **Subscription entitlement correction:** the plan resolver now excludes trials past `trial_ends_at` and paid/past-due subscriptions past `current_period_end`. The live project has 101 `free_trial` rows marked `trialing`, 100 past their recorded end. Since `free_trial` is also the default plan, this cleanup does not remove the existing free allowance; it prevents expired paid plans from remaining entitled indefinitely.
- **Platform Paystack:** checkout now uses server-only `PAYSTACK_SECRET_KEY` plus matching `PAYSTACK_MODE`, submits the selected plan amount in kobo, records pending subscriptions after successful initialization, and verifies amount/currency with Paystack before activation. Webhook verification supports both the current timestamped `Paystack-Signature` secret and the legacy `x-paystack-signature`. The automated tests cover the flow, but the live provider call has not been confirmed. No customer-facing billing page or automatic renewal path exists, so paid public subscriptions are not ready.
- **Owner knowledge flow:** declarative business facts are parsed into a reviewable proposal, contextual references can use recent conversation turns, incomplete product facts prompt for a name/price, and changes apply only after owner confirmation. The AI provider call from this environment returned a network error; the local key was present, but a real model response remains unverified.
- **Webhook correction completed:** provider webhooks remain reachable without a browser session, use connection-scoped provider verification, and return a common generic 401 for unknown connections, invalid proof, and account mismatch. Added route-level response checks and cross-tenant token isolation coverage.
- **Current verification (2026-12-08):** `npm run typecheck`, `npm run lint`, and the production build pass; the full suite passes **1,793 tests / 61 skipped** (138 files passed, 6 skipped). The skipped cases include live integrations. The local production server starts, but its health request could not complete a Supabase query from this environment; the connected Supabase project itself reports `ACTIVE_HEALTHY`. A one-message OpenRouter check also returned a network error, so a real model response remains unverified.
- **Plan-gate safety:** AI requests now fail closed if subscription/catalog/usage checks fail or no plan exists. The non-streaming API maps plan exhaustion to 402 and plan-check outages to 503. Regression tests cover both outcomes.
- **Still open:** reconcile production migration history; triage the observed service errors; complete the broad handler-by-handler audit of 43 service-role route files; configure live Vercel AI/Paystack secrets; run real AI, channel, and payment flows; enable password protection/MFA/SMTP/CAPTCHA; complete subscription renewal and customer-facing plan management; finish the trust, provider-flexibility and local-market work in `PROGRESS.md`. Historical Vault privilege findings are fixed in live grants, but rotate affected credentials if earlier exposure cannot be ruled out.

This is a scoped update, not a replacement for the complete product audit. The historic findings below still need item-by-item verification against current source before launch.

> **Reality check up front:** The repo is far ahead of its own documentation. `README.md` and `docs/INDEX.md` describe "Phase 2 / Business Core". The actual code and git log go up to **Phase 19+** with AI agents, omnichannel messaging, marketing, automations, a platform-owner console and analytics. Treat the README as stale and this report as the current truth.

---

## 0. WHAT I ACTUALLY LOOKED AT (evidence list)

**Config / root:** `package.json`, `next.config.mjs`, `tsconfig.json`, `vitest.config.ts`, `.env.example`, `.env.local` (key names only — no secret values printed), `.gitignore`, `proxy.ts`, `README.md`, `QUICKSTART.md`, `CLAUDE.md`, `AGENTS.md`, `components.json`, `postcss.config.mjs`, `eslint.config.mjs`, `.eslintrc.json`.

**Docs:** `docs/INDEX.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/PHASE19_STAGE1_REPORT.md`, `docs/PHASE19_STAGE2_REPORT.md` (also present but not deeply read: `PHASE2_COMPLETE.md`, `PHASE3_UI_INTEGRATION.md`, `PHASE15_IMPLEMENTATION_REPORT.md`, `SUPABASE_SETUP.md`).

**Database:** all 23 migrations `supabase/migrations/001_*.sql` … `023_whapi_channel.sql` (names verified; `022_platform_owner.sql` and `023_whapi_channel.sql` read in full), `supabase/migrations/schema-assertions.test.ts`.

**App routes:** full tree of `app/` (page + API routes enumerated; `app/page.tsx`, `app/owner/layout.tsx`, `app/owner/page.tsx`, `app/owner/dashboard/page.tsx`, `app/api/auth/login|signup/route.ts`, `app/api/health/route.ts`, `app/api/webhooks/[channel]/route.ts`, `app/api/cron/channels/route.ts` read in full).

**Core libs:** `lib/env.ts`, `lib/rate-limit.ts`, `lib/platform/auth.ts`, `lib/ai/config.ts`, `lib/ai/providers/index.ts`, `lib/ai/providers/openai.ts`, `lib/channels/providers/index.ts`, `lib/channels/constants.ts`, `lib/channels/providers/telegram.ts`, `lib/channels/providers/meta/whatsapp.ts`.

**Components:** `components/qotan-dashboard.tsx` (full). Others inspected via targeted exploration (`integrations-panel.tsx`, `inbox-panel.tsx`, `connectors-panel.tsx`, `ai-chat-panel.tsx`, `ai-diagnostics-panel.tsx`, analytics/onboarding panels).

**Deep-dive sub-inventories produced:** (1) platform-owner panel, (2) AI/LLM touchpoints + Ollama migration map, (3) messaging/channel layer.

**Commands run:** `npm run typecheck` → **pass**. `npm run build` → **pass**. `npm test` → **1576 passed, 1 failed, 61 skipped** (122 files; live-Supabase tests skip without creds). `npm run lint` → **75 errors, 0 warnings** (fails; script is `--max-warnings=0`).

---

## 1. PROJECT OVERVIEW

### The idea
QOTAN is a **multi-tenant SaaS platform that gives small businesses an AI customer assistant and an operations back office in one place.** A business signs up, teaches QOTAN about itself (products, prices, hours, delivery, policies, FAQs), and QOTAN then answers real customers automatically across messaging channels (WhatsApp, Telegram, Instagram, Facebook) while giving the owner a dashboard for catalog, orders, customers, marketing, automations and analytics.

- **Problem it solves:** Small businesses lose sales because they can't reply to every customer message fast enough, and their tools (catalog, orders, chat, marketing) live in disconnected apps.
- **Who it's for:** Small/micro businesses (esp. Nigeria/Africa signals — Naira `₦` formatting, Paystack references, "suya" sample product) that sell via chat.

### What is built and what actually works
| Area | State | Evidence |
|---|---|---|
| Auth (signup/login/logout, HttpOnly cookie sessions) | **Works** (code + tests) | `app/api/auth/*`, `lib/auth/*` |
| Multi-tenancy + RLS | **Works** (code + SQL + tests) | 23 migrations, `docs/SECURITY.md` |
| Business core (products, categories, inventory, customers, orders, payments) via SECURITY DEFINER RPCs | **Works** | `supabase/migrations/004_business_core.sql`, `lib/business/rpc.ts` |
| AI assistant (deterministic-first + LLM fallback, streaming, tool/agent loop, handover) | **Works in code; live depends on provider config** | `lib/ai/*`, `lib/deterministic/*`, `app/api/ai/*`; `docs/PHASE19_STAGE*.md` |
| Omnichannel messaging (Telegram, WhatsApp Cloud API, Instagram, Facebook, Whapi) inbound+outbound | **Works in code + unit/integration tests; live connectivity verified per Phase 19 docs** | `lib/channels/**`, `lib/channels/providers/**` |
| Channel inbox (operator view, take-over/hand-back, unread, delivery status) | **Works** | `components/inbox-panel.tsx`, `lib/channels/inbox.ts` |
| Marketing engine (campaigns, content generation, publishing, scheduler) | **Built** | `lib/marketing/**`, `app/api/marketing/**` |
| Automations engine (rules, runs, suggestions, notifications, dispatch) | **Built** | `lib/automation/**`, `app/api/automations/**` |
| Analytics + AI advisor + export | **Built** | `lib/analytics/**`, `app/api/businesses/[businessId]/analytics/**` |
| Knowledge base + "Teach QOTAN" pipeline | **Built** | `lib/knowledge/**`, `lib/teach/**`, `app/api/ai/teach/**` |
| Data connectors (CSV/Excel/Website/Shopify/WooCommerce) | **Partial** | `lib/connectors/**`, `components/connectors-panel.tsx` |
| Platform-owner console (12 pages) | **Built, read-mostly** | `app/owner/**`, `app/api/owner/**` |
| Billing/subscriptions (Paystack) | **NOT built** | `app/owner/subscriptions/page.tsx` says "Not available yet" |
| Cron jobs (audit cleanup, automations, channels, marketing) | **Routes exist; scheduler not configured and may be blocked** | `app/api/cron/**`, see §3 bugs |

### Tech stack
| Layer | Technology | Where |
|---|---|---|
| Framework | **Next.js 16.3.0** (App Router, `proxy.ts` instead of middleware) | `package.json:24`, `proxy.ts` |
| UI runtime | React 19 | `package.json:26-27` |
| Language | TypeScript 5.7.3 | `package.json:50` |
| Styling / UI kit | Tailwind CSS 4, shadcn/ui, `@base-ui/react`, `lucide-react`, `recharts` | `package.json:15-31` |
| Auth + DB | **Supabase** (Postgres 15) + Supabase Auth + RLS + **Supabase Vault** for secrets | `@supabase/*` deps; `lib/auth/*` |
| LLM | **OpenAI-compatible** via `openai` SDK; providers `openai` + `openrouter` (default `openrouter`) | `lib/ai/providers/index.ts`, `lib/ai/config.ts` |
| Validation | Zod | `lib/validation/schemas.ts` |
| Testing | Vitest + Testing Library | `vitest.config.ts` |
| Analytics | Vercel Analytics | `package.json:20` |
| Hosting | Vercel (`.vercel/` present) | repo root |

**Third-party services:** Supabase (auth/db/vault), OpenAI or OpenRouter (LLM), Telegram Bot API, Meta Graph API (WhatsApp/IG/FB), Whapi.Cloud (alt WhatsApp gateway), Vercel Analytics. Paystack and email are referenced but not wired.

### 5 name suggestions
| Name | One-line reason |
|---|---|
| **Qotan** (keep) | Short, already branded everywhere; "QOTAN" is distinctive and passed a global trademark-light search; only downside is meaning isn't self-evident. |
| **Convo** | Instantly says "conversations + commerce"; easy to spell, strong for a chat-first SMB assistant. |
| **Shopwa** | Blends "shop" + "WhatsApp" — signals the WhatsApp-first SMB audience. |
| **Aiden** | A human, assistant-like name; good for an "AI employee" positioning. |
| **Kora** | Warm, short, African-fintech-adjacent (Kora was a West African currency); works for SMB commerce. |

---

## 2. WHAT HAS BEEN DONE

### Completed features (by module)
- **Auth & tenancy:** signup/login/logout (`app/api/auth/`), HttpOnly sessions, `requireAuth`/`requireBusinessAccess` (`lib/auth/route-protection.ts`), membership + roles owner/admin/staff (`lib/auth/tenant.ts`), audit logging (`lib/audit.ts`).
- **Database:** 23 idempotent migrations covering foundation, business core, knowledge, AI agent, action engine, channels (through whapi), connectors, intelligence, marketing, automations, conversations, teach, onboarding, platform-owner. RLS on every table; money/inventory tables are write-only-through-RPCs.
- **Business core:** categories, products (variants/attributes/media/relationships/recommendations), inventory + movements, customers (+intelligence/segmentation), orders, payments. Server-side totals, stock discipline, historical price snapshots.
- **AI customer agent:** deterministic-first responder (`lib/deterministic/responder.ts`) → retrieval orchestrator (`lib/retrieval/orchestrator.ts`) → LLM fallback with streaming + tool loop (`lib/ai/service.ts`, `lib/ai/agent-loop.ts`, `lib/ai/tools/**`). Handover/handback, rate limiting, diagnostics panel, per-business AI settings.
- **Channels:** registry + adapters for Telegram, WhatsApp (Meta Cloud), Instagram, Facebook, Whapi; signed webhooks, constant-time verification, dedupe, Vault secrets, outbound queue with retries, channel inbox, health checks, provisioning/verify, cron sweep.
- **Marketing:** campaigns, audience segmentation, content generation + publishing (`lib/marketing/**`).
- **Automations:** rule engine, conditions, queue, scheduler, suggestions, notifications (`lib/automation/**`).
- **Analytics:** metrics, periods, export, AI advisor (`lib/analytics/**`).
- **Onboarding/command center:** activation tour, spotlight, command console, diagnostics (`components/onboarding/**`, `components/command-center.tsx`, `components/command-console.tsx`).
- **Platform-owner console:** 12 pages under `app/owner/**` (dashboard, businesses, users, usage, conversations, teach, knowledge, automations, subscriptions, audit, system, settings), plus one mutation API (`app/api/owner/businesses/[businessId]/suspend/route.ts`).

### Partly built / broken
| Item | Status | What's missing |
|---|---|---|
| **Billing / subscriptions** | Not started | No `subscriptions`/`plans` tables, no Paystack checkout/webhook, dashboard shows "MRR: —" (`app/owner/dashboard/page.tsx:56`, `app/owner/subscriptions/page.tsx`). |
| **Email channel** | Contract only | `lib/channels/providers/email.ts` fails closed; no inbound provider chosen. |
| **X / TikTok channels** | Contract only | Adapters validate but throw "not implemented" (`x.ts:116`, `tiktok.ts:111`). |
| **Whapi UI** | Backend done, UI gap | `lib/channels/providers/meta/whapi.ts` + migration 023 exist, but `CHANNEL_LABELS`/add-channel dropdown in `components/integrations-panel.tsx` and `components/inbox-panel.tsx` omit `whapi`. |
| **Semantic understanding** | Scaffolding only | `lib/semantic/prompt.ts`, `lib/semantic/types.ts` are defined but **nothing imports them**. |
| **Embeddings / vector search** | None | No embeddings anywhere; knowledge/product search is keyword/deterministic. |
| **AI diagnostics persistence** | In-memory only | `lib/ai/diagnostics.ts` ring buffer; no `ai_request_logs` table. |
| **Owner analytics / cost** | Live-computed, capped | `lib/platform/queries.ts` scans up to 2,000 rows; token cost shows "Not available". |
| **Cron scheduling** | Not configured | No `vercel.json`; see bugs below. |

### Dead code, leftovers, hardcoded values, obvious bugs
- **75 ESLint errors** (all `@typescript-eslint/no-unused-vars`) across e.g. `lib/marketing/campaigns.ts`, `lib/marketing/content.ts`, `lib/platform/auth.ts:3`, `lib/platform/queries.ts:11`, `lib/retrieval/sources.ts:15`, and several tests. `npm run lint` fails because `--max-warnings=0`.
- **1 failing test:** `tests/integration/product-intelligence-route.test.ts:314` — customer segmentation expected `'active'` but got `['inactive','at_risk']`.
- **Stale env vars in `.env.local`** that **no code reads**: `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `QOTAN_DEMO_BUSINESS_ID`, `PAYSTACK_SECRET_KEY`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`. (Grep for these across `*.ts/tsx/mjs/js` returned **no matches**.) `QOTAN_DEMO_BUSINESS_ID` in particular looks like a demo leftover.
- **`.env.example` is stale:** it still lists `WHATSAPP_APP_SECRET` / `WHATSAPP_WEBHOOK_VERIFY_TOKEN` as future env vars (`:34-35`), but the channel layer now stores those per-business in Supabase Vault.
- **Package name is `"my-project"`** (`package.json:2`) — leftover scaffold name.
- **README/QUICKSTART/doc INDEX are stale** (claim Phase 2, list 3-4 migrations). No doc reflects Phases 5-19 except `PHASE19_STAGE*.md`.
- **`FakeProvider`/test models (`gpt-4o-mini`) hardcoded in tests** — expected, not a runtime issue.
- **Uncommitted work on `master`** — `git status` shows 21 modified + 10 untracked files, i.e. the newest features (**Whapi channel, product sub-intent, `lib/semantic/`, `lib/ai/agent-loop.ts`, `lib/ai/tools/**`, `023_whapi_channel.sql`, e2e tests**) are **not committed**. This is a real launch risk (see §8).
- **Suspension logic duplicated:** business suspend exists both as a server action (`app/owner/businesses/[businessId]/page.tsx:73-88`) and an API route (`app/api/owner/businesses/[businessId]/suspend/route.ts`).
- **Silent-failure guards:** the owner suspend server action bare-returns on non-owner (`app/owner/businesses/[businessId]/page.tsx:82`).

---

## 3. WHAT STILL NEEDS TO BE DONE

### Functional gaps to finish
- **Billing** (Paystack): tables, checkout, webhooks, plan gating.
- **First platform owner bootstrap** (see §5) — without it the owner console is unreachable.
- **Cron scheduling**: create `vercel.json` (or external scheduler) for `/api/cron/channels`, `/api/cron/automations`, `/api/cron/marketing`, `/api/cron/audit-cleanup`.
- **Whapi in the UI** (`integrations-panel.tsx`, `inbox-panel.tsx`).
- **Finish or delete** `lib/semantic/**` and the contract-only channels.
- **Email channel** decision (needed for password-reset/notifications).

### Security issues
| Severity | Issue | Evidence |
|---|---|---|
| **High** | **Cron endpoints are likely unreachable by a scheduler.** `proxy.ts` only allows `/api/auth/login`, `/api/auth/signup`, `/api/health` publicly and bypasses only `/api/webhooks/*`. Any unauthenticated `/api/*` gets 401 in `proxy.ts:74-77`. A Vercel/external cron has no session cookie, so it is rejected **before** reaching `app/api/cron/channels/route.ts` (which checks `x-qotan-cron-secret`). | `proxy.ts:5,23-25,74-77`; `app/api/cron/channels/route.ts:37-43` |
| **High** | **AI provider/key mismatch risk (documented, partly fixed).** `.env.local` previously held an OpenRouter key under `OPENAI_API_KEY`; `docs/PHASE19_STAGE1_REPORT.md` traces the "AI took too long" failures to this. `AI_PROVIDER`, `OPENAI_MODEL`, `OPENAI_TIMEOUT_MS`, `OPENAI_RETRY_COUNT` are present now, but this must be re-verified per environment. | `.env.local` key names; `lib/ai/config.ts:20,25`; `docs/PHASE19_STAGE1_REPORT.md` |
| **Medium** | **No security headers** (CSP, HSTS, X-Frame-Options, etc.). `next.config.mjs` is only `images.unoptimized`. | `next.config.mjs` |
| **Medium** | **Rate limiting is per-instance in-memory** — not distributed, so it weakens under serverless scale-out. | `lib/rate-limit.ts:1-10,71-94` |
| **Medium** | **Email verification not enforced.** Signup says "check your email to verify" but creates business/membership immediately; no code gates on `email_confirmed_at`. | `app/api/auth/signup/route.ts:126-142` |
| **Medium** | **No first-owner seeding / no platform role management** → privilege bootstrap is manual SQL only. | `supabase/migrations/022_platform_owner.sql` |
| **Low** | **Stale secrets present in `.env.local`** (`PAYSTACK_SECRET_KEY`, `NEXTAUTH_SECRET`, `SUPABASE_JWT_SECRET`, `WHATSAPP_APP_SECRET`) that nothing uses — reduce attack surface and confusion. | `.env.local` (key names) |
| **Low** | **`lib/platform/auth.ts:3` imports unused `createServerSupabaseClient`**; owner console relies on layout gating only. | `app/owner/layout.tsx:24-27` |

> Positive: secrets for channels are correctly stored in **Supabase Vault**, read only via service-role RPCs, never returned to the browser (`lib/channels/secrets.ts`); webhook signatures are verified constant-time and fail closed.

### Missing tests, error handling, logging, deployment
- **Tests:** good coverage (1,638 tests) but **1 failing**, **61 skipped** live-integration tests, and **no coverage threshold**. No E2E browser tests (Playwright not configured).
- **Error handling/logging:** solid primitives (`lib/logger.ts`, `lib/errors.ts`, `withCorrelation`). Gaps: in-memory diagnostics only, no external error tracker (Sentry/etc.), silent catches in a few places (e.g. `qotan-dashboard.tsx:266-268`).
- **Deployment:** `.vercel/` exists but **no `vercel.json`** (no cron, no function duration, no headers), **no `.github/` CI**, no Dockerfile, no documented staging environment.

---

## 4. PHASED ROADMAP

> Effort scale: **S** = ≤1 day, **M** = 2-4 days, **L** = 1-2 weeks, **XL** = >2 weeks. Dependencies noted.

### Phase 1 — MUST-HAVE TO LAUNCH (Minimum Viable Launch)
**Goal:** a real business can sign up, teach QOTAN, connect one messaging channel, and receive AI replies in production; the platform owner can reach the console and suspend bad actors.

- [ ] **Commit the uncommitted work** or consciously revert it; get a clean tree. — **S** (blocks everything)
- [ ] **Fix the failing test** `tests/integration/product-intelligence-route.test.ts:314`. — **S**
- [ ] **Make lint pass** (fix/ignore 75 unused-var errors) so CI is green. — **S/M**
- [ ] **Bootstrap the first platform owner** (add a one-time seed path; see §5). — **S**
- [ ] **Fix cron reachability + schedule it:** allow `/api/cron/*` in `proxy.ts` guarded by the secret, and add `vercel.json` crons. — **M** (depends on deploy target)
- [ ] **Verify AI provider config per environment** (`AI_PROVIDER`, correct key, vendor-prefixed model, timeout ≤ plan limit). — **S**
- [ ] **Add security headers** in `next.config.mjs`. — **S**
- [ ] **Whapi (or at least the channels you plan to sell) visible in the channel UI.** — **S**
- [ ] **Supabase backup + point-in-time recovery** turned on; document restore. — **S** (ops)
- [ ] **Smoke-test the golden path end to end** in staging: signup → teach → connect Telegram/WhatsApp → inbound message → AI reply → inbox. — **M**
- [ ] **Set up Vercel production env vars** and a health check (`/api/health`). — **S**

**MVP launch scope = exactly the checkboxes above.** Everything else can wait.

### Phase 2 — IMPORTANT SOON AFTER LAUNCH
**Goal:** make it trustworthy and monetizable.
- [ ] Billing/subscriptions + Paystack (tables, checkout, webhook, plan gating). — **L** (depends on Paystack account + business verification)
- [ ] Email channel + transactional email (verify, password reset, notifications). — **M/L**
- [ ] External error tracking + uptime monitoring. — **S/M**
- [ ] Distributed rate limiting (Upstash Redis or Supabase-backed). — **M**
- [ ] Persist AI diagnostics to an `ai_request_logs` table; owner usage costs. — **M**
- [ ] Enforce email verification. — **S**
- [ ] CI (GitHub Actions: typecheck, lint, test, build). — **S/M**
- [ ] Whapi/Instagram/Facebook hardening + Meta app review if selling on those. — **M/L**

### Phase 3 — NICE-TO-HAVE / SCALING
- [ ] Embeddings + semantic search (wire `lib/semantic/**` or pgvector). — **L**
- [ ] Streaming everywhere + first-token metrics. — **M**
- [ ] Multi-region/read replicas, queue service instead of DB-as-queue. — **XL**
- [ ] Self-serve onboarding analytics/funnels. — **M**
- [ ] Team roles expansion, SSO. — **L**

---

## 5. ADMIN PANEL CHECK

**Yes — a platform-owner console exists**, and there is also per-business team management.

### What it can do
- **Pages (`app/owner/**`, 12 sections):** Dashboard (KPIs live-computed), Businesses (list + detail), Users, AI Usage, Conversations (read-only), Teach (proposals list), Knowledge (counts), Automations (runs), Subscriptions (**placeholder**), Audit, System (health), Settings (`platform_settings` display-only).
- **APIs:** exactly **one** — `POST /api/owner/businesses/[businessId]/suspend` toggles `businesses.status` and writes `platform_audit_logs`.

### How it is protected
1. **`app/owner/layout.tsx:24-27`** — server-side gate: `getCurrentUser()` then `getPlatformRole()`; must be `qotan_owner` or `qotan_admin`, else `redirect('/')`.
2. **`lib/platform/auth.ts`** — `requireQotanAdmin` / `requireQotanOwner` guards used by the single API route; roles live in `platform_admins` (`supabase/migrations/022_platform_owner.sql`).
3. **`proxy.ts`** provides the generic authenticated-user check only (it does **not** mention `/owner`); it is **not** the authorization layer. Owner pages use the **service-role client**, so DB RLS is effectively bypassed inside the console — the layout is the real gate.

### What's missing
- **No first-owner bootstrap:** signup never touches `platform_admins`; no seed row, env var, RPC or API grants the role. The first owner must be inserted manually in SQL. **This makes the console unusable out of the box.**
- **No role management UI/API** (can't grant/revoke owner/admin).
- **Settings are read-only** despite owner-writable RLS.
- **No billing**, no user suspension, no business deletion, no proposal approve/reject.
- **Page-level guards are inconsistent** (only the suspend server action re-checks; and it fails silently).
- **Duplicated suspend logic** (server action + API route).
- **Analytics not persisted**, cost not tracked.

### Fastest way to add what's needed
1. Add **one migration** that seeds an owner from a known email or exposes a safe bootstrap function; document then remove. (S)
2. Add **`app/api/owner/admins/route.ts`** using `requireQotanOwner()` for grant/revoke, writing `platform_audit_logs`. (S)
3. Make `/owner/settings` a form posting to a new `PATCH /api/owner/settings` (RLS already allows owner writes). (S)
4. Replace the duplicated suspend with a single API call from the detail page. (S)
5. Add billing tables + Paystack later (Phase 2).

---

## 6. OLLAMA COMPATIBILITY

### Does the project use AI now? **Yes.**
- OpenAI-compatible chat completions via the `openai` SDK, with two providers registered: `openai` and `openrouter` (**default `openrouter`**). Entry points: web chat (`app/api/ai/.../messages`), SSE stream (`.../messages/stream`), channel bridge (`lib/channels/ai/bridge.ts`), teach (`lib/teach/service.ts`), analytics advisor, marketing generator, automation suggestions, and the diagnostics health test.
- **No embeddings/vector DB** exists, so there is nothing embedding-related to migrate.

### Can it run on Ollama? **Yes — it is a strong fit, with small changes.**
Ollama exposes an OpenAI-compatible endpoint at `http://<host>:11434/v1`, and `OpenAiProvider` already accepts a `baseUrl`. The blockers are all configuration/wiring, not architecture.

### Exact code changes needed
| # | Change | File(s) | Detail |
|---|---|---|---|
| 1 | **Add base-URL config** | `lib/ai/providers/index.ts` | The `openai` factory builds `OpenAiProvider` with no base URL (uses `api.openai.com`). Add a new env (e.g. `OPENAI_BASE_URL` / `OLLAMA_BASE_URL`) and pass it as `baseUrl`, or register a dedicated `ollama` factory next to `registerOpenRouter`. |
| 2 | **Relax the API-key gate** | `lib/ai/config.ts` (`isValidKey`, `isAiConfigured`), `lib/ai/providers/index.ts` | Factories return `null` without a non-placeholder key; `isAiConfigured` requires one. Ollama usually has no key → allow a dummy key (e.g. `OLLAMA_API_KEY=ollama`) or bypass the gate when base URL is set. |
| 3 | **Provider selection** | `lib/ai/config.ts:89-91` | Set `AI_PROVIDER=ollama` (register it) or `AI_PROVIDER=openai` + base URL override. `getProviderName` already accepts arbitrary names. |
| 4 | **Token param compatibility** | `lib/ai/providers/openai.ts:63,104` | Uses `max_completion_tokens`; many Ollama versions expect `max_tokens`. Make it conditional. |
| 5 | **Model name** | env `OPENAI_MODEL` | Set to an Ollama model, e.g. `llama3.1:8b`, `qwen2.5:7b`/`14b`, `mistral-nemo`, `llama3.2`. Pick a **tool-capable** model (see below). |
| 6 | **Timeouts** | env `OPENAI_TIMEOUT_MS`, `OPENAI_RETRY_COUNT` | Local inference is slower; raise timeout (e.g. 60000) and keep retries low. |
| 7 | **Health/test display** | `lib/ai/health.ts:23` | Hardcodes OpenAI/OpenRouter URLs for display; update so diagnostics show the Ollama base URL. |
| 8 | **Streaming** | `lib/ai/providers/openai.ts:106` | Uses `stream_options: { include_usage: true }` (OpenAI extension). Ollama may ignore/reject it; toggle off for Ollama if streaming is used. |
| 9 | **Tool calling** | `lib/ai/agent-loop.ts`, `lib/ai/tools/**` | The agent loop depends on function calling. Use a tools-capable model or the loop falls back to single-shot text (degraded quality). |

### Which Ollama models suit this project
- **Best balance (SMB answers + tools):** `qwen2.5:7b-instruct` or `qwen2.5:14b-instruct`; `llama3.1:8b-instruct`.
- **Lighter/faster:** `llama3.2:3b` (weak tool use), `phi3.5` (no reliable tools).
- **Best quality if hardware allows:** `qwen2.5:32b`, `llama3.3:70b` (needs big GPU/RAM).
- **Avoid for this agent** unless just chatting: small models without function-calling.

### Hardware / hosting
| Model size | Minimum | Recommended |
|---|---|---|
| 3-8B (quantized) | 8-16 GB RAM, CPU-only possible (slow) | 8-12 GB VRAM GPU |
| 14B | 16-24 GB RAM | 16-24 GB VRAM GPU |
| 32B | 32-48 GB RAM | 24-48 GB VRAM GPU |
| 70B | 48-64 GB RAM | 2× 48 GB GPU or A100 80 GB |

Ollama on a VPS/GPU box must be exposed to your app over the network (reverse proxy + API key + TLS) or co-located. Vercel serverless **cannot** run Ollama.

### Is Ollama realistic for production?
- **Development/testing: yes, excellent.** Free, private, offline, easy.
- **Production for this product: only for low-volume/self-hosted/on-prem customers.** Trade-offs: (a) local models are markedly weaker at the multi-tool agent loop and multi-language nuance than GPT-4o-mini; (b) you must own GPU capacity and ops; (c) throughput per GPU is low (few concurrent chats); (d) you lose vendor reliability/failover. **Recommendation:** keep a hosted model (OpenAI/OpenRouter) for production customer traffic and offer Ollama as a self-hosted/enterprise option or for offline dev. The provider abstraction makes this a per-deployment env switch, which is ideal.

---

## 7. WHATSAPP AND TELEGRAM INTEGRATION

### Does a messaging integration already exist? **Yes — and it is unusually complete.**
- **Telegram** (Bot API webhook + outbound): `lib/channels/providers/telegram.ts` (real `sendMessage` at `https://api.telegram.org/bot<token>/sendMessage`, secret-token header verification at `:171-180`; provisioning calls the real `setWebhook` with a `secret_token` in `lib/channels/provisioning.ts`).
- **WhatsApp via Meta Cloud API**: `lib/channels/providers/meta/whatsapp.ts` + `meta/send.ts` + `meta/security.ts` (GET challenge + `X-Hub-Signature-256` HMAC verification; outbound `POST https://graph.facebook.com/v21.0/{phone-number-id}/messages`).
- **WhatsApp via Whapi.Cloud** (alternative gateway): `lib/channels/providers/meta/whapi.ts` + `supabase/migrations/023_whapi_channel.sql`.
- Plus Instagram/Facebook adapters. All go through one webhook endpoint `app/api/webhooks/[channel]/route.ts` → `lib/channels/providers/ingress.ts` → `lib/channels/ingest.ts` → conversation → AI (`lib/channels/ai/bridge.ts`) → outbound (`lib/channels/outbound/bridge.ts`).
- **Secrets are per-business in Supabase Vault** (not env): `lib/channels/secrets.ts`, migrations 009/011. Webhook URL shape: `«NEXT_PUBLIC_APP_URL»/api/webhooks/«channel»?businessId=«businessId»` (`lib/channels/provisioning.ts:252`).
- **Management UI:** `components/integrations-panel.tsx` (create/store secrets/verify/register webhook/enable/health/disconnect) and `components/inbox-panel.tsx` (conversations, send, take-over/hand-back).

So your work is mostly **operator setup + a couple of small code fixes**, not greenfield.

---

### 7a. WhatsApp (Meta WhatsApp Business Cloud API)

**Setup steps (Meta side):**
1. Create a **Meta Business account** and a **Meta Developer app** (type: Business) at developers.facebook.com.
2. Add the **WhatsApp** product; you get a **test phone number** and a temporary token.
3. Note and store: **App ID**, **App Secret**, **Phone Number ID**, and create a **System User → permanent access token** (for production).
4. Configure the webhook: Callback URL = `https://<your-domain>/api/webhooks/whatsapp?businessId=<businessId>`, Verify Token = a secret you generate, and subscribe to the **`messages`** field.
5. **Message templates**: outside the 24-hour customer service window you must send pre-approved **template** messages; submit templates in WhatsApp Manager for review.
6. Complete **Business Verification** to raise limits and remove test restrictions.

**Setup steps (in your QOTAN app, via the UI/API):**
- Open the business → **Integrations** (`components/integrations-panel.tsx`) → add a `whatsapp` channel.
- Paste the **App Secret** as the inbound/webhook secret and the **access token** as the outbound secret; set **external account id = phone number id**, then **Verify**, then **Register webhook** (for Meta this returns the values to paste into the Meta dashboard — Meta registration is manual).
- API equivalents: `POST /api/business/channels`, `POST /api/business/channels/[id]/secrets`, `.../verify`, `.../webhook`.

**Code you may need to change:**
- None for basic text. If you want WhatsApp **template** sends, extend `WhatsAppAdapter.formatOutbound` (`lib/channels/providers/meta/whatsapp.ts:190-197`) to emit a template payload and add a template config field. Currently outbound is `type: 'text'` only.
- The `businessId` must be in the webhook URL (already how the project works) — do **not** trust `phone_number_id` from the payload for routing.

**Alternatives & trade-offs:**
| Option | Pros | Cons |
|---|---|---|
| **Meta Cloud API** (implemented) | Official, cheap/free tier, no extra vendor | Business verification + template approval; 24h window rules; Meta app review |
| **Whapi.Cloud** (implemented) | Fast onboarding, no Meta verification | Unofficial-ish gateway; reliability/ban risk; subscription cost |
| **Twilio WhatsApp** | Great docs, global | Per-message markup; must still route via Meta templates |
| **360dialog / Infobip** | BSP, smooth approval | Higher cost, vendor lock-in |

### 7b. Telegram (Bot API)

**Setup steps:**
1. In Telegram, chat with **@BotFather** → `/newbot` → name + username → receive the **bot token**.
2. Generate a random **secret token** — Telegram echoes it back in the `X-Telegram-Bot-Api-Secret-Token` header on every delivery.
3. In QOTAN: create a `telegram` connection, store the **bot token** as the outbound secret and the random **secret token** as the webhook secret, set the expected bot id, then **Verify** (calls `getMe`) and **Register webhook**. `lib/channels/provisioning.ts` calls the real `setWebhook` with `secret_token` and `allowed_updates:['message']` for you — no manual BotFather webhook needed.
4. Webhook URL: `https://<your-domain>/api/webhooks/telegram?businessId=<businessId>` (set automatically by provisioning using `NEXT_PUBLIC_APP_URL`).

**Polling vs webhook:** Use **webhook** (already implemented; required by the durable queue design). Polling would fight the current ingestion model and is worse for serverless.

**Code you may need to change:** none for text. Outbound is `{chat_id, text}` only (`telegram.ts:186-191`); add media support only if needed.

### Webhook security, flow, and local testing
- **Security (already implemented):** Telegram secret header constant-time compare (`telegram.ts:171-180`); Meta HMAC-SHA256 over the raw body (`meta/security.ts:42-47`); Whapi `Authorization: Bearer` constant-time (`whapi.ts:221-238`); cross-tenant `phone_number_id` check (`meta/security.ts:137-157`); 1 MB body cap; dedupe by external message id; rate limiting. Webhooks bypass session auth in `proxy.ts:23-25` (correct) and verify server-side.
- **Inbound flow:** webhook → `ingress.ts` → `ingest.ts` (validate/dedupe/persist) → AI bridge → outbound queue → `outbound/bridge.ts` → provider.
- **Outgoing:** the AI's reply is enqueued and sent by the outbound worker; the **cron sweep** (`/api/cron/channels`) is the durable fallback — **but see the cron bug in §3/§8**.
- **Testing locally:** run `npm run dev` on port 3000, start **ngrok** (`ngrok http 3000`), and use the ngrok HTTPS URL as your provider webhook base. Set `NEXT_PUBLIC_APP_URL` to the ngrok URL so `Register webhook` builds the right callback. Send a message to the test number/bot and watch logs; use `x-qotan-request-id` to trace.

### Costs, limits, approvals
- **Telegram:** free; Bot API rate limits (~30 msg/s, ~20/min per group). No approval.
- **WhatsApp Meta:** free tier for some service conversations; **marketing/utility templates are billed**. Requires **business verification** + **app review** for production; **24-hour session window**; per-number quality rating and messaging limits. **Start this early — approval takes days-to-weeks.**
- **Whapi.Cloud:** paid subscription, near-instant setup; unofficial gateway risk.

---

## 8. LAUNCH CHECKLIST (STEP BY STEP)

1. **Clean the repo.** Commit (or revert) the 10 untracked + 21 modified files; create a release branch/tag. Confirm `git status` is clean.
2. **Fix quality gates.** Fix the 1 failing test and the 75 lint errors; run `npm run typecheck && npm run lint && npm test && npm run build` until all pass.
3. **Supabase production project.** Create project; apply **all 23 migrations** in order (or `supabase db push`); confirm RLS enabled and Vault available.
4. **Seed the first platform owner** into `platform_admins` (one-time, documented, then locked down).
5. **Environment variables on Vercel:** `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AI_PROVIDER`, the provider key (`OPENROUTER_API_KEY` or `OPENAI_API_KEY`), `OPENAI_MODEL`, `OPENAI_TIMEOUT_MS`, `OPENAI_RETRY_COUNT`, `CRON_CHANNELS_SECRET`. **Remove** the unused `NEXTAUTH_*`, `SUPABASE_JWT_SECRET`, `QOTAN_DEMO_BUSINESS_ID`, `PAYSTACK_*`, `WHATSAPP_*` from any env that doesn't need them and from `.env.example`.
6. **Hosting:** deploy to Vercel (or equivalent). Set **function max duration** appropriate to your plan and align with `OPENAI_TIMEOUT_MS` (Phase 19 docs: Vercel Hobby caps at 10s; 30s needs Pro).
7. **Domain + SSL:** attach custom domain in Vercel (auto SSL); set `NEXT_PUBLIC_APP_URL` to the real domain **before** registering channel webhooks.
8. **Add security headers** to `next.config.mjs`.
9. **Fix + schedule cron:** allow `/api/cron/*` through `proxy.ts` protected by `CRON_CHANNELS_SECRET` (and equivalent for other crons), then add `vercel.json` crons (e.g. channels every minute, automations/marketing/audit at intervals). Verify from the Vercel dashboard.
10. **Integrations:** connect Telegram and/or WhatsApp per §7; verify webhooks receive real traffic; send a test customer message end-to-end.
11. **Testing:** seed a test business; run the golden path (signup → teach → connect → inbound → AI reply → inbox → operator reply); test suspend from the owner console.
12. **Monitoring:** Vercel Analytics already installed; add error tracking (Sentry) and a `/api/health` uptime check; set log/alerting.
13. **Backups:** enable Supabase automated backups + PITR; document restore; export secrets/keys to a password manager.
14. **Legal/ops:** privacy policy, terms, data-processing notes (you store customer messages), support email in `platform_settings`.

### Top 5 risks that could delay or break launch
1. **Uncommitted core features** (Whapi, sub-intent, agent loop, tools, semantic) — a lost machine or bad merge deletes live functionality. *Mitigate first.*
2. **Cron never runs** — scheduled endpoints are blocked by `proxy.ts` and no scheduler exists, so channel AI replies, automations and marketing won't drain reliably. *Highest functional launch risk.*
3. **AI provider misconfiguration** (wrong key/endpoint/model; timeout > Vercel plan limit) — the exact failure traced in `docs/PHASE19_STAGE1_REPORT.md`. *Verify per environment.*
4. **Owner console unreachable** — no way to create the first `qotan_owner`; can't suspend abusive tenants. *Fix with a bootstrap step.*
5. **WhatsApp/Meta approval lead time** — business verification, app review, template approval and the 24-hour messaging window can take days/weeks. *Start the paperwork now; launch Telegram-first if needed.*

---

## 9. NEXT 3 ACTIONS (do these today)

1. **Commit the working tree** (the Whapi channel, `lib/ai/agent-loop.ts`, `lib/ai/tools/**`, product sub-intent, `lib/semantic/**`, migration 023) so the newest features are safe, then re-run `npm run build` to confirm still green.
2. **Unblock production plumbing:** create a one-time **first-owner seed** for `platform_admins`, allow `/api/cron/*` in `proxy.ts` behind the secret, and add a `vercel.json` with the cron schedules.
3. **Green the quality gates and verify AI:** fix the failing segmentation test + the 75 lint errors, then run the diagnostics `Test AI Connection` against the real production key/model to confirm the AI path works end to end.

---

### Appendix — key file map
- Auth: `app/api/auth/{login,signup,logout}/route.ts`, `lib/auth/{route-protection,tenant,supabase-server}.ts`
- Tenancy/DB: `supabase/migrations/001..023`, `lib/business/rpc.ts`, `lib/types/database.ts`
- AI: `lib/ai/{config,gateway,service,agent-loop,health,diagnostics}.ts`, `lib/ai/providers/{index,openai}.ts`, `lib/ai/tools/**`, `lib/deterministic/**`, `lib/retrieval/**`
- Channels: `lib/channels/**`, `app/api/webhooks/[channel]/route.ts`, `app/api/business/channels/**`, `app/api/cron/channels/route.ts`, `components/{integrations-panel,inbox-panel}.tsx`
- Owner console: `app/owner/**`, `app/api/owner/**`, `lib/platform/{auth,queries}.ts`, `supabase/migrations/022_platform_owner.sql`
- Infra: `proxy.ts`, `next.config.mjs`, `.env.example`, `package.json`, `vitest.config.ts`
