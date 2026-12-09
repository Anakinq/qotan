# Qotan

Qotan is a multi-tenant SaaS platform for small businesses to manage products, orders, customers, channels, and AI-assisted customer conversations. It includes per-business isolation, platform-owner controls, and channel integrations.

- Status: Launch prep (Phase 2 docs underway)  
- Version: 0.1.0  
- Last updated: 2026-10-11  
- Branch: `qotan-launch-prep`  

## Quick start

### Prerequisites
- Node.js v24.13.0 (matches runtime; runs TypeScript natively with Next 16)
- npm
- Supabase account (project with URL, anon key, service-role key)

### Setup
1. Install dependencies: `npm install`
2. Create `.env.local` from `.env.example` and fill values:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `NEXT_PUBLIC_APP_URL`
   - AI (optional): `AI_PROVIDER` (`openrouter` default), provider key(s), `AI_FALLBACK_PROVIDERS` (`gemini,openai` by default), and provider-specific models. Gemini setup and free-tier privacy notes are in `docs/USER_GUIDE.md`.
   - Cron secrets (optional for local): `CRON_CHANNELS_SECRET`, `CRON_AUTOMATIONS_SECRET`, `CRON_MARKETING_SECRET`, `CRON_AUDIT_CLEANUP_SECRET`
3. Apply migrations (001–023+) via Supabase SQL Editor or CLI: all migrations live in `supabase/migrations/`.
4. Run dev: `npm run dev` (http://localhost:3000)

### Quality gates
```bash
npm run typecheck  # TypeScript
npm run lint       # ESLint --max-warnings=0
npm test          # Vitest (1624 passed / 61 skipped)
npm run build      # Production build
```

## Architecture

- **Framework**: Next.js 16.3.0, React 19, TypeScript 5.7.3, Tailwind CSS 4
- **Auth/DB**: Supabase (Auth + Postgres + RLS). Multi-layer tenant isolation (code + DB RLS).
- **AI**: Pluggable provider factory (`openai`, `openrouter`, `gemini`) using OpenAI-compatible APIs; the gateway fails over through the configured provider chain and safety validation checks keys/models.
- **Channels**: Telegram, WhatsApp Meta Cloud API, Whapi; outbound queue + cron reconcile.
- **Platform owner**: Admin UI under `/owner/*` with metrics, businesses, users, audit, system, usage, subscriptions, teach, knowledge, conversations, automations.

## Key directories

- `app/` — App Router (routes, pages, API handlers)
- `components/` — UI + feature components (dashboard, inbox, integrations, owner UI)
- `lib/` — domain logic, auth/tenant, AI (config/factory/providers/safety/health), platform, channels, cron, validation, audit, etc.
- `supabase/migrations/` — schema + RLS/RPCs (001–023+; do not edit 001–023)
- `docs/` — setup, architecture, security, phase reports
- `scripts/bootstrap-platform-owner.ts` — bootstrap first platform owner (`npm run bootstrap:owner -- <email>`)

## Database model (high level)

Core: `profiles`, `businesses`, `business_members`, `audit_logs`, `platform_admins`, `platform_audit_logs`. Business core: `categories`, `products`, `inventory`, `inventory_movements`, `customers`, `orders`, `order_items`, `payments`. Channels/conversations/messages, AI (`ai_conversations`, `ai_messages`, `ai_request_logs`, `ai_knowledge_items`, etc.), automations/marketing, teach/briefings/subscriptions as defined by migrations 001–023+.

Client writes to money tables (`orders`, `order_items`, `payments`, `inventory`, `inventory_movements`) are blocked by RLS; mutations go through SECURITY DEFINER RPCs. Tenant isolation enforced by RLS + membership checks.

## Environment

See `.env.example` for the canonical variables. Notable:
- Canonical app keys: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- AI: `AI_PROVIDER` (default `openrouter`), `AI_FALLBACK_PROVIDERS` (default `gemini,openai`), `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENAI_MODEL`, `GEMINI_MODEL`, `OPENAI_FALLBACK_MODEL`, `GEMINI_FALLBACK_MODEL`, plus shared temperature/token/timeout/retry/history limits
- Cron (five route secrets; Supabase Cron sends each in `x-qotan-cron-secret`): `CRON_CHANNELS_SECRET`, `CRON_AUTOMATIONS_SECRET`, `CRON_MARKETING_SECRET`, `CRON_AUDIT_CLEANUP_SECRET`, `CRON_BRIEFING_SECRET`

Channel/webhook secrets are stored per-business in Supabase Vault; do not commit secrets. The AI diagnostics panel surfaces safety issues.

## Platform owner

Bootstrap: `npm run bootstrap:owner -- owner@example.com` (uses service role; safe, idempotent). Owner area at `/owner/*`; platform audit logged. First owner setup is documented in `MANUAL_TODO.md`.

## Testing

- Unit/integration tests via Vitest. Many tests use mocks (no live external calls).  
- Live DB tests skip unless `SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`, `SUPABASE_TEST_SERVICE_ROLE` are set.

## Security

- Proxy + route protection + RLS
- Security headers via `next.config.mjs`
- Secrets in Vault; `.env*` never logged/committed
- Cron routes validate per-route secret (`x-qotan-cron-secret` or `Authorization: Bearer`)
- AI config validated (`lib/ai/safety.ts`)

## Docs

- `docs/USER_GUIDE.md` — complete business-user, AI, channel, payment, and deployment guide
- `docs/IMPROVEMENT_BACKLOG.md` — prioritized public-launch blockers and product improvements
- `docs/SUPABASE_SETUP.md` — setup guide
- `docs/ARCHITECTURE.md` — system design
- `docs/SECURITY.md` — security model
- `docs/PHASE15_IMPLEMENTATION_REPORT.md`, `docs/PHASE19_STAGE1_REPORT.md`, `docs/PHASE19_STAGE2_REPORT.md`, `docs/PHASE2_COMPLETE.md` — phase reports

## License

MIT
