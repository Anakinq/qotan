-- =============================================================================
-- 015_connectors.sql
-- Phase 5: Qotan Connect — the generic Connector Framework.
--
-- A provider-INDEPENDENT foundation for importing external business data into
-- Qotan's canonical models (businesses, products, inventory, customers,
-- orders). Future providers (Shopify, WooCommerce, website, Excel, ...) plug
-- into the same tables and pipeline; the ONLY operational connector in Phase 5
-- is the CSV/JSON reference connector (connector_definitions is_active).
--
-- Four tenant-isolated tables:
--
--   connector_definitions   the catalog of known connector TYPES. Contains no
--                           secrets and no business data; read-only catalog.
--                           Seeded with future providers in an inactive,
--                           "not implemented" state so the UI can show what is
--                           planned without implying support.
--   connector_connections   one row per business+connector INSTANCE. A business
--                           may have MANY connections of the same type (unlike
--                           the legacy payment integration_connections). Holds
--                           lifecycle state + safe config_metadata + a Vault
--                           secret REFERENCE. Never stores credentials inline.
--   connector_sync_jobs     provider-independent job model. Statuses pending /
--                           running / completed / failed / cancelled with
--                           business + connection ownership, timestamps,
--                           structured error state and execution metadata. The
--                           claim protocol mirrors the channel queues so a
--                           future scheduled sweep can adopt it unchanged.
--   connector_sync_records  per-record outcomes: discovered / accepted /
--                           updated / rejected / review / skipped with
--                           validation errors, conflicts and the canonical
--                           target id. Append-only; the preview/validation
--                           foundation. external_ref is server-side ONLY and is
--                           never exposed through UI DTOs.
--
-- Security posture:
--   * Every tenant table carries business_id and is scoped by RLS (members
--     read, managers manage connections and jobs; records are written only by
--     the service role).
--   * Credentials live in vault.secrets; the ONLY read path is
--     get_connector_secret(p_connection_id), security-definer and granted to
--     service_role alone. Business sessions can never resolve credentials.
--   * Canonical writes go through security-definer RPCs
--     (connector_upsert_product / connector_upsert_customer /
--     connector_upsert_inventory / connector_import_order) that INDEPENDENTLY
--     re-verify the connection exists, belongs to the supplied business and is
--     connected+enabled before touching Phase 2 tables, and preserve every
--     Phase 2 invariant (SKU uniqueness, price >= 0, server-side order totals,
--     inventory trigger). The application never trusts a client-supplied
--     canonical id: references resolve from prior sync records.
--
-- Does NOT touch migrations 001-014.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. connector_definitions: static, tenant-neutral catalog of connector types.
-- -----------------------------------------------------------------------------
create table if not exists public.connector_definitions (
  id uuid primary key default uuid_generate_v4(),
  provider_type text not null unique,
  display_name text not null,
  description text,
  auth_kind text not null default 'none'
    check (auth_kind in ('none', 'api_key', 'oauth', 'basic')),
  supported_entities jsonb not null default '[]'
    check (jsonb_typeof(supported_entities) = 'array'),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.connector_definitions is
  'Phase 5 connector catalog. is_active marks connectors that are actually implemented (only the CSV/JSON reference connector in Phase 5).';

-- Only the CSV/JSON reference connector is operational in Phase 5. The rest are
-- catalogued as "planned" and MUST NOT be treated as supported.
insert into public.connector_definitions (provider_type, display_name, description, auth_kind, supported_entities, is_active) values
  ('csv', 'CSV / JSON import (reference connector)', 'Import products, customers, inventory and orders from an in-band CSV or JSON payload. Reference connector proving the Phase 5 pipeline; no external network access.', 'none', '["product","customer","inventory","order"]', true),
  ('excel', 'Excel spreadsheet', 'Import business data from Excel workbooks.', 'none', '["product","customer","inventory"]', false),
  ('website', 'Website', 'Synchronize products and content from a business website.', 'api_key', '["product","inventory"]', false),
  ('shopify', 'Shopify', 'Synchronize the Shopify catalog, inventory and orders.', 'oauth', '["product","inventory","customer","order"]', false),
  ('woocommerce', 'WooCommerce', 'Synchronize the WooCommerce catalog, inventory and orders.', 'api_key', '["product","inventory","customer","order"]', false)
on conflict (provider_type) do nothing;

-- -----------------------------------------------------------------------------
-- 2. connector_connections: per-business connector instances.
-- -----------------------------------------------------------------------------
create table if not exists public.connector_connections (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  connector_type text not null,
  display_name text not null,
  status text not null default 'disconnected'
    check (status in ('configuring', 'connected', 'disconnected', 'error', 'disabled')),
  enabled boolean not null default true,
  config_metadata jsonb not null default '{}' check (jsonb_typeof(config_metadata) = 'object'),
  auth_secret_id uuid,
  last_sync_at timestamptz,
  last_sync_status text
    check (last_sync_status in ('pending', 'running', 'completed', 'failed', 'cancelled')),
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connector_connections_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint connector_connections_type_fkey
    foreign key (connector_type) references public.connector_definitions(provider_type) on delete restrict,
  constraint connector_connections_auth_secret_fkey
    foreign key (auth_secret_id) references vault.secrets(id) on delete set null
);

create index if not exists connector_connections_business_idx
  on public.connector_connections (business_id);
create index if not exists connector_connections_business_status_idx
  on public.connector_connections (business_id, status);

-- -----------------------------------------------------------------------------
-- 3. connector_sync_jobs: provider-independent import/sync job model.
-- -----------------------------------------------------------------------------
create table if not exists public.connector_sync_jobs (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  connection_id uuid not null,
  connector_type text not null,
  direction text not null default 'source_to_qotan'
    check (direction in ('source_to_qotan', 'qotan_to_source', 'bidirectional')),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'completed', 'failed', 'cancelled')),
  preview boolean not null default false,
  records_discovered integer not null default 0 check (records_discovered >= 0),
  records_accepted integer not null default 0 check (records_accepted >= 0),
  records_updated integer not null default 0 check (records_updated >= 0),
  records_rejected integer not null default 0 check (records_rejected >= 0),
  records_review integer not null default 0 check (records_review >= 0),
  error jsonb,
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  claimed_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connector_sync_jobs_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint connector_sync_jobs_connection_fkey
    foreign key (connection_id) references public.connector_connections(id) on delete cascade
);

