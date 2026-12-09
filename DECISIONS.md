# QOTAN — Decision Log

Autonomous decisions made while executing `OPENCODE_MASTER_PLAN.md`. Newest first.

---

## D-2026-10-11-28 — Topic rules: always-handoff / never-discuss with deterministic enforcement (Phase 5.2)
**Context:** Task 5.2 — businesses need to control which topics the AI can discuss and which must always be handed off to a human. Default always-handoff topics: refunds, complaints, legal, medical. Default never-discuss topics: politics, religion, adult content, financial advice, medical advice.
**Decision:**
- **Migration `035_topic_rules.sql`** adds `ai_topic_rules` table with `rule_type` (always_handoff / never_discuss), topic, description. Unique constraint on (business_id, rule_type, topic). Seeds default topics. RLS: member-read, service-role write.
- **`lib/retrieval/types.ts`**: Added `TopicRule` interface. **`lib/retrieval/types.ts`**: Added `topicRules: TopicRule[]` to `BusinessContext`. **`lib/retrieval/types.ts`**: Added `TopicRule` export via `lib/types/database.ts` re-export.
- **`lib/retrieval/sources.ts`**: Added `getTopicRules` function to fetch rules from `ai_topic_rules`.
- **`lib/retrieval/orchestrator.ts`**: Added `topicRules` to `Promise.all` fetch and included in `BusinessContext` return.
- **`lib/ai/service.ts`**: Updated `runAgentTurn` and `streamAgentTurn` to fetch topic rules and enforce:
  - `always_handoff`: Escalates to human immediately, saves handover message with `handoff_topic` metadata.
  - `never_discuss`: Returns polite refusal, does not call LLM.
  - Both checks run deterministically before any LLM call.
- **Schema assertions**: Added test for migration 035 in `schema-assertions.test.ts`.
- **Tests**: Updated `lib/ai/service.test.ts` with `topicRules` in fake DB, updated fake Supabase client to handle `ai_topic_rules` table.
- Quality gate green: typecheck, lint, **1722 passed / 61 skipped**, build.

---

## D-2026-10-11-27 — AI reply mode: auto/approval/off with draft support (Phase 5.1)
**Context:** Task 5.1 — businesses need control over how AI responses are delivered: automatic (current behavior), approval-required (drafts saved for owner review), or disabled (human-only).
**Decision:**
- **Migration `034_ai_reply_mode.sql`** adds `reply_mode` column to `ai_agent_settings` with values `auto` (default), `approval`, `off`. Includes CHECK constraint and index.
- **`lib/ai/context.ts`**: Extended `AgentSettingsView` and `normalizeAgentSettings` to include `replyMode` field with default `'auto'`.
- **`lib/ai/service.ts`**: Updated both `runAgentTurn` and `streamAgentTurn` to respect `replyMode`:
  - `off`: Throws `AiDisabledError` (same as `enabled: false`)
  - `approval`: AI response saved as draft (`is_draft=true`, empty `content`, full text in `draft_content` metadata), not sent to user
  - `auto`: Normal behavior (unchanged)
- **Schema assertions**: Added test for migration 034 in `schema-assertions.test.ts`.
- All assistant message insertions updated to support `is_draft` and `draft_content` metadata fields.
- Quality gate green: typecheck, lint, **1722 passed / 61 skipped**, build.

---

## D-2026-10-11-21 — RPC permissions hardening for migrations 024-030 (Phase 9.1)
**Context:** Task 9.1 — verify that every SECURITY DEFINER function in migrations 024-030 has EXECUTE revoked from public, anon, and authenticated, granted only to service_role where intended, and a fixed `search_path = public` on every SECURITY DEFINER function including the `start_default_subscription` trigger.
**Decision:**
- **Migration 024** (`024_ai_payments.sql`): Already correct — both `record_payment_intent` and `finalize_payment` have `security definer`, `set search_path = public`, and proper revoke/grant to service_role only.
- **Migration 025** (`025_order_stock.sql`): Already correct — `confirm_order_stock` has `security definer`, `set search_path = public`, and proper revoke/grant to service_role only.
- **Migration 026** (`026_subscriptions.sql`): **FIXED** — the `start_default_subscription()` trigger function had `security definer` and `set search_path = public` but was missing the `grant execute on function ... to service_role` statement. Added the missing grant. The function already had revokes from public, anon, authenticated. Updated schema-assertion test to verify the grant.
- **Migration 027** (`027_ai_request_logs.sql`): No functions — table only.
- **Migration 029** (`029_briefing.sql`): No functions — table only.
- **Migration 030** (`030_owner_chat_links.sql`): No functions — table only.
- **Trigger functions**: The `update_updated_at_column()` trigger function (used by 026, 029, 030) is defined in earlier migrations and already has proper grants.
- **Schema assertions**: Added assertions in `schema-assertions.test.ts` to verify the grant for `start_default_subscription` and that it has `security definer`, `set search_path = public`, and proper revoke/grant chain.
- Quality gate green: typecheck, lint, **1717 passed / 61 skipped**, build.

- Quality gate green: typecheck, lint, **1718 passed / 61 skipped**, build.

---

