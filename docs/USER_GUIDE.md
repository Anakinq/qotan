# QOTAN Setup and User Guide

**Last reviewed:** 8 December 2026
**Audience:** QOTAN business owners, team members, and the person operating the platform.

This guide explains how to set up QOTAN, use its business tools, configure AI and messaging, and prepare a deployment for customers. It reflects the current application and calls out features that still need work before a public launch.

## Contents

- [What QOTAN does](#what-qotan-does)
- [Set up a new business workspace](#set-up-a-new-business-workspace)
- [Use the dashboard](#use-the-dashboard)
- [Give QOTAN accurate business knowledge](#give-qotan-accurate-business-knowledge)
- [Use and pay for AI](#use-and-pay-for-ai)
- [Connect WhatsApp and other channels](#connect-whatsapp-and-other-channels)
- [Configure Paystack](#configure-paystack)
- [Deploy and operate QOTAN](#deploy-and-operate-qotan)
- [Troubleshooting](#troubleshooting)
- [Public launch checklist and known gaps](#public-launch-checklist-and-known-gaps)
- [More detailed references](#more-detailed-references)

## What QOTAN does

QOTAN is a multi-business workspace for managing a product catalog, stock, orders, customers, customer conversations, business information, and AI-assisted replies. A workspace belongs to a business. Users only see businesses they belong to; business owners and admins have more control than staff members.

The AI combines two things:

1. QOTAN's own business data and saved knowledge, which it can use to answer common questions without calling a paid model.
2. An optional external language model for broader questions and tool-assisted work. The model key is server-side and is configured by the platform operator.

Teaching QOTAN saves business facts to its knowledge store. It does not train or change the underlying model's weights. This is the practical way to update products, policies, prices, hours, and other business details without retraining a model.

## Set up a new business workspace

### If you are a business user

1. Open the QOTAN website and create an account at **Sign up**. Confirm your email if confirmation is enabled.
2. Sign in. Complete the business setup and choose the business shown in the workspace selector.
3. Open **Knowledge** and fill in business details, opening hours, delivery information, payment instructions, FAQs, and policies.
4. Open **Products** and add the products or services that customers ask about. Keep prices and stock current here; these structured records are the source of truth for product answers.
5. Open **Customers** and **Orders** to add or review records as needed.
6. Open **AI** to set the agent name, greeting, tone, and business-specific instructions. Owners and admins can teach QOTAN there; review and confirm each proposed knowledge change.
7. Open **Integrations** to connect a messaging channel. Send a test message and confirm it appears in **Conversations** before enabling customer-facing replies.
8. Review **Diagnostics**, **Settings**, and the launch checklist with the person operating your QOTAN deployment.

### If you are setting up the application

QOTAN uses Next.js, Supabase Auth and Postgres, and Vercel for deployment. Follow these steps for a local or new project:

1. Install the Node.js version listed in the repository README and install packages with `npm install`.
2. Copy `.env.example` to `.env.local`. Set the Supabase project URL and public key, the matching server-side Supabase URL, the server-only service-role key, and the app URL. Never commit `.env.local` or share the service-role key.
3. For a **new, empty Supabase project**, apply the canonical numbered migrations in order using the Supabase CLI or SQL Editor. Check the migration documentation first.
4. For the **existing QOTAN production project**, do not replay the numbered migration files or run `supabase db push` yet. The live project has no migration ledger; compare the live schema to the intended migration baseline and validate the difference on a separate staging database first.
5. Start the local app with `npm run dev`. Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` before proposing a deployment.
6. Connect the GitHub repository to Vercel and use a Preview deployment to verify environment variables and integrations before moving anything to Production.

The full database setup and production checklist are in [SUPABASE_SETUP.md](SUPABASE_SETUP.md) and [LAUNCH_GUIDE.md](LAUNCH_GUIDE.md).

### Platform owner access

Platform owner access is separate from being the owner of a business. First create and confirm the platform owner's user account. Then run the idempotent bootstrap command from an environment with the correct Supabase URL and server-only service-role key:

~~~sh
npm run bootstrap:owner -- owner@example.com
~~~

Only platform admins can access the `/owner/*` area. Never run this against the wrong Supabase project. See [ADMIN_GUIDE.md](ADMIN_GUIDE.md).

## Use the dashboard

The workspace menu contains these areas:

| Area | What to do there |
|---|---|
| **Home** | Review the command center and jump to common business tasks. |
| **Conversations** | Read inbound customer messages, reply manually, or take over a conversation from AI. When ready, use **Hand back to AI**. |
| **Orders** | Review orders and order status. Verify every amount, item, and payment status before fulfilling an order. |
| **Customers** | Review customer records and their associated activity. Keep customer information accurate and private. |
| **Products** | Maintain the catalog and inventory. Correct a product record here when its name, price, or availability changes. |
| **Knowledge** | Edit business information, hours, delivery, payment instructions, FAQs, policies, and uploaded documents. Search the saved knowledge to check what QOTAN can retrieve. |
| **Marketing** | Prepare marketing content and review it before publishing or sending. Confirm the destination and audience before activating a campaign. |
| **Automations** | Configure and review rules, runs, and notifications. Start with a test business or non-customer workflow; inspect a run before relying on a rule. |
| **Analytics** | Review business activity and performance summaries. |
| **AI** | Chat with QOTAN, configure agent behavior, and practice owner teaching flows. |
| **Integrations** | Connect and manage channels. Verify, run a health check, and register the webhook before enabling a channel. |
| **Connectors** | Import or synchronize supported business data. Review mappings and imported records before using them for customer replies. |
| **Diagnostics** | Check AI configuration, connection tests, recent request outcomes, and latency. |
| **Settings** | Review workspace-level settings and team access. Grant only the access each person needs. |

Mobile navigation shows the main sections and puts the remaining sections under **More**.

## Give QOTAN accurate business knowledge

### Use the structured fields first

In **Knowledge**, fill out the relevant tabs:

- **Business info:** contact details, address, timezone, currency, and support contact.
- **Hours:** the correct opening schedule and closed days.
- **Delivery:** delivery availability, fees, zones, thresholds, and delivery notes.
- **Payment:** customer-facing payment instructions, plus the separate Paystack connection described below.
- **FAQs and Policies:** concise, approved answers about common questions, refunds, returns, cancellations, payment, privacy, and customer service.
- **Documents:** upload current business documents and confirm they finish processing successfully.
- **Search:** try representative questions to check what QOTAN finds.

Put exact product prices and stock in **Products**, not only in free-form notes. Put policies and non-catalog details in the matching Knowledge fields. This makes answers easier to retrieve and reduces contradictory information.

### Teach QOTAN in a conversation

Owners and admins can use the **AI** area to state a fact in ordinary language, for example: “We sell the 500 ml bottle for ₦3,000 and it is available in Lagos.” QOTAN may ask for missing details and will create a proposed knowledge change. Review the proposal and confirm it before treating the new fact as saved. If it is a product or price change, update the product record too.

Use this teaching flow for business knowledge, not customer personal information. Staff should ask an owner or admin to make knowledge changes. After saving a fact, ask QOTAN a test question and check the Knowledge search result.

### AI actions and human control

QOTAN can use a limited set of business tools. Some actions are presented as proposals and need an explicit confirmation. Check the proposed item, quantity, amount, and customer before confirming. If an answer is uncertain or a customer needs judgment, use **Take over** in Conversations and respond yourself.

## Use and pay for AI

### Current provider configuration

The application supports **OpenRouter**, **Gemini**, and **OpenAI** through server-side OpenAI-compatible adapters. The default chain is the selected `AI_PROVIDER` (currently OpenRouter), then Gemini, then OpenAI. QOTAN moves to the next provider on an API/provider error or an empty response; it does not call another model just because an answer is uncertain, refused, or unsatisfactory. That avoids bypassing refusals and multiplying costs. Having a key configured does not prove the provider can be reached, and it does not mean that the model is free.

To try OpenRouter's free route in a local environment or Vercel Preview, set these server-side variables:

~~~dotenv
AI_PROVIDER=openrouter
AI_FALLBACK_PROVIDERS=gemini,openai
OPENROUTER_API_KEY=your_openrouter_key
GEMINI_API_KEY=your_gemini_key
OPENAI_API_KEY=your_openai_key
OPENAI_MODEL=openrouter/free
GEMINI_MODEL=gemini-3.1-flash-lite
OPENAI_FALLBACK_MODEL=gpt-4o-mini
OPENAI_MAX_TOKENS=512
~~~

`OPENAI_MODEL` retains its historical name and is used for the selected OpenRouter or OpenAI primary. Gemini uses `GEMINI_MODEL`; when it is a fallback, its model defaults to `gemini-3.1-flash-lite`. OpenAI fallback defaults to `gpt-4o-mini`. The actual successful provider and model appear in Diagnostics and are stored with usage records. Do not put provider keys in any `NEXT_PUBLIC_` variable. Keep billing alerts and quotas enabled where providers offer them. Gemini offers free API access for some models, but availability and limits can change; Google says content submitted on its free tier can be used to improve products. Do not send sensitive customer information through that tier. Review [Gemini's OpenAI-compatible API](https://ai.google.dev/gemini-api/docs/openai) and [current pricing and data-use terms](https://ai.google.dev/gemini-api/docs/pricing) before choosing a tier. OpenRouter free models also have changing availability and usage limits; review its [current free-model limits](https://openrouter.ai/collections/free-models/) before launch.

Google currently offers free Gemini API usage for some models, but its pricing page states that free-tier content may be used to improve its products. QOTAN handles customer conversations, so do not route real customer data to a free tier until you have reviewed the provider's data terms, configured customer disclosures, and decided that the terms meet your privacy requirements. See [Gemini API pricing and data-use notes](https://ai.google.dev/gemini-api/docs/pricing).

Running an open model on your own computer avoids per-token provider charges while that computer is doing the inference, but it still uses hardware, electricity, and maintenance. QOTAN does not currently include an Ollama/local-model provider. A public Vercel app also cannot reach your laptop's localhost safely; self-hosting would require a secured, reliably online model server and a provider adapter.

### Check the AI connection

1. Configure the provider and model in the environment used by the deployment you are checking. For a low-cost connection test, choose a free model first.
2. In the business workspace, open **Diagnostics** and select **Test AI Connection**. This sends a real small request to the configured provider and may use its quota or incur a charge if the configured model is paid.
3. Confirm that the result says the provider is reachable, the provider/model are the expected ones, and there are no configuration safety errors.
4. Open **AI**, ask a known question about your business, and check that the answer matches saved data. Try an unknown question too; confirm it does not invent a price or policy.
5. In **Conversations**, send a test customer question through a connected channel. Confirm that the reply is recorded, a human can take over, and handing it back restores AI handling.

The AI-focused automated suite checks provider mapping, settings validation, tool flow, deterministic answers, retrieval/teaching, action confirmation, rate limiting, and channel handoff. Those tests use test doubles for provider calls. A passing test suite does not prove a real model key, provider network, Vercel environment, or WhatsApp account is connected.

## Connect WhatsApp and other channels

### Shared channel workflow

1. Set `NEXT_PUBLIC_APP_URL` to the public HTTPS domain before registering any webhook.
2. In **Integrations**, add the channel and choose a clear display name.
3. Store the provider credentials in the channel form. QOTAN stores channel secrets in Supabase Vault; never put them in a support message, ordinary Knowledge field, or GitHub file.
4. Enter the provider account identifier if requested, then use **Verify**.
5. Run **Health check**. Review the channel's status and the last error if it is not healthy.
6. Use **Register webhook** and copy the exact URL shown by QOTAN. The URL includes the business identifier and must be used as returned.
7. Configure the provider's webhook and event subscriptions, then send a test message. Confirm inbound delivery, the AI or human reply, outbound delivery, and handover before enabling the channel for customers.

Owners and admins manage channel secrets and enable/disable switches. Inbound and outbound delivery can be turned on or off separately.

### WhatsApp with Meta Cloud API

You need a Meta Developer app with WhatsApp enabled, a WhatsApp Business Account, an approved phone number, the phone-number ID, and a server access token with the required WhatsApp messaging permissions. Meta may require business verification and app review. Use approved message templates where Meta requires them for business-initiated conversations. QOTAN's current Meta sender supports text messages; do not assume that media, interactive messages, or templates are supported by this app.

Store the Meta webhook verify token and Meta App Secret in their separate fields under channel credentials. QOTAN uses the verify token for Meta's GET challenge and the App Secret for POST signature validation; a missing App Secret or invalid signature is rejected. Apply migration `042_whatsapp_meta_app_secret.sql` before deploying this change. Before enabling public traffic, complete the Meta dashboard handshake and test signed webhook delivery with a development number and test recipients.

For a local development test, expose the local server over HTTPS with a temporary tunnel and use only a Meta development number and test recipients. Replace the webhook URL with the permanent production-domain URL before going live. More background is in [CHANNEL_SETUP.md](CHANNEL_SETUP.md).

### Whapi and Telegram

- **Whapi:** create an active Whapi instance, use its API token as the outbound credential, and configure the returned QOTAN webhook URL in the Whapi dashboard. Verify and test both directions. This is an alternative third-party WhatsApp provider; review its fees, data handling, and WhatsApp policy implications separately.
- **Telegram:** create a bot through BotFather, save its bot token as the outbound credential, and use QOTAN's **Register webhook** action. Send a message to the bot and verify it appears in Conversations.

Do not enable any channel until the health check and a real test message succeed. Provider outages, quotas, message policies, and fees are separate from QOTAN.

## Configure Paystack

QOTAN has two distinct Paystack uses:

1. **A business's customer payment links:** In **Knowledge → Payment → Online payments (Paystack)**, an owner/admin can store that business's secret key. Use an `sk_test_...` key for testing. QOTAN stores it in Supabase Vault and does not show it again after saving. Verify the key and test a payment link in a test workspace before using a live key.
2. **QOTAN subscription checkout:** the platform operator configures `PAYSTACK_MODE=test` and the server-only `PAYSTACK_SECRET_KEY` in Vercel's test/Preview environment. If available, configure `PAYSTACK_WEBHOOK_SECRET` too. Register the platform webhook at `/api/webhooks/paystack-platform`. Keep the business's key and QOTAN's platform key separate.

Never put secret keys in Knowledge payment instructions. Use only test mode until a test checkout, amount verification, duplicate webhook, delayed webhook, and failure case have all been checked. Current platform checkout buys one billing period at a time; automatic recurring renewal and customer-facing plan management are not complete.

## Deploy and operate QOTAN

### Environment values

At minimum, configure the following in the correct Vercel environment. Preview and Production values are separate, so verify both deliberately.

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_APP_URL` | Public QOTAN URL used for absolute links and webhook registration. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase URL used by browser-facing Supabase clients. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public Supabase key; access is still governed by RLS. |
| `SUPABASE_URL` | Matching Supabase URL for server-side clients. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key. Never expose or commit it. |
| `AI_PROVIDER` | Primary provider: `openrouter`, `gemini`, or `openai`. |
| `AI_FALLBACK_PROVIDERS` | Comma-separated backups (default `gemini,openai` after the primary, with duplicates removed). |
| `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` | Server-side provider keys. Add each key for a provider that should be available in the chain. |
| `OPENAI_MODEL` | Primary OpenRouter/OpenAI model. Use a vendor-prefixed ID for OpenRouter and a plain model name for OpenAI. |
| `GEMINI_MODEL` | Primary Gemini model (default `gemini-3.1-flash-lite`). |
| `OPENAI_FALLBACK_MODEL`, `GEMINI_FALLBACK_MODEL`, `OPENROUTER_FALLBACK_MODEL` | Optional model overrides when that provider is used as a fallback. |
| The five `CRON_*_SECRET` values | Protect scheduled routes. Set each matching value in Supabase Vault; Supabase Cron sends it in `x-qotan-cron-secret`. |
| `PAYSTACK_MODE`, `PAYSTACK_SECRET_KEY` | Platform billing mode and server-only Paystack key. Keep test and live deployments separate. |

Never paste secrets into chat, issue comments, logs, or GitHub. `.env.local` is local-only and must stay untracked.

### Scheduled work and the Vercel plan

Supabase Cron runs channel work every two minutes, automations every five minutes, marketing every fifteen minutes, a daily audit cleanup, and an hourly briefing. The schedules are declared in `supabase/migrations/039_supabase_cron.sql`; configure the required Supabase Vault entries before applying it. Vercel Cron is not used. Moving schedules off Vercel does not change Vercel Hobby's other plan restrictions; verify that the hosting plan is eligible for the intended use. See the [Vercel cron limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) and [Hobby plan terms](https://vercel.com/docs/plans/hobby).

### Platform owner daily checks

- Check `/api/health` and Vercel deployment status after a release.
- Review **Diagnostics** for AI failures, slow requests, and provider/model mismatch.
- Review channel health, last webhook time, last outbound time, and queued failures.
- Review automation runs and approval status before trusting a new rule.
- Confirm Supabase backups and practice a restore on staging.
- Keep operating-system dependencies, provider policies, Meta permissions, and Paystack settings current.

## Troubleshooting

### AI does not respond or answers do not match

1. Select the correct business at the top of the dashboard.
2. Check that the AI agent is enabled in **AI** settings.
3. In **Diagnostics**, confirm the selected provider/model and matching key are present; then run the connection test.
4. If the connection test fails, check the Vercel environment selected for the deployment, redeploy after changing variables, and review provider quota and logs. Do not share the key while asking for help.
5. Check the relevant product record or Knowledge tab. For a fact taught conversationally, confirm the owner/admin approved its proposal.
6. If uncertain, take over the customer conversation and answer manually until the issue is fixed.

### Channel message is missing

Check that the URL copied into the provider includes the business identifier, the endpoint is HTTPS, webhook events are subscribed, the channel is enabled, the correct inbound credential is stored, and the phone number/account ID matches. Review the QOTAN channel's last webhook and health-check time.

### Paystack reports an error

Confirm whether you are testing the business payment-link connection or QOTAN's platform subscription checkout. Use a test secret in test mode and a live secret only in a deliberate live deployment. Keep the two secrets separate; verify the amount, currency, transaction status, callback URL, and webhook signature.

### Signup and reset emails do not arrive

Check Supabase Auth redirect URLs, allowed origins, email confirmation settings, SMTP sender setup, and the current Auth rate limits. Test a password reset with a dedicated test account.

## Public launch checklist and known gaps

The current branch has strong automated coverage, but that is not the same as a fully verified production launch. As of 8 December 2026, the following still need attention:

- **AI provider:** the AI-focused automated tests pass, but a real OpenRouter model request from this environment did not return a model response. The local model setting is a paid OpenRouter model, not a free one. Verify the actual Vercel Preview provider and model in Diagnostics before enabling automatic customer replies.
- **Meta WhatsApp:** apply migration `042_whatsapp_meta_app_secret.sql`, then validate the Meta dashboard handshake, signed inbound events, and outbound replies with Meta test numbers before production use.
- **Vercel:** the GitHub Vercel status for the current PR is failing. The configured schedules exceed Hobby limits, and a commercial production app cannot use Hobby under Vercel's published terms. Resolve the plan/scheduler and get a successful Preview/production build before merging.
- **Supabase migration history:** the live project is active and its 57 public tables have RLS enabled, but there is no migration ledger. Reconcile the live schema with migrations on staging before any production migration push.
- **Auth and privacy:** enable leaked-password protection, finish production SMTP, CAPTCHA and MFA settings as appropriate, publish privacy/terms and customer-data retention/deletion instructions, and provide a support contact.
- **Operations:** review the remaining Supabase security/performance warnings and recent Auth/Postgres errors, set up monitoring, confirm backups, and run a restore drill.
- **Billing:** finish and test Paystack in test mode. Add a supported renewal/cancellation and plan-management flow before promising automatic subscription renewal.
- **End-to-end checks:** test signup, password reset, business isolation, product lookup, order totals, customer handover, WhatsApp or alternate channel delivery, failed provider recovery, and role permissions using test accounts.

### Verification performed for this review

The AI-focused automated run completed with **249 tests passing and 32 skipped**. The skipped checks include live-provider or live-integration coverage, so the real provider response remains unverified. Supabase reported `ACTIVE_HEALTHY`; all 57 exposed `public` tables had RLS enabled. Its advisor/issue scan returned warnings, including disabled leaked-password protection, mutable search paths on two functions, `pg_trgm` in `public`, and missing covering indexes on foreign keys. These warnings and recent database/Auth errors are described in [MANUAL_TODO.md](../MANUAL_TODO.md); review them before scaling.

## More detailed references

- [README.md](../README.md) — overview and quick start.
- [SUPABASE_SETUP.md](SUPABASE_SETUP.md) — Supabase setup and schema guidance.
- [CHANNEL_SETUP.md](CHANNEL_SETUP.md) — provider-specific channel setup notes.
- [IMPROVEMENT_BACKLOG.md](IMPROVEMENT_BACKLOG.md) — prioritized launch blockers and product improvements.
- [LAUNCH_GUIDE.md](LAUNCH_GUIDE.md) — production deployment checklist.
- [SECURITY.md](SECURITY.md) — tenant isolation and security design.
- [ADMIN_GUIDE.md](ADMIN_GUIDE.md) — platform-owner setup and tools.
- [MANUAL_TODO.md](../MANUAL_TODO.md) — live launch blockers and human-only steps.