create index if not exists connector_sync_jobs_connection_idx
  on public.connector_sync_jobs (business_id, connection_id, created_at desc);
create index if not exists connector_sync_jobs_status_idx
  on public.connector_sync_jobs (business_id, status, created_at desc);

-- -----------------------------------------------------------------------------
-- 4. connector_sync_records: append-only per-record outcomes.
-- -----------------------------------------------------------------------------
create table if not exists public.connector_sync_records (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null,
  sync_job_id uuid not null,
  connection_id uuid not null,
  entity_type text not null
    check (entity_type in ('product', 'customer', 'order', 'inventory')),
  external_ref text,
  action text not null default 'skip'
    check (action in ('create', 'update', 'skip', 'reject', 'review')),
  status text not null
    check (status in ('accepted', 'rejected', 'review', 'skipped')),
  validation_errors jsonb not null default '[]' check (jsonb_typeof(validation_errors) = 'array'),
  conflicts jsonb not null default '[]' check (jsonb_typeof(conflicts) = 'array'),
  canonical_target_id uuid,
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  constraint connector_sync_records_business_fkey
    foreign key (business_id) references public.businesses(id) on delete cascade,
  constraint connector_sync_records_job_fkey
    foreign key (sync_job_id) references public.connector_sync_jobs(id) on delete cascade,
  constraint connector_sync_records_connection_fkey
    foreign key (connection_id) references public.connector_connections(id) on delete cascade
);

comment on column public.connector_sync_records.external_ref is
  'Provider-private identifier. Server-side ONLY - never exposed through UI DTOs, audit events or logs.';

create index if not exists connector_sync_records_job_idx
  on public.connector_sync_records (sync_job_id);