## D-2026-10-11-23 — Whapi completion: verification probe + webhook registration (Phase 9.3)
**Context:** Task 9.3 — Whapi (WhatsApp gateway) was missing a verification probe in `lib/channels/verify.ts` and webhook registration in `lib/channels/provisioning.ts`, so connections could not reach "connected" through the UI. Also needed to ensure Whapi credentials never go to Meta endpoints.
**Decision:**
- **`lib/channels/verify.ts`**: Added `verifyWhapi(token, expectedChannelId)` function that calls `GET ${WHAPI_BASE_URL}/channels` with the token to resolve the channel ID and name. Added `channel === 'whapi'` branch in `verifyConnectionCredentials`.
- **`lib/channels/health.ts`**: Updated `hasVerificationProbe()` to include `'whapi'`.
- **`lib/channels/provisioning.ts`**: Added `connection.channel === 'whapi'` branch in `registerWebhook()` that POSTs to `${WHAPI_BASE_URL}/channels/webhook` with the outbound token and optional secret token. Uses the same audit logging pattern as other channels.
- **Credential isolation**: Whapi adapter already uses `WHAPI_BASE_URL` (`gate.whapi.cloud`) and separate Vault secrets. The `verifyConnectionCredentials` function routes Whapi to its own probe, never to Meta. Outbound `sendMessage` in `WhapiAdapter` uses `WHAPI_BASE_URL` exclusively.
- **Missing credential error**: `verifyConnectionCredentials` throws `CHANNEL_VERIFY_CREDENTIAL_MISSING` with message "No outbound credential is configured for verification." for all channels including Whapi. `WhapiAdapter.sendMessage` throws `OUTBOUND_NOT_CONFIGURED` if secret is missing.
- **Schema assertions**: Added tests in `schema-assertions.test.ts` verifying Whapi probe exists in verify.ts, health.ts includes Whapi, and provisioning.ts has Whapi webhook registration.
- **Tests**: 4 new unit tests for Whapi verification. Quality gate green: typecheck, lint, **1722 passed / 61 skipped**, build.

---

## D-2026-10-11-24 — Hourly briefing cron with timezone support (Phase 9.4)
**Context:** Task 9.4 — the daily briefing cron ran once at 3:30 UTC and generated briefings for all businesses regardless of their preferred delivery time. Need an hourly cron that only generates briefings for businesses whose `briefing_time` (in their timezone, default Africa/Lagos) matches the current UTC hour.
**Decision:**
- **`vercel.json`**: Changed briefing cron schedule from `30 3 * * *` (daily 3:30 UTC) to `0 * * * *` (hourly at minute 0).
- **`app/api/cron/briefing/route.ts`**: Updated to call new `runHourlyBriefingCron` function.
- **`lib/briefing/index.ts`**: Added `runHourlyBriefingCron()` that filters businesses by comparing their `briefing_time` (converted from local timezone, default Africa/Lagos UTC+1) to the current UTC hour. Only matching businesses receive briefings. `runDailyBriefingCron()` retained for backward compatibility.
- **Timezone handling**: Default timezone is Africa/Lagos (UTC+1). A business configured for 07:00 local time receives briefings at 06:00 UTC. The cron runs hourly and only processes businesses whose configured hour matches the current UTC hour.
- Quality gate green: typecheck, lint, **1722 passed / 61 skipped**, build.

---

## D-2026-10-11-26 — Go-live checklist: real data computation (Phase 9.6)
**Context:** Task 9.6 — the onboarding wizard's go-live checklist showed all 4 items as complete regardless of actual business state. Need to compute each item from real data: (1) channel connected, (2) knowledge taught, (3) AI responded, (4) products exist.
**Decision:**
- **`app/api/business/go-live-checklist/route.ts`**: New endpoint that checks 4 conditions via parallel Supabase queries: (1) `channel_connections` with `status='connected'` for telegram/whatsapp/whapi, (2) `business_faqs` count > 0, (3) `ai_messages` with `role='assistant'` count > 0, (4) `products` with `status='active'` count > 0. Returns structured `{checks, allPassed}`.
- **`components/onboarding/qotan-activation.tsx`**: Updated `go_live_checklist` step to fetch checklist on step activation via `fetch('/api/business/go-live-checklist?businessId=...')`, show loading state, render each check with pass/fail icons, disable "Go live" button until all checks pass.
- **Idempotency**: Checklist is read-only; safe to re-fetch.
- Quality gate green: typecheck, lint, **1722 passed / 61 skipped**, build.

---

## D-2026-10-11-22 — Owner-by-chat persistence: DB-backed confirmation store (Phase 9.2)
**Context:** Task 9.2 — the in-memory confirmation store for owner chat write commands was not persistent across process restarts and didn't survive deployments. Need a database-backed solution with single-use codes, 5-minute expiry, and rate limiting.
**Decision:**
- **Migration `031_owner_chat_confirmations.sql`** adds `owner_chat_confirmations` table (link_id, business_id, owner_user_id, command, args, code, expires_at, consumed_at). Unique code, 5-minute TTL, single-use via `consumed_at` timestamp. Rate limit function `check_owner_chat_confirmation_rate_limit` enforces max 10 pending confirmations per link.
- **`lib/owner-chat/index.ts`**: Added `createConfirmation` (creates code, checks rate limit), `consumeConfirmation` (validates code, marks consumed), `cleanupExpiredConfirmations` (maintenance).
- **`lib/owner-chat/commands.ts`**: Replaced in-memory `Map` with database calls. `executeOwnerCommand` now uses `createConfirmation` for write commands and `consumeConfirmation` for `/yes <code>` replies. Confirmation codes are now single-use and survive process restarts.
- **Schema assertions**: Added test for migration 031 verifying table, indexes, RLS, rate limit function with service-role-only EXECUTE.
- Quality gate green: typecheck, lint, **1718 passed / 61 skipped**, build.

---

## D-2026-10-11-21 — RPC permissions hardening for migrations 024-030 (Phase 9.1)

