# QOTAN — Decision Log

Autonomous decisions made while executing `OPENCODE_MASTER_PLAN.md`. Newest first.

---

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
