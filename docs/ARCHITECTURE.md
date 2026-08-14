# Qotan Architecture

## Frontend architecture

The frontend is a Next.js App Router application. Core UI is currently built around a dashboard prototype with a navigation shell and modular panel views.

The user-facing application should eventually evolve into a multi-tenant UI with:

- dashboard
- inbox
- products
- inventory
- orders
- customers
- marketing
- automations
- analytics
- settings

## Backend architecture

Backend logic is organized in the `app/api` routes and server utilities under `lib/`.

Current pattern:

- route files under `app/api/.../route.ts`
- shared server utilities under `lib/`
- validation under `lib/validation`
- auth and multi-tenant utilities under `lib/auth`
- logging and errors under `lib/logger.ts` and `lib/errors.ts`

## Database architecture

The foundation assumes a Supabase PostgreSQL database with multi-tenant tables and Row Level Security.

Core foundational entities:

- profiles
- businesses
- business_members

## Phase 2 — Business core

Migration `004_business_core.sql` adds the business-owned domain tables. Every
table carries `business_id`, has RLS enabled, and is only readable by members of
that business.

### Tables

- **categories** — grouping label with `name`, `description`, `status`
- **products** — `name`, `description`, `sku` (unique per business), `price`,
  `currency`, `images`, `status` (`active|inactive|archived`), `availability`
  (`available|unavailable`), `category_id`
- **inventory** — one row per product (`product_id` unique), `quantity >= 0`,
  `low_stock_threshold`; a `create_product_inventory()` trigger backfills it on
  product insert
- **inventory_movements** — append-only ledger: `type`
  (`RESTOCK|SALE|MANUAL_ADJUSTMENT|RETURN|CORRECTION`), `quantity_change`,
  `quantity_after`, `reason`, actor
- **customers** — `name`, `phone`/`email` (unique per business, NULLs allowed),
  `address`, `notes`, `status` (`active|inactive`)
- **orders** — `order_number` (`QTN-YYYYMMDD-#####`), `customer_id`,
  `status` (`pending|confirmed|processing|ready|completed|cancelled`),
  `payment_status` (`unpaid|pending|paid|failed|refunded`), server-computed
  `subtotal|discount|total`, `currency`, `notes`
- **order_items** — snapshot `product_name` + `unit_price` at order time so
  historical pricing never changes; `quantity`, `subtotal`
- **payments** — `amount`, `currency`, `status`
  (`pending|successful|failed|refunded`), `provider`, `provider_reference`,
  `paid_at`; the `set_payment_status` RPC writes manual entries

### Write model (RPCs, not direct inserts)

Client-side `INSERT`/`UPDATE`/`DELETE` is revoked from the RLS policies for
`orders`, `order_items`, `payments`, `inventory`, and `inventory_movements` —
all mutations go through SECURITY DEFINER functions that check
`is_business_member(business_id)` first:

- `adjust_inventory(product_id, delta, type, reason)` — rejects negative stock
- `set_inventory_threshold(product_id, threshold)`
- `create_order(customer_id, items, discount, notes, currency)` — validates
  every item against the caller's business, computes totals server-side,
  snapshots name/price, rejects non-active/unavailable products and discount >
  subtotal
- `set_order_status(order_id, new_status, notes)` — enforces the lifecycle and
  applies the stock rules below
- `set_payment_status(order_id, new_status)` — enforces payment transitions and
  writes to the payments ledger on `paid`/`refunded`
- `set_order_notes(order_id, notes)` — notes-only edits

### Stock discipline

- Creating an order leaves stock untouched (order is `pending`).
- `pending → confirmed` deducts stock via `SALE` movements and fails with
  `insufficient_stock` if any line can't be satisfied.
- `confirmed|processing|ready → cancelled` restores stock via `CORRECTION`
  movements. Cancellation is terminal.
- `quantity` has a `CHECK (quantity >= 0)`; negative stock is impossible.

### Order lifecycle

`pending → confirmed|processing|ready|completed|cancelled` with cancellation
restoring stock. `set_order_status` also snapshots notes edits alongside
transitions. The same-status call returns `unchanged`.

### Payment lifecycle

`unpaid → pending|paid|failed`, `pending → paid|failed|unpaid`,
`paid → refunded`, `failed → pending|unpaid|paid`. Moving to `paid` records a
`successful` payment and `refunded` records a `refunded` payment.

### API surface

All routes take `businessId` as a query parameter and enforce
`requireBusinessAccess(businessId)` before touching the database:

- `/api/products`, `/api/products/[id]`
- `/api/categories`, `/api/categories/[id]`
- `/api/inventory`, `/api/inventory/[productId]`, `/api/inventory/[productId]/movements`
- `/api/customers`, `/api/customers/[id]`
- `/api/orders`, `/api/orders/[id]`
- `/api/businesses/[businessId]/summary` — real metrics + recent orders

Shared helpers live in `lib/business/` (`rpc.ts` typed RPC wrappers,
`customers.ts` identity normalization/dedup) with Zod schemas in
`lib/validation/schemas.ts` and database types in `lib/types/database.ts`.

## Authentication and authorization

Authentication should rely on Supabase Auth and server-aware session access.

Authorization should be enforced using:

- user session validation on the server
- business membership checks
- business-scoped queries
- role checks such as owner/admin/staff

The frontend must never be the sole enforcement mechanism.

## Multi-tenancy

Every future business-owned resource must be scoped to a `business_id`.

Examples:

- products.business_id
- customers.business_id
- orders.business_id
- conversations.business_id

The database must enforce access rules so users can only access records for businesses they belong to.

## Integrations

Qotan includes a partial integration foundation for:

- WhatsApp webhooks
- Paystack webhooks
- Supabase Vault for secret storage

These integrations are not the product's full scope yet and should be treated as future modules.

## Future AI architecture

The longer-term vision includes a business brain and AI automation layer. Phase 1 intentionally avoids shipping AI customer actions or autonomous business logic.

The current architecture is prepared to add AI services later via:

- `/api/ai`
- service abstraction layers
- workflow engine modules
- business context providers

## Development guidance

- Prefer server-side validation for all API inputs.
- Keep tenant data isolated by default.
- Do not use service-role keys in browser code.
- Keep logs structured and secret-safe.
- Add migrations for each database change.