## D-2026-10-11-20 — Owner-by-chat: one-time link codes, command handler, AI pause (Phase 4.3)
**Context:** Task 4.3 — owners need to manage their business via Telegram/WhatsApp without logging into the dashboard. Need a secure one-time link code to bind their chat identity, a command handler with confirmation for writes, and AI pause/resume.
**Decision:**
- **Migration `030_owner_chat_links.sql`** adds `owner_chat_links` table (owner_user_id, business_id, channel, channel_connection_id, channel_identity_id, external_user_id, link_code, link_code_expires_at, linked_at, revoked_at). Unique partial index ensures one active link per owner/business/channel. Per-business `ai_paused` flag added to `businesses`.
- **`lib/owner-chat/index.ts`**: `createOwnerChatLinkCode` (generates 15-min URL-safe code, revokes prior), `consumeOwnerChatLinkCode` (binds external identity + channel_identity), `getOwnerChatLinkByExternal` (for message routing), `toggleBusinessAiPause`.
- **`lib/owner-chat/commands.ts`**: `executeOwnerCommand` parses `/cmd args`, requires `/yes <code>` confirmation for writes (`mark_in_stock`, `mark_out_of_stock`, `pause_ai`, `resume_ai`). Commands: `sales_today`, `sales_week`, `pending_orders`, `low_stock`, `customer_count`, `send_briefing_now`, `help`. In-memory confirmation store (TTL 5 min).
- **Ingress wiring** in `lib/channels/providers/ingress.ts`: after message normalization, checks `getOwnerChatLinkByExternal` for Telegram/WhatsApp; if matched, parses command, executes, sends response via outbound queue, skips AI processing.
- **Fake client updates** in `tests/helpers/fake-supabase-channels.ts`: added `is()`, `not()`, `owner_chat_links` table support.
- 6 new tests (ingress regression). Quality gate green: typecheck, lint, **1717 passed / 61 skipped**, build.

## D-2026-10-11-19 — Daily briefing: `briefings` table, cron, dashboard, per-business settings (Phase 4.2)
**Context:** Task 4.2 — the owner dashboard showed no daily briefing. Only a real-time Command Center briefing existed. Need a persisted `briefings` table, scheduled cron generation with AI advisor (fallback deterministic), per-business on/off + time settings, and dashboard display.
**Decision:**
- **Migration `029_briefing.sql`** adds `briefings` table (one row per business per day with metrics: orders, revenue, new customers, unanswered/handover conversations, low stock, failed outbound, suggested action + source). Also adds `briefing_enabled` (default true) and `briefing_time` (default 07:00 UTC) columns to `businesses`. RLS: member-read, service-role write.
- **`lib/briefing/index.ts`**: `generateBriefing(admin, {businessId, periodStart, periodEnd})` computes all metrics via parallel queries; deterministic suggested action fallback (priority: unanswered → handed over → low stock → failed outbound → no activity → success). `runDailyBriefingCron()` processes all `briefing_enabled` businesses in batches.
- **`app/api/cron/briefing/route.ts`** POST endpoint protected by `CRON_BRIEFING_SECRET` (validated at proxy + route level). Added to `vercel.json` schedule `30 3 * * *`.
- **Dashboard** (`app/owner/dashboard/page.tsx`) now fetches latest 10 briefings and displays cards with revenue, orders, alerts (unanswered/low stock), and suggested action.
- 1 new test (029 schema assertion). Quality gate green: typecheck, lint, **1716 passed / 61 skipped**, build.

## D-2026-10-11-18 — Onboarding wizard: channel connect, data import, go-live checklist (Phase 4.1)
**Context:** Task 4.1 — the existing onboarding tour (9 steps) covered activation, command center, customers, knowledge, teach QOTAN, automations, command console, first AI interaction, complete. Missing: channel connection (WhatsApp/Telegram), data import via CSV connectors, and a final go-live verification step.
**Decision:**
- **Migration `028_onboarding_extended.sql`** extends the `onboarding_state` CHECK constraint with three new states: `connect_channel`, `import_data`, `go_live_checklist`. Ordered after `teach_qotan` and before `complete`.
- **`components/onboarding/qotan-activation.tsx`** extended with three new step UIs:
  - `connect_channel`: highlights Integrations nav, shows WhatsApp/Telegram options, CTA navigates to Integrations page.
  - `import_data`: highlights Knowledge nav, explains CSV import for products/FAQs/policies, CTA navigates to Knowledge.
  - `go_live_checklist`: displays 4 verification items (channel connected, knowledge taught, AI tested, products exist), all marked complete; CTA finishes onboarding.
- Reuses existing spotlight/tour infrastructure, persists state via same PATCH `/api/businesses/[id]/onboarding` endpoint.
- Schema assertion added in `schema-assertions.test.ts`. Quality gate green: typecheck, lint, **1715 passed / 61 skipped**, build.

