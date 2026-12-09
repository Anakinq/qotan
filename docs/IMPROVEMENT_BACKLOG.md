# QOTAN Improvement Backlog

This list is a practical plan for making QOTAN safer to operate, easier for small businesses to set up, and more reliable for customers. It separates public-launch requirements from improvements that can follow after a controlled pilot. Recheck live provider, Supabase, Vercel, Meta, and Paystack settings immediately before launch; repository checks cannot prove external accounts are configured correctly.

## P0 — Complete before public customer use

| Work | Why it matters | Completion evidence |
|---|---|---|
| Get a successful Vercel Preview and Production build, then resolve the current PR checks. | A pushed commit is not a working deployment. The last reviewed Vercel check on this branch failed. | GitHub/Vercel reports successful checks for the final commit; deployed health endpoint and sign-in work. |
| Choose a Vercel plan or external scheduler that supports QOTAN's frequent channel, automation, marketing, and briefing jobs. | The configured schedules run more often than Vercel Hobby permits; channels and automations can silently become stale if cron does not run. | Each scheduled route runs on schedule in Preview, with an alert on missed/failed runs. |
| Add provider keys in Vercel and verify the real AI chain using Diagnostics. | Unit tests cannot validate account access, model availability, quota, or Gemini tool-call behavior. | A Preview test succeeds on the primary, and a controlled outage/invalid model test succeeds on Gemini and then OpenAI; diagnostics show the actual provider/model. |
| Decide whether free-tier Gemini may receive customer conversations. | Google's Gemini API pricing page says free-tier content can be used to improve products; paid-tier content is not used for that purpose. Free quotas and model availability also change. | Choose a data policy and provider tier, reflect it in privacy terms, and use synthetic data for tests. [Gemini pricing and data-use details](https://ai.google.dev/gemini-api/docs/pricing). |
| Fix WhatsApp Meta webhook credential separation and test inbound/outbound in Meta's test environment. | QOTAN's current channel setup documentation identifies the shared verify-token/App-Secret limitation. Signature verification must use the Meta App Secret. | Separate values are stored; webhook verification, signature rejection, inbound message, and reply all pass with a test number. |
| Reconcile live Supabase schema history on a staging copy before applying a migration. | The existing project has no migration ledger; blindly replaying migrations could change production data or fail partway through. | Staging schema diff is reviewed, migrations are tracked, backup restore is rehearsed, and the approved sequence succeeds on staging. |
| Finish Paystack test checkout and webhook validation before accepting subscriptions. | A successful redirect alone does not prove payment status, amount, duplicate events, or renewal handling are correct. | Test success/failure, delayed and duplicate webhooks, amount/currency checks, cancellation, and plan access are verified. Do not promise automatic renewal until it exists. |
| Finish production account protection and customer-facing legal/support basics. | Public signup needs reliable email delivery, abuse controls, clear data handling, and a way for customers to get help. | Confirm/reset emails, leaked-password protection, CAPTCHA/MFA decision, privacy/terms, retention/deletion route, and support contact are live. |
| Run a small end-to-end pilot with real business workflows but test/synthetic customer data first. | Integration boundaries can fail even when individual routes pass. | Test signup, tenant isolation, catalog updates, business teaching proposals, order totals, human handover, AI recovery, roles, and channel delivery; record outcomes and rollback steps. |

## P1 — High-value improvements for the first release

| Work | Benefit | Suggested first step |
|---|---|---|
| Build a small AI evaluation set from common shop questions and known correct answers. | Detects regressions in product facts, prices, delivery, policies, tool use, and teaching without relying on anecdotes. | Start with 30–50 consented or synthetic examples; score factuality, correct tool actions, refusal/handover, and latency for each provider. |
| Add provider budgets, per-provider usage dashboards, and alerts. | The OpenAI final fallback is paid; retries and multiple agent/tool turns can increase spend. | Set hard daily/monthly caps with the providers and alert on sudden request/token growth. |
| Make free/paid model selection a business-level policy with a visible fallback disclosure. | Lets the platform operator choose cost, privacy, reliability, and data residency deliberately instead of promising “free AI.” | Expose provider policy to the platform owner only; keep credentials global and secret. |
| Move rate limiting and operational locks to shared persistent storage. | In-memory limits and state can reset between serverless instances, allowing uneven protection or duplicate scheduled work. | Use a shared database/Redis-backed limiter and idempotency keys for scheduled tasks and payment events. |
| Add alerting for failed webhooks, AI provider fallback, cron delay, payment reconciliation, and queue age. | Finds customer-impacting failures before a customer reports them. | Define a short alert playbook with one owner and a safe retry/recovery action per alert. |
| Finish billing lifecycle tools. | Customers need to see their plan, next billing date, invoices, cancellation, and access state. | Add a clear subscription page and tested cancellation/refund/support process before enabling recurring billing. |
| Review Supabase advisor warnings and database/Auth errors. | RLS is enabled on the reviewed public tables, but that alone does not settle function hardening, indexes, extension placement, or Auth settings. | Apply fixes on staging, measure query plans, then promote with a reviewed migration. |
| Improve workspace onboarding. | New businesses should not have to “train an AI from zero” or guess which fields matter. | Add a guided catalog/import flow, business profile checklist, example FAQs/policies, and a final AI preview using the business's saved facts. |
| Add data export/deletion and retention controls. | Business owners need a clear way to manage customer records and conversation history. | Document retention rules; provide owner export and deletion workflows with audit records and backup-expiry expectations. |

## P2 — Product and cost experiments

- Prototype optional local/self-hosted inference for low-sensitivity tasks. This is not automatically free: it needs dependable compute, maintenance, security updates, monitoring, and enough capacity for peak usage. Keep it as an opt-in provider after a quality and cost comparison.
- Add product-catalog import from CSV and supported commerce systems, with a review step before imported prices or inventory become active.
- Add multilingual response-quality evaluation for the markets QOTAN serves, including local currency formatting and common regional phrasing.
- Add accessibility checks and keyboard/screen-reader review across onboarding, inbox, catalog editing, and billing.
- Add customer-visible service status, release notes, and a maintenance/incident communication process.
- Add controlled feature flags for new automations, AI tools, and channel integrations so changes can be rolled out to a pilot group before everyone.

## What the Gemini fallback does and does not do

The AI chain is `AI_PROVIDER` → Gemini → OpenAI by default, with duplicates removed and the fallback order configurable through `AI_FALLBACK_PROVIDERS`. It moves on after a provider/API failure or an empty model response. It does not infer that a fluent answer is wrong or that the model is unsure; those cases need evaluation, a better prompt/data source, or human handover. Keys are server-only. OpenAI-compatible Gemini chat completions and function calling are documented by Google in the [Gemini compatibility guide](https://ai.google.dev/gemini-api/docs/openai).

## Launch decision

Treat QOTAN as ready for a **controlled pilot** only after every P0 item has evidence. Treat it as ready for **general public signup** only after the pilot is clean, the production plan and privacy terms are chosen, provider quotas and spend alerts are set, and someone is assigned to monitor incidents and customer support.
