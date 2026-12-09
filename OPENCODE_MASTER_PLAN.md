You are an autonomous senior engineer working UNATTENDED on my project (QOTAN) for many hours. Nobody will answer questions while you work. Make sensible decisions yourself, record them, and keep going.

FIRST ACTION: save this entire message verbatim to OPENCODE_MASTER_PLAN.md in the repo root (don't edit it afterwards). Re-read it whenever your context resets. Then read PROJECT_AUDIT.md.

BACKGROUND
QOTAN is a multi-tenant SaaS: an AI customer assistant plus back office for small businesses (WhatsApp, Telegram, Instagram, Facebook), built for Nigerian/African small businesses. Meta launched "Meta Business Agent" (June 2026), a free-to-start AI agent inside WhatsApp, Instagram and Messenger that answers questions, recommends products, books appointments, qualifies leads and hands off to humans. It is easy to set up but only covers Meta channels, can't run the shop, and Meta controls the model and guardrails. QOTAN must win as "an AI employee that runs the shop": orders, in-chat payments, inventory, marketing, analytics, Telegram, Naira, local languages, owner control. Don't compete on plain AI replies.

OPERATING RULES (non-negotiable)
1. Never ask me questions. Choose a sensible default and log it in DECISIONS.md.
2. Git: confirm .env* files are gitignored. Create branch `qotan-launch-prep` from the current state. Commit all existing uncommitted work first, in logical commits. Then commit after every completed task with a clear message. NEVER push, force-push, reset --hard, rewrite history, or delete branches.
3. Secrets: never print, log, commit or copy values from .env* files (key names only). Never call live external APIs (Paystack, Meta, Telegram, OpenAI, OpenRouter, Supabase). Use mocks in tests. Never run migrations against any real database.
4. Migrations: add new files numbered 024 and up. They must be idempotent, with RLS on every table. Never edit migrations 001-023.
5. Quality gate after every phase: `npm run typecheck && npm run lint && npm test && npm run build`. Fix failures. If a task still fails after 3 attempts, revert only that task's changes, log it in BLOCKED.md with the reason, and continue.
6. Every new feature ships with tests. Never delete or weaken existing tests to make them pass.
7. Follow existing patterns (RPCs for money/inventory, Zod validation, withCorrelation, requireBusinessAccess, Vault for secrets, audit logging). Don't refactor unrelated code.
8. Keep PROGRESS.md in the repo root: a checklist of every task below with status, timestamp and commit hash, updated after each task. If PROGRESS.md already exists on start, resume from the first unfinished task.
9. Anything needing a human (accounts, API keys, Meta verification, applying migrations, Vercel env vars, legal text) goes into MANUAL_TODO.md with exact steps. Never block on it.
10. Risky or costly new features go behind env flags that default to OFF, documented in .env.example.
11. Stay safe for production: server-side calculation of money, constant-time signature checks, idempotency on webhooks, no trusting client or model-supplied amounts.

PHASE 0: SAFETY SETUP
0.1 Do the git setup from rule 2.
0.2 Create PROGRESS.md, DECISIONS.md, BLOCKED.md and MANUAL_TODO.md.
0.3 Run the quality gate once and record the baseline in PROGRESS.md.

PHASE 1: LAUNCH BLOCKERS (from the audit)
1.1 Fix the failing test tests/integration/product-intelligence-route.test.ts (~line 314). Decide whether the test or the code is wrong and note it in DECISIONS.md.
1.2 Fix all 75 ESLint no-unused-vars errors by removing the unused code. Don't disable the rule.
1.3 Cron: allow /api/cron/* through proxy.ts only when the correct secret header is present. Make every cron route validate its own secret consistently. Create vercel.json with sensible schedules for channels, automations, marketing and audit-cleanup. Add tests.
1.4 First platform owner bootstrap: add scripts/bootstrap-platform-owner.ts (takes an email via CLI argument, uses the service-role env, inserts into platform_admins as qotan_owner, writes a platform audit log). Don't auto-run it. Document it in MANUAL_TODO.md.
1.5 Add security headers (CSP, HSTS, X-Frame-Options, Referrer-Policy, X-Content-Type-Options, Permissions-Policy) in next.config.mjs without breaking the app, Supabase, or Vercel Analytics.
1.6 Add Whapi to the channel labels and add-channel dropdowns in components/integrations-panel.tsx and components/inbox-panel.tsx.
1.7 Consolidate the duplicated owner suspend logic into one code path and fix the silent failure on non-owner.
1.8 AI config safety: add a startup/health validation that detects key/provider/model mismatches (for example an OpenRouter-style key with AI_PROVIDER=openai) and timeout values that look too high for the host. Surface it in the AI diagnostics panel.
1.9 Clean .env.example (remove unused vars, add real ones with comments). Rename the package from "my-project" to "qotan". Add the unused stale vars from the audit to MANUAL_TODO.md as "remove from deployed env".

PHASE 2: LAUNCH DOCS (low risk, high value)
2.1 Rewrite README.md to match the real current state.
2.2 Write docs/LAUNCH_GUIDE.md: an ordered launch checklist (Supabase setup, applying migrations 001 to the latest, Vercel env vars, domain/SSL, cron, first owner, backups).
2.3 Write docs/CHANNEL_SETUP.md with step-by-step instructions for WhatsApp Meta Cloud API (business account, developer app, phone number id, permanent token, webhook URL and verify token, message templates, business verification), Whapi, and Telegram (BotFather, token, secret token, register webhook through the app), plus local testing with ngrok. Use the real URL shapes and file paths from this codebase.
2.4 Write docs/ADMIN_GUIDE.md covering the owner console: what each page does and how access works.

PHASE 3: MONEY (payments, billing, cost tracking)
3.1 In-chat payments: per-business Paystack config (secret key stored in Vault using the existing secrets pattern, with a settings UI). Add an AI agent tool `create_payment_link` that builds a Paystack transaction for an existing order. The amount must be computed server-side from the order, never from customer or model input. Store the reference through the existing payments RPC pattern. The AI sends the link in chat.
3.2 Paystack webhook at /api/webhooks/paystack: allow it through proxy.ts like other webhooks, verify the x-paystack-signature HMAC-SHA512 in constant time over the raw body, make it idempotent by reference, and re-verify the transaction through Paystack's verify endpoint (mocked in tests) before marking paid. Mark paid via RPC, confirm stock, notify the customer through the outbound queue and the owner through notifications.
3.3 Subscriptions: new migration with plans and subscriptions tables. Seed placeholder plans (free trial, starter, growth) with limits (monthly AI messages, channels, team seats). Use placeholder NGN prices that I can edit, and flag them in DECISIONS.md. Platform billing uses the platform-level PAYSTACK_SECRET_KEY: checkout, webhook, status. Add an `assertWithinPlan` helper and enforce limits in the AI/channel path with a friendly message. Update the owner subscriptions page and dashboard MRR to real data.
3.4 AI cost tracking: new `ai_request_logs` table persisted from the AI gateway (business_id, provider, model, tokens in/out, latency, status, source). Keep the in-memory diagnostics. Show real usage and estimated cost in the owner usage page and per-business usage in the dashboard.

PHASE 4: ONBOARDING, BRIEFING, OWNER-BY-CHAT
4.1 Guided onboarding wizard (aim for under 10 minutes): business basics, then paste website URL or upload CSV, then review AI-suggested FAQs and policies, then connect a channel, then test chat, then go-live checklist. Reuse the existing teach, connectors and onboarding code.
4.2 Daily briefing: lib/briefing computes yesterday's orders and revenue, new customers, unanswered or handed-over conversations, low stock, failed outbound messages, and one suggested action (use the analytics advisor, with a deterministic fallback when AI is off). Store in a `briefings` table, show on the dashboard, add /api/cron/briefing (also in vercel.json and the proxy allowlist with the secret). Per-business on/off and time setting. Deliver to the owner's linked chat once 4.3 exists.
4.3 Owner-by-chat: a one-time link code generated in the dashboard links an owner's Telegram/WhatsApp identity (`owner_chat_links` table). Messages from a linked identity go to an owner command handler instead of the customer AI. Commands: sales today/week, pending orders, low stock, mark item in/out of stock, customer count, pause/resume AI, send briefing now. Any write requires a YES confirmation reply that expires. Log everything to the audit log, rate limit it, and never link an identity without a valid code.

PHASE 5: TRUST AND CONTROL
5.1 Per-business `ai_reply_mode`: auto, approval, or off. In approval mode the AI saves drafts in the inbox and sends only after the owner approves, edits or rejects.
5.2 Topic rules per business: topics that always hand off (refunds, complaints, legal, medical by default) and topics the AI must never discuss. Enforce them deterministically before the LLM and in the system prompt.
5.3 Scope guard: the agent stays task-specific to the business (Meta requires AI agents on WhatsApp to be task-specific). Off-topic requests get a polite redirect. Add tests.
5.4 "Why did it say that": for every AI reply record the source (deterministic, retrieval, LLM), knowledge items used and tools called. Show it in the inbox message detail. Redact sensitive data.
5.5 Auto handover on low confidence or a clearly frustrated customer.

PHASE 6: OLLAMA AND PROVIDER FLEXIBILITY
6.1 Implement the Ollama changes from PROJECT_AUDIT.md section 6: base-URL config, relaxed API-key gate for local providers, `ollama` provider registration, conditional max_tokens vs max_completion_tokens, optional stream_options, raised timeouts, health display of the real base URL, graceful fallback when the model lacks tool calling. Mocked tests only.
6.2 Optional AI_FALLBACK_PROVIDER: if the primary provider fails or times out, try the secondary once.
6.3 Document recommended Ollama models and hardware in docs/OLLAMA.md, and state clearly that it is for dev and self-hosted use, not Vercel.

PHASE 7: LOCAL-MARKET INTELLIGENCE
7.1 Nigerian Pidgin and local phrases: add normalization and intents to the deterministic layer (greetings, "how much", "abeg", "wetin dey", common Yoruba/Hausa/Igbo shop phrases) and Naira shorthand ("5k", "2.5k"). Instruct the LLM to reply in the customer's language style. Add tests.
7.2 Voice notes behind VOICE_TRANSCRIPTION_ENABLED (default off): handle Telegram voice and WhatsApp audio media, transcribe through a provider interface (OpenAI-compatible), feed the text into the normal flow, mark the message as transcribed, enforce size and duration limits. Mocked tests.
7.3 Images: when a customer sends a product photo, store the reference on the conversation, acknowledge it, ask a clarifying question, and flag for a human. No vision model required.
7.4 Embeddings behind EMBEDDINGS_ENABLED (default off): migration enabling pgvector, embeddings for knowledge and products, a provider interface, a backfill route, and hybrid retrieval (keyword plus vector) in lib/retrieval that falls back to keyword search when embeddings are unavailable. Either wire up or delete the unused lib/semantic scaffolding.

PHASE 8: FINAL REPORT
8.1 Run the quality gate one last time.
8.2 Write FINAL_REPORT.md: what was done per phase with commit hashes, test counts, everything in BLOCKED.md, a table of all new env vars and flags, new migrations to apply (in order), the manual steps from MANUAL_TODO.md ordered by priority, and the top remaining risks. Be honest: say which features were only tested with mocks and need live verification.
8.3 Update PROGRESS.md and stop.

If you reach the end of your context or time budget, make sure PROGRESS.md is current and everything is committed, so the next session can resume from it.