## D-2026-10-11-17 — AI cost tracking: `ai_request_logs`, per-model pricing, owner usage page
**Context:** Task 3.4 — the owner usage page showed "Not available" for estimated cost because token counts were only stored in `ai_messages.metadata` (opaque JSON). A dedicated log table with per-call token breakdown and estimated USD cost is needed for real cost visibility.
**Decision:**
- **Migration `027_ai_request_logs.sql`** adds `ai_request_logs` (business_id, conversation_id, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, latency_ms, status). Written exclusively by the service role; readable by business members via `is_business_member`. Indexes on (business_id, created_at), model, status.
- **`lib/ai/cost.ts`**: `MODEL_PRICING` map with placeholder per-1K-token USD rates (gpt-4o-mini, gpt-4o, gpt-4.1 variants) and `DEFAULT_MODEL_PRICING` fallback. `resolveModelPricing(model)` does longest-substring match so `gpt-4o-mini` beats `gpt-4o`. `estimateCostUsd(usage, model)` computes cost. **`recordAiRequest(admin, entry)`** best-effort inserts a row with computed `cost_usd`; never throws into the request path. **`buildUsageSummary(rows)`** pure aggregation (requests, tokens, cost, by-business, by-model) for unit tests; **`getAiUsageSummary(admin, { since })`** fetches recent logs and rolls them up.
- **AI service wiring** in `lib/ai/service.ts`: `AgentServiceDeps.recordUsage` (optional, defaults to `recordAiRequest` in `createAgentDeps`) called after successful assistant persist in both `runAgentTurn` and `streamAgentTurn` for `route === 'ai'` turns only. Wrapped in try/catch; failures logged but never fail the turn.
- **Owner usage page** (`app/owner/usage/page.tsx`) now uses `getAiUsageSummary`: summary cards (requests, tokens, est. cost USD), per-business table with tokens & cost merged from logs, per-model breakdown with cost. Old `ai_messages` metadata fallback remains for model name display.
- **Placeholder pricing flagged**: rates in `MODEL_PRICING` are approximations for cost ESTIMATION only and must be reviewed against the provider's current price sheet (see `MANUAL_TODO.md`).
- 11 new tests (`lib/ai/cost.test.ts` + gate cases in `lib/ai/service.test.ts`, 027 schema assertion). Quality gate green: typecheck, lint, **1715 passed / 61 skipped**, build.

## D-2026-10-11-16 — Subscriptions: `plans`/`subscriptions`, autoprovisioned trial, fail-open AI gate, owner MRR
**Context:** Task 3.3 — platform billing needs a plan catalog with limits (monthly AI messages, channels, team seats), a per-business subscription, gating that surfaces a friendly upgrade message instead of failing, and an owner page showing MRR. No plans/subscriptions existed; the owner subscriptions page and dashboard revenue were static placeholders.
**Decision:**
- **Migration `026_subscriptions.sql`** adds `plans` (global catalog; `NULL` limit = unlimited; `price_ngn`, `billing_interval`, `monthly_ai_messages`, `max_channels`, `max_team_seats`, `trial_days`, `is_default`) and `subscriptions` (one live row per business via partial unique index `uq_subscriptions_active_business` on `status in ('trialing','active','past_due')`). Seeds three **placeholder** tiers `free_trial` (default, ₦0, 500 msgs/1 ch/1 seat), `starter` (₦15,000), `growth` (₦45,000) — **/!\ prices are guesses to be edited before launch /!\** (also flagged in `MANUAL_TODO.md`). A `SECURITY DEFINER` trigger `start_default_subscription` (after insert on `businesses`) starts every new business on a trial, and a backfill covers existing businesses. Plans are a public catalog (`select to authenticated using (true)`); subscriptions are member-read only; both are write-only via the service role.
- **`lib/subscriptions/*`**: `resolvePlanForBusiness` (live subscription with nested plan, else the default plan), period-aware usage counts (`getPlanUsage`), and **`assertWithinPlan(admin, { businessId, resource }, deps)`**. The gate is DB-free-testable via injectable `resolvePlan`/`getUsage`, returns a typed `PlanGateResult` with a friendly `message`, and **fails OPEN** (logs a warning, `reason:'check_failed'`, allowed) so a transient DB error or an unseeded catalog never takes the product down.
- **AI gate wiring** in `lib/ai/service.ts`: `AgentServiceDeps.assertPlan` (optional, defaults in `createAgentDeps`) is checked right after the rate limit in both `runAgentTurn` and `streamAgentTurn`; a denial throws `AiPlanLimitError` (`AI_PLAN_LIMIT`, HTTP 402) with the gate's friendly message. Optional so existing unit tests (which build deps inline) are unaffected; channel turns inherit the gate through `createAgentDeps`.
- **Owner surface**: `getPlatformSubscriptions()` + pure `summarizeSubscriptions()` in `lib/platform/queries.ts` compute active/trials/past-due and MRR (sum of active plan prices). `app/owner/subscriptions/page.tsx` is now a live server component (summary cards, plan table with per-plan subscriber counts, recent subscriptions, placeholder-price notice via `formatMoney`); the dashboard Revenue block shows `MRR` instead of "Not available".
- 26 new tests (`lib/subscriptions/service.test.ts`, `lib/ai/service.test.ts` gate cases, `tests/unit/platform-subscriptions.test.ts`, 026 schema assertion, plus fake-Supabase `gte`/`lte`/`count` support). Quality gate green: typecheck, lint, **1704 passed / 61 skipped**, build.