create index if not exists connector_sync_records_connection_idx
  on public.connector_sync_records (business_id, connection_id, created_at desc);

-- Resolve canonical targets for repeat imports: the pipeline takes the newest
-- accepted/review row per (business, connection, entity, external_ref). Records
-- stay append-only so every job keeps its own per-record history.
create index if not exists connector_sync_records_target_idx
  on public.connector_sync_records (business_id, connection_id, entity_type, external_ref, created_at desc);

-- -----------------------------------------------------------------------------
-- 5. get_connector_secret: the ONLY way to read a connection's Vault
--    credentials. Security-definer, granted to service_role only. Business
--    sessions can never resolve credentials through this or any other path.
-- -----------------------------------------------------------------------------
create or replace function public.get_connector_secret(p_connection_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret_id uuid;
  v_secret text;
begin
  select auth_secret_id into v_secret_id
  from public.connector_connections
  where id = p_connection_id;

  if v_secret_id is null then
    return null;
  end if;

  select decrypted_secret::text into v_secret
  from vault.decrypted_secrets
  where id = v_secret_id;

  return v_secret;
end;
$$;

revoke execute on function public.get_connector_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_connector_secret(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Shared connection-ownership guard for the canonical RPCs below. A
--    security-definer helper: the supplied connection must exist, belong to the
--    supplied business, and be connected + enabled (fail closed).
-- -----------------------------------------------------------------------------
create or replace function public.connector_connection_available(p_connection_id uuid, p_business_id uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.connector_connections cc
    where cc.id = p_connection_id
      and cc.business_id = p_business_id
      and cc.enabled = true
      and cc.status = 'connected'
  );
$$;

revoke execute on function public.connector_connection_available(uuid, uuid) from public, anon, authenticated;
grant execute on function public.connector_connection_available(uuid, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 7. Canonical service-role upsert RPCs.
--
-- Every RPC independently verifies connection ownership/state before touching
-- Phase 2 tables and preserves the Phase 2 invariants (partial unique SKU,
-- price >= 0, server-side totals, inventory trigger). Payloads are treated as
-- untrusted input; every field is validated and cast server-side. Canonical
-- target ids are NEVER accepted from the client - references are resolved from
-- connector_sync_records by the pipeline and passed by id here.
-- -----------------------------------------------------------------------------

-- connector_upsert_product(p_business_id, p_connection_id, p_external_ref, p_payload)
--   p_payload: { name, description?, sku?, price, currency?, category?, images? }
-- Matches by SKU (Phase 2 partial unique index). Returns jsonb
-- { ok, id, created, updated, error?, code? }.
create or replace function public.connector_upsert_product(
  p_business_id uuid,
  p_connection_id uuid,
  p_external_ref text,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_description text;
  v_sku text;
  v_price numeric;
  v_currency text;
  v_category text;
  v_images jsonb;
  v_category_id uuid;
  v_product_id uuid;
  v_created boolean;
  v_error text;
  v_code text;
begin
  if not public.connector_connection_available(p_connection_id, p_business_id) then
    return jsonb_build_object('ok', false, 'error', 'connection_not_available', 'code', 'CONNECTOR_CONNECTION_UNAVAILABLE');
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_payload', 'code', 'CONNECTOR_INVALID_PAYLOAD');
  end if;

  v_name := nullif(btrim(coalesce(p_payload ->> 'name', '')), '');
  if v_name is null or length(v_name) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name', 'code', 'CONNECTOR_INVALID_NAME');
  end if;

  v_description := nullif(p_payload ->> 'description', '');
  if v_description is not null and length(v_description) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_description', 'code', 'CONNECTOR_INVALID_DESCRIPTION');
  end if;

  v_sku := nullif(btrim(coalesce(p_payload ->> 'sku', '')), '');
  if v_sku is not null and length(v_sku) > 100 then
    return jsonb_build_object('ok', false, 'error', 'invalid_sku', 'code', 'CONNECTOR_INVALID_SKU');
  end if;

  begin
    v_price := (p_payload ->> 'price')::numeric;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'invalid_price', 'code', 'CONNECTOR_INVALID_PRICE');
  end;
  if v_price is null or v_price < 0 or v_price > 999999999 then
    return jsonb_build_object('ok', false, 'error', 'invalid_price', 'code', 'CONNECTOR_INVALID_PRICE');
  end if;

  v_currency := nullif(btrim(coalesce(p_payload ->> 'currency', 'NGN')), '');
  if length(v_currency) <> 3 then
    return jsonb_build_object('ok', false, 'error', 'invalid_currency', 'code', 'CONNECTOR_INVALID_CURRENCY');
  end if;

  v_category := nullif(btrim(coalesce(p_payload ->> 'category', '')), '');
  if v_category is not null and length(v_category) > 120 then
    return jsonb_build_object('ok', false, 'error', 'invalid_category', 'code', 'CONNECTOR_INVALID_CATEGORY');
  end if;

  v_images := coalesce(p_payload -> 'images', '[]'::jsonb);
  if jsonb_typeof(v_images) <> 'array' or jsonb_array_length(v_images) > 12 then
    return jsonb_build_object('ok', false, 'error', 'invalid_images', 'code', 'CONNECTOR_INVALID_IMAGES');
  end if;

  if v_category is not null then
    select id into v_category_id
    from public.categories
    where business_id = p_business_id and name = v_category;
    if v_category_id is null then
      insert into public.categories (business_id, name)
      values (p_business_id, v_category)
      on conflict (business_id, name) do nothing;
      select id into v_category_id
      from public.categories
      where business_id = p_business_id and name = v_category;
    end if;
  end if;

  begin
    if v_sku is not null then
      insert into public.products
        (business_id, category_id, name, description, sku, price, currency, images)
      values
        (p_business_id, v_category_id, v_name, v_description, v_sku, v_price, v_currency, v_images)
      on conflict (business_id, sku) where (sku is not null and sku <> '') do update
        set category_id = excluded.category_id,
            name = excluded.name,
            description = excluded.description,
            price = excluded.price,
            currency = excluded.currency,
            images = excluded.images,
            status = 'active',
            availability = 'available',
            updated_at = now()
      returning id, (xmax = 0) into v_product_id, v_created;
    else
      insert into public.products
        (business_id, category_id, name, description, sku, price, currency, images)
      values
        (p_business_id, v_category_id, v_name, v_description, null, v_price, v_currency, v_images)
      returning id into v_product_id;
      v_created := true;
    end if;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'duplicate', 'code', 'CONNECTOR_DUPLICATE_PRODUCT');
  end;

  return jsonb_build_object(
    'ok', true,
    'id', v_product_id,
    'created', coalesce(v_created, false),
    'updated', not coalesce(v_created, false)
  );
end;
$$;

revoke execute on function public.connector_upsert_product(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_upsert_product(uuid, uuid, text, jsonb) to service_role;

-- connector_upsert_customer(p_business_id, p_connection_id, p_external_ref, p_payload)
--   p_payload: { name, phone?, email?, address?, notes? }
-- Matches an existing customer by phone OR email (Phase 2 partial unique
-- indexes); a phone/email unique clash on insert is returned as a conflict
-- (code CONNECTOR_CUSTOMER_CONFLICT) so the pipeline can classify it as REVIEW
-- instead of silently merging. Returns jsonb { ok, id, created, updated, error?, code? }.
create or replace function public.connector_upsert_customer(
  p_business_id uuid,
  p_connection_id uuid,
  p_external_ref text,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_phone text;
  v_email text;
  v_address text;
  v_notes text;
  v_customer_id uuid;
  v_created boolean;
begin
  if not public.connector_connection_available(p_connection_id, p_business_id) then
    return jsonb_build_object('ok', false, 'error', 'connection_not_available', 'code', 'CONNECTOR_CONNECTION_UNAVAILABLE');
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_payload', 'code', 'CONNECTOR_INVALID_PAYLOAD');
  end if;

  v_name := nullif(btrim(coalesce(p_payload ->> 'name', '')), '');
  if v_name is null or length(v_name) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name', 'code', 'CONNECTOR_INVALID_NAME');
  end if;

  v_phone := nullif(btrim(coalesce(p_payload ->> 'phone', '')), '');
  if v_phone is not null and length(v_phone) > 30 then
    return jsonb_build_object('ok', false, 'error', 'invalid_phone', 'code', 'CONNECTOR_INVALID_PHONE');
  end if;

  v_email := nullif(btrim(coalesce(p_payload ->> 'email', '')), '');
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@]+@[^@]+\.[^@]+$') then
    return jsonb_build_object('ok', false, 'error', 'invalid_email', 'code', 'CONNECTOR_INVALID_EMAIL');
  end if;

  v_address := nullif(p_payload ->> 'address', '');
  if v_address is not null and length(v_address) > 500 then
    return jsonb_build_object('ok', false, 'error', 'invalid_address', 'code', 'CONNECTOR_INVALID_ADDRESS');
  end if;

  v_notes := nullif(p_payload ->> 'notes', '');
  if v_notes is not null and length(v_notes) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_notes', 'code', 'CONNECTOR_INVALID_NOTES');
  end if;

  if v_phone is not null then
    select id into v_customer_id
    from public.customers
    where business_id = p_business_id and phone = v_phone
    order by created_at asc limit 1;
  end if;

  if v_customer_id is null and v_email is not null then
    select id into v_customer_id
    from public.customers
    where business_id = p_business_id and email = v_email
    order by created_at asc limit 1;
  end if;

  if v_customer_id is not null then
    update public.customers
    set name = v_name,
        phone = coalesce(v_phone, phone),
        email = coalesce(v_email, email),
        address = coalesce(v_address, address),
        notes = coalesce(v_notes, notes),
        status = 'active',
        updated_at = now()
    where id = v_customer_id;
    return jsonb_build_object('ok', true, 'id', v_customer_id, 'created', false, 'updated', true);
  end if;

  begin
    insert into public.customers (business_id, name, phone, email, address, notes)
    values (p_business_id, v_name, v_phone, v_email, v_address, v_notes)
    returning id into v_customer_id;
    v_created := true;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'code', 'CONNECTOR_CUSTOMER_CONFLICT');
  end;

  return jsonb_build_object('ok', true, 'id', v_customer_id, 'created', coalesce(v_created, false), 'updated', false);
end;
$$;

revoke execute on function public.connector_upsert_customer(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_upsert_customer(uuid, uuid, text, jsonb) to service_role;

-- connector_upsert_inventory(p_business_id, p_connection_id, p_external_ref, p_product_id, p_quantity, p_low_stock_threshold)
-- Absolute (idempotent) quantity set, never a delta. Verifies the product
-- belongs to the business. Returns jsonb { ok, id, product_id, quantity, error?, code? }.
create or replace function public.connector_upsert_inventory(
  p_business_id uuid,
  p_connection_id uuid,
  p_external_ref text,
  p_product_id uuid,
  p_quantity integer,
  p_low_stock_threshold integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inventory_id uuid;
begin
  if not public.connector_connection_available(p_connection_id, p_business_id) then
    return jsonb_build_object('ok', false, 'error', 'connection_not_available', 'code', 'CONNECTOR_CONNECTION_UNAVAILABLE');
  end if;

  if p_quantity is null or p_quantity < 0 or p_quantity > 1000000000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_quantity', 'code', 'CONNECTOR_INVALID_QUANTITY');
  end if;

  if p_low_stock_threshold is null or p_low_stock_threshold < 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_threshold', 'code', 'CONNECTOR_INVALID_THRESHOLD');
  end if;

  if not exists (
    select 1 from public.products p where p.id = p_product_id and p.business_id = p_business_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'product_not_found', 'code', 'CONNECTOR_PRODUCT_NOT_FOUND');
  end if;

  insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)
  values (p_business_id, p_product_id, p_quantity, p_low_stock_threshold)
  on conflict (product_id) do update
    set quantity = excluded.quantity,
        low_stock_threshold = excluded.low_stock_threshold,
        updated_at = now()
  returning id into v_inventory_id;

  return jsonb_build_object('ok', true, 'id', v_inventory_id, 'product_id', p_product_id, 'quantity', p_quantity);
end;
$$;

revoke execute on function public.connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer) to service_role;

-- connector_import_order(p_business_id, p_connection_id, p_external_ref, p_payload)
--   p_payload: { customer_id?, items: [{ product_id, quantity }], discount?, notes?, currency? }
-- Mirrors the Phase 2 create_order invariants: items must reference active,
-- available products owned by the business; subtotal/total are computed
-- server-side; the order is created 'pending'/'unpaid' with no stock deduction.
-- The customer is optional for external orders. Returns jsonb
-- { ok, order_id, order_number, subtotal, discount, total, error?, code? }.
create or replace function public.connector_import_order(
  p_business_id uuid,
  p_connection_id uuid,
  p_external_ref text,
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_items jsonb;
  v_discount numeric := 0;
  v_notes text;
  v_currency text;
  v_item_count int;
  v_i int;
  v_product_id uuid;
  v_quantity int;
  v_product_name text;
  v_product_price numeric;
  v_product_status text;
  v_product_availability text;
  v_subtotal numeric := 0;
  v_total numeric;
  v_order_id uuid;
  v_order_number text;
begin
  if not public.connector_connection_available(p_connection_id, p_business_id) then
    return jsonb_build_object('ok', false, 'error', 'connection_not_available', 'code', 'CONNECTOR_CONNECTION_UNAVAILABLE');
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_payload', 'code', 'CONNECTOR_INVALID_PAYLOAD');
  end if;

  v_items := p_payload -> 'items';
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'items_required', 'code', 'CONNECTOR_INVALID_ITEMS');
  end if;
  v_item_count := jsonb_array_length(v_items);
  if v_item_count > 50 then
    return jsonb_build_object('ok', false, 'error', 'items_required', 'code', 'CONNECTOR_TOO_MANY_ITEMS');
  end if;

  v_customer_id := p_payload ->> 'customer_id';
  if v_customer_id is not null and not exists (
    select 1 from public.customers c where c.id = v_customer_id::uuid and c.business_id = p_business_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'customer_not_found', 'code', 'CONNECTOR_CUSTOMER_NOT_FOUND');
  end if;

  begin
    v_discount := coalesce((p_payload ->> 'discount')::numeric, 0);
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'invalid_discount', 'code', 'CONNECTOR_INVALID_DISCOUNT');
  end;
  if v_discount < 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_discount', 'code', 'CONNECTOR_INVALID_DISCOUNT');
  end if;

  v_notes := nullif(p_payload ->> 'notes', '');
  if v_notes is not null and length(v_notes) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_notes', 'code', 'CONNECTOR_INVALID_NOTES');
  end if;

  v_currency := nullif(btrim(coalesce(p_payload ->> 'currency', 'NGN')), '');
  if length(v_currency) <> 3 then
    return jsonb_build_object('ok', false, 'error', 'invalid_currency', 'code', 'CONNECTOR_INVALID_CURRENCY');
  end if;

  for v_i in 0 .. v_item_count - 1 loop
    begin
      v_product_id := (jsonb_array_element(v_items, v_i) ->> 'product_id')::uuid;
      v_quantity := (jsonb_array_element(v_items, v_i) ->> 'quantity')::int;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'invalid_item', 'code', 'CONNECTOR_INVALID_ITEMS');
    end;

    if v_quantity <= 0 then
      return jsonb_build_object('ok', false, 'error', 'invalid_item', 'code', 'CONNECTOR_INVALID_ITEMS');
    end if;

    select name, price, status, availability into v_product_name, v_product_price, v_product_status, v_product_availability
    from public.products p
    where p.id = v_product_id and p.business_id = p_business_id;

    if v_product_name is null then
      return jsonb_build_object('ok', false, 'error', 'product_not_found', 'code', 'CONNECTOR_PRODUCT_NOT_FOUND');
    end if;

    if v_product_status <> 'active' or v_product_availability <> 'available' then
      return jsonb_build_object('ok', false, 'error', 'product_unavailable', 'code', 'CONNECTOR_PRODUCT_UNAVAILABLE');
    end if;

    v_subtotal := v_subtotal + (v_product_price * v_quantity);
  end loop;

  if v_discount > v_subtotal then
    return jsonb_build_object('ok', false, 'error', 'discount_exceeds_subtotal', 'code', 'CONNECTOR_INVALID_DISCOUNT');
  end if;

  v_total := v_subtotal - v_discount;
  v_order_number := public.next_order_number();

  insert into public.orders
    (business_id, customer_id, order_number, status, payment_status, subtotal, discount, total, currency, notes)
  values
    (p_business_id, v_customer_id, v_order_number, 'pending', 'unpaid', v_subtotal, v_discount, v_total, v_currency, v_notes)
  returning id into v_order_id;

  for v_i in 0 .. v_item_count - 1 loop
    v_product_id := (jsonb_array_element(v_items, v_i) ->> 'product_id')::uuid;
    v_quantity := (jsonb_array_element(v_items, v_i) ->> 'quantity')::int;

    select name, price into v_product_name, v_product_price
    from public.products p where p.id = v_product_id and p.business_id = p_business_id;

    insert into public.order_items
      (order_id, business_id, product_id, product_name, unit_price, quantity, subtotal)
    values
      (v_order_id, p_business_id, v_product_id, v_product_name, v_product_price, v_quantity, v_product_price * v_quantity);
  end loop;

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'total', v_total
  );
