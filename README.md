# Qotan — Multi-Tenant SaaS Platform

A production-grade multi-tenant SaaS platform for small business management. Qotan provides businesses with tools for product catalog management, customer relationships, order processing, and team collaboration.

**Status:** Phase 2 — Business Core (code complete; live Supabase verification pending)  
**Version:** 0.1.0  
**Last Updated:** 2026  

---

## 🚀 Quick Start

### Prerequisites
- Node.js 18+
- npm
- Supabase account

### 1. Clone & Install

```bash
git clone <repo>
cd qotan
npm install
```

### 2. Setup Supabase

Follow [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) to:
- Create Supabase project
- Apply database migrations (001–004)
- Configure environment variables

### 3. Local Development

```bash
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000)

### 4. Quality Gates

```bash
npm run typecheck  # TypeScript validation
npm run lint       # ESLint validation
npm test          # Vitest suite
npm run build     # Production build
```

---

## 📋 Project Status

### Phase 1.5: Foundation Repair ✅
- [x] Real Supabase authentication (signup, login, logout) with HttpOnly cookie sessions
- [x] Protected routes enforced in `proxy.ts` (Next 16 proxy convention) and route handlers
- [x] Business membership management (invite, roles, remove) with audit logging
- [x] Multi-layer tenant isolation (code + database RLS + tests)
- [x] `businesses.owner_id`, server-generated slugs, Vault-backed integration secrets
- [x] `/api/integrations` authenticated and scoped to the caller's business
- [x] Honest dashboard: real foundation data, no mock metrics
- [x] Security documentation


### Phase 2: Business Core (Complete)
- [x] Migration `004_business_core.sql`: categories, products, inventory + movements, customers, orders, order items, payments
- [x] Row Level Security on every new table; client writes to money tables (orders/order_items/payments/inventory) go through SECURITY DEFINER RPCs only
- [x] Stock discipline: confirmation deducts stock, cancellation restores it, negative stock is impossible
- [x] Server-side order totals; order items snapshot product name + unit price (historical pricing)
- [x] Customer dedup by normalized phone/email (409 with the existing profile, never a silent merge)
- [x] Tenant-isolated APIs for products, categories, inventory, customers, orders, and the business summary
- [x] Dashboard panels: Overview (real metrics + recent orders), Products, Orders, Customers
### Phase 3: Conversations & Reporting (Next)
- [ ] Conversations & messages (schema + APIs); products/orders/customers shipped in Phase 2
- [x] Dashboard backed by real product/order data (Phase 2)
- [x] Team management UI (Phase 1.5)
- [ ] Conversation/messaging interface
- [ ] Reporting & analytics

### Phase 4: Payments & Messaging (Planned)
- [ ] Paystack payment processing (webhooks re-added against `payments`/`orders`)
- [ ] WhatsApp Business integration (webhooks re-added against `conversations`/`messages`)
- [ ] AI assistant
- [ ] API keys & webhooks

---

## 📁 Project Structure

```
qotan/
├── app/                          # Next.js App Router
│   ├── api/                      # API endpoints
│   │   ├── auth/                 # Authentication routes
│   │   │   ├── login/route.ts
│   │   │   ├── signup/route.ts
│   │   │   └── logout/route.ts
│   │   ├── businesses/           # Business management routes
│   │   └── integrations/         # Third-party integrations
│   ├── auth/                     # Auth pages (login, signup)
│   ├── layout.tsx
│   ├── page.tsx                  # Dashboard (real foundation data)
│   └── globals.css
├── components/                   # React components
│   ├── qotan-dashboard.tsx       # Dashboard (real data)
│   ├── integrations-panel.tsx    # Integration settings
│   ├── auth/                     # Login/signup forms
│   └── ui/                       # shadcn/ui components
├── lib/                          # Utilities & hooks
│   ├── auth/
│   │   ├── client.ts             # Thin client auth helpers
│   │   ├── route-protection.ts   # Route protection utilities
│   │   └── tenant.ts             # Membership + business helpers
│   ├── types/database.ts         # Shared database types
│   ├── audit.ts                  # Audit log writer
│   ├── slug.ts                   # Slug generation
│   ├── validation/               # Zod schemas
│   └── utils.ts
├── proxy.ts                      # Request-level proxy (Next 16)
├── supabase/                     # Database migrations
│   └── migrations/
│       ├── 001_foundation_tables.sql
│       ├── 002_enhance_rls_and_audit.sql
│       └── 003_foundation_repair.sql
├── docs/                         # Documentation
│   ├── ARCHITECTURE.md           # System design
│   ├── SECURITY.md               # Security model
│   ├── SUPABASE_SETUP.md         # Supabase setup guide ⭐
│   └── PHASE3_UI_INTEGRATION.md  # Phase 3 guide
├── .env.example                  # Environment template
├── package.json
├── tsconfig.json
└── next.config.mjs
```

---

## 🔐 Authentication & Authorization

### How It Works

1. **Sign Up**: User creates account → Profile + Business + Membership created (slug auto-generated)
2. **Sign In**: User logs in → Session stored in HttpOnly cookies (never in localStorage)
3. **Protected Routes**: `proxy.ts` performs an optimistic auth check → Route handlers enforce real authorization
4. **Business Access**: Handler checks user is member of business → Enforces RLS policies

### Auth Endpoints

| Method | Route | Body | Returns |
|--------|-------|------|---------|
| POST | `/api/auth/signup` | email, password, fullName, businessName? | { user, business } |
| POST | `/api/auth/login` | email, password | { user } + HttpOnly cookie session |
| POST | `/api/auth/logout` | - | { ok } |

### Business Endpoints

| Method | Route | Returns |
|--------|-------|---------|
| GET | `/api/businesses` | List user's businesses |
| POST | `/api/businesses` | Create business |
| GET | `/api/businesses/[id]` | Get business details |
| PATCH | `/api/businesses/[id]` | Update business (owner) |
| GET | `/api/businesses/[id]/members` | List members |
| POST | `/api/businesses/[id]/members` | Invite member (owner/admin) |
| PATCH | `/api/businesses/[id]/members/[mid]` | Update role (owner) |
| DELETE | `/api/businesses/[id]/members/[mid]` | Remove member (owner) |

---

## 🛡️ Security Architecture

### Multi-Layer Protection

1. **Proxy**: Optimistic session check; redirects to login when clearly unauthenticated
2. **Route Protection**: `requireAuth()` and `requireBusinessAccess()` enforce membership
3. **RLS Policies**: Database policies prevent cross-tenant data access
4. **Input Validation**: Zod schemas validate all user input
5. **Audit Logging**: All sensitive operations logged with user/IP/timestamp

### Tenant Isolation

- **Code Level**: `requireBusinessAccess()` checks user membership
- **Database Level**: RLS policies enforce row-level filtering
- **API Level**: All queries include `business_id` filter
- **Testing**: Unit tests verify isolation and RBAC helper behavior

[Full security model →](docs/SECURITY.md)

---

## 📊 Database Schema

### Core Tables

**profiles**
- id, email, full_name, avatar_url, status, timestamps

**businesses**
- id, name, slug (nullable, server-generated), logo, description, status, owner_id, whatsapp_token_secret_id, paystack_secret_key_secret_id, timestamps

**business_members**
- id, business_id FK, user_id FK, role (owner|admin|staff), status, timestamps

**audit_logs** (for compliance)
- id, user_id FK, business_id FK, action, table_name, record_id, old_data (JSONB), new_data (JSONB), ip_address, user_agent, created_at

### Business-Core Tables (Phase 2)

**categories** — name, description, status
**products** — name, description, sku (unique per business), price, currency, images, status, availability, category_id
**inventory** — product_id (1:1), quantity (>= 0), low_stock_threshold
**inventory_movements** — type (RESTOCK|SALE|MANUAL_ADJUSTMENT|RETURN|CORRECTION), quantity_change, quantity_after, reason
**customers** — name, phone/email (unique per business), address, notes, status
**orders** — order_number (QTN-YYYYMMDD-####), customer_id, status, payment_status, subtotal, discount, total, currency, notes
**order_items** — product_name/unit_price snapshots, quantity, subtotal
**payments** — amount, currency, status, provider, paid_at

Client writes to `orders`, `order_items`, `payments`, `inventory`, and `inventory_movements` are disabled by RLS; all mutations go through SECURITY DEFINER RPCs (`create_order`, `set_order_status`, `set_payment_status`, `adjust_inventory`, `set_inventory_threshold`, `set_order_notes`).

### Future Tables (Phase 3)

- conversations
- messages

- products
- orders
- order_items
- customers
- conversations
- messages

---

## 🧪 Testing

### Test Suite

```bash
npm test
```

Vitest suites (no live Supabase required):
- `route-protection.test.ts` — `requireAuth` / `requireBusinessAccess` behavior
- `tenant.test.ts` — membership and RBAC helper behavior
- `schemas.test.ts` — Zod schema validation
- `slug.test.ts` — slug generation
- `schema-assertions.test.ts` — migration SQL contains required schema/RLS statements
- `customers.test.ts` — phone/email normalization and dedup matching
- `tests/integration/live-db.test.ts` — live Supabase RLS/RPC verification (skipped unless `SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`, `SUPABASE_TEST_SERVICE_ROLE` are set)

---

## 🔧 Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Framework | Next.js | 16.3.0 |
| Runtime | React | 19 |
| Language | TypeScript | 5.7.3 |
| Auth | Supabase Auth | Latest |
| Database | PostgreSQL | 15 |
| Styling | Tailwind CSS | 4 |
| UI Components | shadcn/ui | Latest |
| Validation | Zod | Latest |
| Testing | Vitest | Latest |
| Deployment | Vercel | - |

---

## 📖 Documentation

- **[SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)** — Step-by-step setup guide ⭐ **START HERE**
- **[PHASE15_IMPLEMENTATION_REPORT.md](docs/PHASE15_IMPLEMENTATION_REPORT.md)** — Phase 1.5 foundation repair report
- **[SECURITY.md](docs/SECURITY.md)** — Security model & threat analysis
- **[PHASE3_UI_INTEGRATION.md](docs/PHASE3_UI_INTEGRATION.md)** — UI integration roadmap

---

## 🚦 Environment Variables

Create `.env.local` (see [.env.example](.env.example)):

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=xxx
SUPABASE_SERVICE_ROLE_KEY=xxx

# Application
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Integration credentials are stored per-business in Supabase Vault (migration 003);
# no provider tokens or secrets belong in .env.local.
```