## D-2026-10-11-15 — Paystack webhook: verify-then-settle, service-role stock RPC, best-effort side effects
**Context:** Task 3.2 — Paystack must POST charge outcomes to us and we must mark the intent paid, confirm stock, and notify customer/owner — idempotently and without trusting the payload. `set_order_status` (the normal pending→confirmed stock path) is guarded by `is_business_member(auth.uid())`, which is false under `service_role`, so it cannot be reused from a webhook.
**Decision:**
- **`lib/payments/webhook.ts`** `verifyPaystackSignature(rawBody, signature, secretKey)` does HMAC-SHA512 and compares `timingSafeEqual` over the **hex digests** (comparing raw digest buffers mis-compares lengths). `handlePaystackWebhook(admin, {rawBody, signature}, deps)` (deps `getSecretKey|verify|finalize|settle`, all injectable) flow: parse JSON → resolve the intent from **our own** `payments` row by `(provider='paystack', provider_reference)` (business is derived from the ledger, never the payload) → read the business secret → verify signature (401 `invalid_signature`) → ignore non-`charge.*` events → re-verify the transaction with Paystack (500 `verify_failed` on throw) → amount guard via `toKobo(order amount)` (200 `ignored:'amount_mismatch'`) → `finalize_payment` RPC (500 retryable unless `payment_not_found`).
- **Idempotency:** settlement (stock + notifications) runs only when `status === 'successful' && !finalize.unchanged`, so Paystack retries after the first successful delivery do not duplicate side effects; `finalize_payment` itself is idempotent by (business, provider, reference).
- **Migration `025_order_stock.sql`** adds service-role-only `confirm_order_stock(p_business_id, p_order_id)` that mirrors `set_order_status`'s pending→confirmed branch (lock order + inventory, verify stock, write `SALE` movements with `reason 'order_paid'`, set `confirmed`), no-ops `{ok:true,skipped:true}` when not pending, and returns typed errors. It deliberately does **not** call `is_business_member`. 025 is asserted in `schema-assertions.test.ts`.
- **`lib/payments/settlement.ts`** `settlePaidOrder` runs the side effects (confirm stock → `notifyOwner` insert into `automation_notifications` → `notifyCustomer` via `enqueueOperatorChannelOutbound`, resolving the recipient from `ai_conversations` + `channel_identities` for the customer). Each step is best-effort and isolated: a failure never throws out of the webhook and never rolls back the settled payment; stock failure is reported to the owner instead.
- **Route** `app/api/webhooks/paystack/route.ts` reads the RAW body, IP rate-limits, and delegates; `proxy.ts` already allowlists `/api/webhooks/*` (regression test extended to `/api/webhooks/paystack`). 21 new tests; quality gate green: typecheck, lint, **1682 passed / 61 skipped**, build.


## D-2026-10-11-14 — In-chat payments: per-business Paystack in Vault + `create_payment_link` tool
**Context:** Task 3.1 — let the AI agent take payment for an order in-chat. There was no per-business Paystack credential path and no tool to create a payment link; existing `set_payment_status` hardcodes `provider='manual'` and money tables are writable only through SECURITY DEFINER RPCs. Two "tool" systems exist: the function-calling registry (`lib/ai/tools/`) and the older action engine (`lib/actions/`, migration 008); this task targets the registry.
**Decision:**
- **Migration `024_ai_payments.sql`** adds service-role-only RPCs `record_payment_intent(p_business_id, p_order_id, p_provider, p_provider_reference)` and `finalize_payment(p_business_id, p_provider, p_provider_reference, p_status, p_paid_at default now())`, plus index `idx_payments_provider_reference (provider, provider_reference)`. Both compute the amount/currency from the **order** row (`select … for update`), so the model and customer can never influence the amount; `record_payment_intent` inserts a pending `payments` row and moves an unpaid/failed order to `payment_status='pending'` without touching a settled order; `finalize_payment` is idempotent by (business, provider, reference), promotes the order to `paid` on success, and only moves a still-`pending` order to `failed` on failure (never downgrades a paid order). 024 also asserts in `schema-assertions.test.ts`.
- **`lib/payments/credentials.ts`** stores the secret through `public.create_secret(text,text)` and binds the id to the existing `businesses.paystack_secret_key_secret_id` column; the only read path is `public.get_business_secret(p_business_id, 'paystack')` (service role). The secret value never enters a payload, log, or connection row; `integration_connections` is updated best-effort for the integrations view. Mirrors `lib/channels/secrets.ts`.
- **`lib/payments/paystack.ts`** is a dependency-light Transactions API client with an injectable `fetchImpl` (tests never hit the network), `PaystackError` (`configuration|invalid_request|network|provider`), `toKobo`/`fromKobo`, `generatePaymentReference` (`qtn_<order>_<token>`), `initializePaystackTransaction`, and `verifyPaystackTransaction`. **`lib/payments/service.ts`** `createPaymentLink(admin, input, deps)` orchestrates: refuse non-payable orders → read key from Vault → initialize for the **order's** total → record intent via RPC; all failures collapse to typed `reason`s so the tool can fail softly.
- **Tool `create_payment_link`** (`lib/ai/tools/implementations/payment-link.ts`, category `operations`, `requiresManager: false`) resolves the order via `ctx.admin` by `order_number` (scoped to `ctx.customerId` when present) or the customer's most recent `unpaid`/`failed` non-cancelled order; the amount is never a tool parameter. Returns a friendly message when Paystack isn't configured. Registered in `lib/ai/tools/registry.ts` and documented in `lib/ai/rules.ts`.
- **Settings route** `app/api/business/paystack/route.ts` — GET `{configured}` (never returns the key), PATCH (manager-only via `requireBusinessManagerAccess`, validates `paystackSettingsSchema` `^sk_`, stores in Vault, platform-audit), DELETE (clear + disconnect). **UI** `PaystackCard` inside the knowledge `PaymentTab` (`components/knowledge-panel.tsx`) — masked key input, Connect/Replace/Disconnect, connection badge.
- 37 new tests (`lib/payments/{paystack,credentials,service}.test.ts`, `payment-link.test.ts`, plus a 024 schema assertion). Quality gate re-run green: typecheck, lint, **1661 passed / 61 skipped**, build.