end;
$$;

revoke execute on function public.connector_import_order(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_import_order(uuid, uuid, text, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 8. Row level security.
--    Members read connections/jobs/records; managers manage connections and
--    jobs; sync records are written only by the service role (no member DML
--    policies). The catalog is readable by any authenticated session.
-- -----------------------------------------------------------------------------
alter table public.connector_definitions enable row level security;
alter table public.connector_connections enable row level security;
alter table public.connector_sync_jobs enable row level security;
alter table public.connector_sync_records enable row level security;

drop policy if exists "connector_definitions viewable to all authenticated users" on public.connector_definitions;
create policy "connector_definitions viewable to all authenticated users"
  on public.connector_definitions
  for select using (auth.role() = 'authenticated');

drop policy if exists "connector_connections viewable to business members" on public.connector_connections;
create policy "connector_connections viewable to business members"
  on public.connector_connections
  for select using (public.is_business_member(business_id));

drop policy if exists "connector_connections manageable by owners and admins" on public.connector_connections;
create policy "connector_connections manageable by owners and admins"
  on public.connector_connections
  for all using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

drop policy if exists "connector_sync_jobs viewable to business members" on public.connector_sync_jobs;
create policy "connector_sync_jobs viewable to business members"
  on public.connector_sync_jobs
  for select using (public.is_business_member(business_id));

drop policy if exists "connector_sync_jobs manageable by owners and admins" on public.connector_sync_jobs;
create policy "connector_sync_jobs manageable by owners and admins"
  on public.connector_sync_jobs
  for all using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

drop policy if exists "connector_sync_records viewable to business members" on public.connector_sync_records;
create policy "connector_sync_records viewable to business members"
  on public.connector_sync_records
  for select using (public.is_business_member(business_id));

-- -----------------------------------------------------------------------------
-- 9. updated_at triggers for the mutable connector tables.
--    connector_sync_records is append-only by design (no updated_at).
-- -----------------------------------------------------------------------------
drop trigger if exists connector_definitions_updated_at on public.connector_definitions;
create trigger connector_definitions_updated_at
  before update on public.connector_definitions
  for each row execute procedure public.update_updated_at_column();

drop trigger if exists connector_connections_updated_at on public.connector_connections;
create trigger connector_connections_updated_at
  before update on public.connector_connections
  for each row execute procedure public.update_updated_at_column();

drop trigger if exists connector_sync_jobs_updated_at on public.connector_sync_jobs;
create trigger connector_sync_jobs_updated_at
  before update on public.connector_sync_jobs
  for each row execute procedure public.update_updated_at_column();