---

## 📝 Environment Example

See [.env.example](.env.example) for all required variables.

---

## 🧑‍💼 Team & Business Management

### Roles

| Role | Permissions |
|------|-----------|
| Owner | Full access, can manage team, update business settings |
| Admin | Can manage team, create content, cannot change settings |
| Staff | Can create/view content, cannot manage team |

### Member Operations

- **Invite**: Owner/Admin can invite by email
- **Role Change**: Owner can change member roles
- **Remove**: Owner can remove members (except last owner)

---

## 🤝 Contributing

1. Create feature branch: `git checkout -b feature/xxx`
2. Make changes and test: `npm test && npm run lint`
3. Push and create pull request
4. Code review required before merge

---

## 📄 License

MIT

---

## 🤔 Questions?

See the documentation in `/docs` or check [SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) for step-by-step guidance.

---

**Next Step:** [Setup Supabase →](docs/SUPABASE_SETUP.md)

## Testing

```bash
npm test
```

## Environment variables

Copy the example file and fill in real values:

```bash
cp .env.example .env.local
```

See [.env.example](.env.example) for required placeholders.

## Supabase setup

1. Create a Supabase project.
2. Add your project URL and anon/service role values to `.env.local`.
3. Apply the migrations in `supabase/migrations`.
4. Configure Row Level Security policies for multi-tenancy.

## Database migrations

Migrations live under `supabase/migrations`.

## Architecture overview

- UI: Next.js app routes and React components
- API: `app/api`
- Domain logic: `lib/`
- Database access: `lib/auth`, `lib/server`
- Validation: `lib/validation`
- Types: shared types in `lib/types/database.ts`
- Integrations: credential storage endpoint (`/api/integrations`) backed by Supabase Vault; webhooks return in Phase 5 alongside `payments`/`orders` and `conversations`/`messages`

## Important notes

- This project is not yet a full multi-tenant production SaaS.
- The initial focus is architecture, security foundation, and maintainability.
- Demo/mock data should be removed from live business code as real data access is implemented.