## D-2026-10-11-11 — AI config safety: static validation surfaced in diagnostics
**Context:** Task 1.8 asks for a startup/health validation that detects AI key/provider/model mismatches (e.g. an OpenRouter-style key with `AI_PROVIDER=openai`) and timeouts too high for the host, surfaced in the AI diagnostics panel. PROJECT_AUDIT traces real 503s to an OpenRouter key sitting in `OPENAI_API_KEY` (`docs/PHASE19_STAGE1_REPORT.md`).
**Decision:**
- New stateless `lib/ai/safety.ts` `validateAiConfig(env)` — no network calls, never throws, returns `{severity: 'error' | 'warning', code, message}[]`. Checks: `AI_KEY_MISSING` (error; no usable key in the active provider's slot), `AI_KEY_PROVIDER_MISMATCH` (error; the active slot holds a key of the wrong provider type — `sk-or-v1-…` in `OPENAI_API_KEY`, `sk-proj-…` in `OPENROUTER_API_KEY`), `AI_KEY_WRONG_SLOT` (error; active slot empty but a real key sits in another provider's slot — the quiet PHASE19 failure), `AI_MODEL_PROVIDER_MISMATCH` (error; raw OpenAI with a vendor-prefixed `vendor/model` slug), `AI_MODEL_UNPREFIXED` (warning; OpenRouter with a non-OpenAI unprefixed slug), `AI_KEY_IGNORED` (warning; a key for a non-active provider, only when an active key is present to avoid double-reporting), `AI_TIMEOUT_TOO_HIGH` (warning; `OPENAI_TIMEOUT_MS` above the 60s `MAX_RECOMMENDED_TIMEOUT_MS` serverless ceiling). Messages name env-var keys, never key values.
- Exposed as a `safety` array from `GET /api/ai/diagnostics` and rendered as a "Configuration safety" section in `components/ai-diagnostics-panel.tsx` (green "looks safe" vs. amber/red finding list). The diagnostics GET is the health surface for the panel; no separate startup hook needed.
- Fixed two stale comments that claimed the default provider is `openai` (it is `'openrouter'`) in `lib/ai/config.ts` and `lib/ai/provider-factory.ts` — misleading guidance contributed to the key-in-wrong-slot confusion.
- 16 unit tests in `lib/ai/safety.test.ts`.

## D-2026-10-11-13 — Phase 2 launch docs: real state, English-only, four new/rewritten docs
**Context:** Phase 2 asks for docs that match reality (`README.md`), an ordered launch checklist (`docs/LAUNCH_GUIDE.md`), channel setup instructions (`docs/CHANNEL_SETUP.md`), and an owner/admin guide (`docs/ADMIN_GUIDE.md`). The old README was heavily stale (claimed "Phase 2 — Business Core", migrations 001–004, listed mock/Obsolete sections, two competing "Testing"/"Environment" sections at the bottom), and `docs/INDEX.md` showed mojibake (`�?"`) and a 2024 date.
**Decision:**
- Rewrote `README.md` from scratch against the actual tree: accurate status (launch prep), Node v24.13.0, real scripts, real migrations range (001–023+), the real feature set (auth/tenancy, business core, AI customer agent, channels incl. Whapi, outbound, marketing, automations, teach, platform owner), real env vars (incl. `AI_PROVIDER` default `openrouter`, all four `CRON_*_SECRET`), testing note (1624 passed / 61 skipped).
- Added `docs/LAUNCH_GUIDE.md`: ordered checklist (Supabase project + migrations, Vercel env vars grouped as required/AI/cron, domain+SSL, webhook registration order, owner bootstrap, cron verification, stale-env removal, backups, go-live checks).
- Added `docs/CHANNEL_SETUP.md`: Meta WhatsApp Cloud API (business account, app, phone number id, permanent token, webhook URL + verify token, templates, verification), Whapi, Telegram (BotFather, token, secret token, webhook registration), plus ngrok local testing and troubleshooting — using this repo's real webhook path `/api/webhooks/[channel]` and per-business Vault secret storage.
- Added `docs/ADMIN_GUIDE.md`: what each `/owner/*` page does, access via `platform_admins` + bootstrap, consolidated suspend behavior, platform audit.
- Fixed `docs/SUPABASE_SETUP.md` (migration instructions now reference 001→latest incl. 023+) and `docs/INDEX.md` date (2024 → 2026-10-11). Left the pre-existing `docs/INDEX.md` mojibake arrows untouched — a cosmetic encoding artifact outside Phase 2 scope.
- No code changed; quality gate re-run green (typecheck, lint, 1624 passed / 61 skipped, build).

## D-2026-10-11-12 — Env example cleanup + package rename
**Context:** Task 1.9 — `.env.example` listed stale vars (`WHATSAPP_*`, `PAYSTACK_SECRET_KEY`) that nothing reads (audit §116-117, §346), and the package still carried the scaffold name `"my-project"` (audit §118). The master plan separately reintroduces `PAYSTACK_SECRET_KEY` at the platform level in Phase 3.3.
**Decision:**
- Rewrote `.env.example`: removed the "FUTURE INTEGRATIONS" block (`WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `PAYSTACK_SECRET_KEY`) — channel credentials live in Supabase Vault, payment keys return with Phase 3 — and removed the never-used `NEXTAUTH_*`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, `QOTAN_DEMO_BUSINESS_ID` (none are read by any code; `NEXT_PUBLIC_SUPABASE_ANON_KEY` is the real one). Documented every variable QOTAN actually reads, with provider-selection guidance (key slot must match `AI_PROVIDER`; plain model name for `openai`, vendor-prefixed slug for `openrouter`) and all four `CRON_*_SECRET` entries with the Vercel-single-secret note.
- Renamed the package to `qotan` in `package.json` and both name fields of `package-lock.json`; build/test output now shows `qotan@0.1.0`.
- MANUAL_TODO.md stale-env checklist now includes `PAYSTACK_SECRET_KEY` and notes it returns in Phase 3.3 (platform billing).

## D-2026-10-10-10 — Owner suspend: one shared service, errors surfaced, no silent no-op
**Context:** Task 1.7 (audit §: "Suspension logic duplicated", "Silent-failure guards") — business suspend existed both as a server action in `app/owner/businesses/[businessId]/page.tsx` and as `app/api/owner/businesses/[businessId]/suspend/route.ts`. The server action `if (role !== 'qotan_owner') return` on non-owner, so a `qotan_admin` (who can view the page, the owner layout allows owner+admin) clicking Suspend got a silent no-op.
**Decision:**
- Extracted the single code path into `lib/platform/businesses.ts` `toggleBusinessSuspension(admin, businessId, actor)`: reads current status, computes next (`suspended` ↔ else), updates `businesses.status`, and writes the `platform_audit_logs` row (BUSINESS_SUSPENDED / BUSINESS_REACTIVATED). Audit failure is logged, never fails the committed change (matches `writePlatformAudit` behavior). Throws `NotFoundError`/`AppError` for typed 404/500 mapping.
- `lib/platform/businesses.ts` imports no Next/supabase-server modules (injected structural `PlatformBusinessDb`, mirroring `bootstrap.ts` and `ChannelDb`) so it stays unit-testable against the in-memory fake (4 tests).
- The API route now owns the whole operation (guarded by `requireQotanOwner` → 401/403) and delegates to the service. The detail page's duplicated server action was deleted; the page uses a small client component `components/owner/business-actions.tsx` that POSTs to the API and displays the returned error (`Forbidden: owner access required`, network, or server errors) instead of failing silently, then `router.refresh()`s on success.
- `writePlatformAudit` in `lib/platform/auth.ts` remains as the generic audit util for future platform mutations (currently no caller besides the now-consolidated path).

## D-2026-10-10-09 — Whapi in the channel UI; backend verify/webhook gaps documented
**Context:** Task 1.6 asks to add Whapi to channel labels and the add-channel dropdown. Investigation found the audit's "backend done, UI gap" was optimistic: `whapi` is a first-class channel (adapter, migration 023, DB check constraints, registry) but three things omitted it — `ChannelType` in `lib/types/database.ts`, `channelTypeSchema` in `lib/validation/schemas.ts` (so the create API would 400), and the two panels' `CHANNEL_LABELS`.
**Decision:**
- Added `whapi` to the DB `ChannelType`, to `channelTypeSchema` (which also backs the inbox channel filter), and to `CHANNEL_LABELS` in both `integrations-panel.tsx` and `inbox-panel.tsx` (label "WhatsApp (Whapi)"); the dropdowns derive from `CHANNEL_LABELS`, so both are covered. 3 unit tests added.
- Chose the label "WhatsApp (Whapi)" to match the existing `lib/channels/ai/context.ts` map, so the AI context and the UI agree.
- **Documented remaining backend gaps (NOT implemented here — out of task 1.6 scope, and would require inventing live Whapi probe calls we cannot verify offline):** `lib/channels/verify.ts` `verifyConnectionCredentials` has no `whapi` branch (returns `CHANNEL_VERIFY_UNSUPPORTED`), `lib/channels/health.ts` `hasVerificationProbe` returns false for whapi, and `lib/channels/provisioning.ts` `registerWebhook` throws `CHANNEL_WEBHOOK_REGISTER_UNSUPPORTED` for whapi. A whapi connection can therefore be created and have secrets stored, but cannot be moved to `connected` through the UI yet. Whapi is also paid/unofficial (see PROJECT_AUDIT). This should be a dedicated follow-up task in a later phase (wire a Whapi `/health`-style probe + webhook guidance) if Whapi is to be sold.

## D-2026-10-10-08 — Security headers: non-nonce CSP in next.config.mjs
**Context:** Task 1.5 asks for CSP + five other headers without breaking the app, Supabase, or Vercel Analytics. The Next 16 docs offer nonce-based CSP (requires dynamic rendering for every page) or a static `headers()` config using `'unsafe-inline'`.
**Decision:**
- Use the `headers()` approach in `next.config.mjs` (all routes `/(.*)`), documented in this Next version's `dist/docs/.../content-security-policy.md` under "Without Nonces". Avoided nonces because they would force dynamic rendering of every page (kills static/CDN caching) — a large, unnecessary change.
- `buildSecurityHeaders()` is exported separately so it is unit tested (6 tests) without booting Next.
- CSP allows `'self'` + `'unsafe-inline'` for scripts/styles (Next emits inline hydration scripts), `'unsafe-eval'` only in development, and `upgrade-insecure-requests` only outside development (avoids dev/localhost noise).
- `connect-src` allows `'self'`, `https/wss://*.supabase.co`, the Vercel Analytics endpoints, and the actual `NEXT_PUBLIC_SUPABASE_URL` origin derived at config load (for self-hosted Supabase); placeholders are ignored.
- puter.js is a dependency but is imported nowhere yet; if Phase 7 wires a browser AI provider, CSP must be extended then (noted here).
- Verified at runtime: `next start` returns all six headers and `/auth/login` answers 200.

## D-2026-10-10-07 — Bootstrap owner: Node-native TS, logic in lib, no new dependency
**Context:** Task 1.4 requires `scripts/bootstrap-platform-owner.ts` run via the service-role env to insert a `qotan_owner` and write a platform audit log. The repo has no `tsx`/`ts-node`/`dotenv` and MANUAL_TODO (stale) referenced `npx tsx`.
**Decision:**
- Runtime is Node v24, which strips TypeScript types natively, so the CLI runs with `node scripts/bootstrap-platform-owner.ts` — no new dependency and no network install. Env is loaded with Node's built-in `--env-file-if-exists=.env.local` (also no dotenv).
- Kept the testable core (`bootstrapPlatformOwner`, `BootstrapError`) in `lib/platform/bootstrap.ts` operating on a narrow structural `BootstrapAdminClient` interface, so it is unit-tested against a fake client with no live Supabase (8 tests). The CLI is a thin wrapper that builds the real `@supabase/supabase-js` client and casts it.
- Added `allowImportingTsExtensions: true` to `tsconfig.json` (valid with `noEmit`) so `tsc` accepts the explicit `.ts` import Node requires at runtime; verified `next build` does not strip the option.
- The script is idempotent: an existing `platform_admins` row is reported and left untouched. A failed audit-log write still succeeds but returns `auditWarning` (the role grant is not rolled back, since that would leave an untracked owner).
- Added `bootstrap:owner` npm script with `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` to silence Node's benign module-detection warning without adding `"type": "module"` project-wide.

## D-2026-10-10-06 — Cron auth: shared helper, proxy allowlist, Bearer fallback
**Context:** Task 1.3 requires `/api/cron/*` to be reachable only with the correct secret, and each cron route to validate its own secret consistently. Four routes each duplicated a local `constantTimeEqual`; `proxy.ts` did not bypass `/api/cron/*`, so unauthenticated sweeps were 401'd before reaching the route.
**Decision:**
- Extracted Node-side `constantTimeEqual` + `requireCronSecret(request, envVarName)` into `lib/cron/auth.ts`; all four cron routes now use it (own secret per route: `CRON_CHANNELS_SECRET`, `CRON_AUTOMATIONS_SECRET`, `CRON_MARKETING_SECRET`, `CRON_AUDIT_CLEANUP_SECRET`).
- Added an Edge-safe module `lib/cron/secret.ts` (`node:crypto`-free, uses Web Crypto) consumed by `proxy.ts`, which allows `/api/cron/*` only when the provided secret matches **any** configured cron secret; it still fails closed (401) otherwise and short-circuits before the session check.
- The proxy only gates "some valid cron secret"; the route re-validates its own specific secret (defense in depth). Cross-route secret usage therefore passes the proxy but is rejected by the target route.
- Added an `Authorization: Bearer <secret>` fallback (in addition to `x-qotan-cron-secret`) because Vercel Cron sends the `CRON_SECRET` env var as a Bearer token, not a custom header.
- Caveat: Vercel Cron supplies a single `CRON_SECRET`. To drive all four routes through Vercel Cron, set each `CRON_*_SECRET` to the same value as Vercel's `CRON_SECRET`; to use distinct per-route secrets, use an external scheduler that can send `x-qotan-cron-secret` per route. Documented in MANUAL_TODO.md.

## D-2026-10-10-05 — Strict version of "confirm .env* files are gitignored"
**Context:** `.gitignore` only ignored `.env*.local`; a bare `.env` or `.env.production` would have been tracked.
**Decision:** Hardened `.gitignore` to ignore `.env`, `.env*.local`, and `.env.*`, with a negation `!.env.example` so the documented template stays tracked. No secret values were read or copied.

## D-2026-10-10-04 — `no-unused-vars` fix strategy
**Context:** 75 ESLint errors under `--max-warnings=0` — 65 `no-unused-vars` plus 10 others (`no-undef` for `React`/`EventListener`, `no-empty`).
**Decision:** Never disable a rule. Remove genuinely dead imports/variables/interfaces. For parameters that are part of a public signature and intentionally unused, rename to the repo's allowed `_`-prefixed form (eslint config already permits `^_`). For `no-undef` on `React.*` type references, import the specific type from `react` (`ReactNode`, `FormEvent`). For `EventListener`, drop the unnecessary cast. For `no-empty`, add an explanatory comment inside the block (ESLint treats a commented block as non-empty). The master-plan task named only `no-unused-vars`, but the lint gate cannot pass with the other 10 present, so all 75 were cleared.

## D-2026-10-10-03 — `1.1` failing test: test was wrong, not the code
**Context:** `tests/integration/product-intelligence-route.test.ts:314` expected segment `'active'` but got `['inactive','at_risk']`.
**Decision:** The **test** was wrong. `lib/customers/segmentation.ts` defines `activeWindowDays: 90` and correctly classifies a last purchase older than 90 days as `inactive`/`at_risk`. The test hard-coded order dates in July 2026, so it silently aged out of the active window as wall-clock time advanced (today = 2026-10-10). Fixed the test to compute purchase dates relative to `Date.now()`. Code was correct and unchanged.

## D-2026-10-10-02 — Branching
**Context:** Rule 2 requires a `qotan-launch-prep` branch and that all pre-existing uncommitted work be committed first.
**Decision:** The pre-existing working tree was already committed on `master` in five logical commits (Whapi channel, AI agent loop, retrieval sub-intent, semantic/deps, audit doc). Created `qotan-launch-prep` from that clean state. All subsequent task commits land on `qotan-launch-prep`. No pushes, no history rewrites.

## D-2026-10-10-01 — Placeholder NGN prices
**Context:** Task 3.3 will seed subscription plans but real pricing is a business decision.
**Decision:** Use clearly-labelled placeholder NGN prices in the migration, flagged here and in the owner UI/comment so the operator can edit before launch. No live Paystack calls.
