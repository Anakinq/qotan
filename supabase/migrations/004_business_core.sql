-- =============================================================================
-- 004_business_core.sql
-- Phase 2: Qotan Business Core.
--
-- Adds tenant-isolated tables for the business data layer:
--   categories, products, inventory, inventory_movements,
--   customers, orders, order_items, payments
--
-- Also adds SECURITY DEFINER RPCs that own the business-critical mutations
-- (inventory adjustment, order creation, order status, payment status) so that
-- stock changes and server-side totals are computed atomically in the database
-- and never trust client-supplied values.
--
-- Append-only: runs exactly once in order after 001, 002, 003.
-- =============================================================================

create extension if not exists pg_trgm;

-- -----------------------------------------------------------------------------
-- CATEGORIES
-- -----------------------------------------------------------------------------
create table if not exists public.categories (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  description text,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, name)
);

create index if not exists idx_categories_business on public.categories(business_id);
create index if not exists idx_categories_business_status on public.categories(business_id, status);

-- -----------------------------------------------------------------------------
-- PRODUCTS
-- -----------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  description text,
  sku text,
  price numeric(12, 2) not null check (price >= 0),
  currency text not null default 'NGN',
  images text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'inactive', 'archived')),
  availability text not null default 'available' check (availability in ('available', 'unavailable')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_business on public.products(business_id);
create index if not exists idx_products_business_status on public.products(business_id, status);
create index if not exists idx_products_business_category on public.products(business_id, category_id);
create index if not exists idx_products_business_created on public.products(business_id, created_at desc);
create index if not exists idx_products_business_sku on public.products(business_id, sku) where sku is not null;

-- Deduplication guard: at most one product per SKU within a business.
-- NULLs are ignored (multiple products may omit a SKU).
create unique index if not exists idx_products_business_sku_unique on public.products(business_id, sku)
  where sku is not null and sku <> '';

-- Search: name + sku.
create index if not exists idx_products_name_trgm on public.products using gin (name gin_trgm_ops);
create index if not exists idx_products_sku_trgm on public.products using gin (sku gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- INVENTORY
-- -----------------------------------------------------------------------------
create table if not exists public.inventory (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade unique,
  quantity integer not null default 0 check (quantity >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  updated_at timestamptz not null default now()
);

create index if not exists idx_inventory_business on public.inventory(business_id);
create index if not exists idx_inventory_business_product on public.inventory(business_id, product_id);

-- Every product always has an inventory row.
create or replace function public.create_product_inventory()
returns trigger language plpgsql set search_path = public as $$
begin
  insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)
  values (new.business_id, new.id, 0, 5)
  on conflict (product_id) do nothing;
  return new;
end;
$$;

drop trigger if exists products_create_inventory on public.products;
create trigger products_create_inventory
after insert on public.products
for each row execute function public.create_product_inventory();

-- -----------------------------------------------------------------------------
-- INVENTORY MOVEMENTS
-- -----------------------------------------------------------------------------
create table if not exists public.inventory_movements (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  previous_quantity integer not null,
  new_quantity integer not null,
  change integer not null,
  type text not null check (type in ('RESTOCK', 'SALE', 'MANUAL_ADJUSTMENT', 'RETURN', 'CORRECTION')),
  reason text,
  reference_id uuid,
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_movements_business on public.inventory_movements(business_id);
create index if not exists idx_inventory_movements_product on public.inventory_movements(product_id, created_at desc);
create index if not exists idx_inventory_movements_business_product on public.inventory_movements(business_id, product_id);

-- -----------------------------------------------------------------------------
-- CUSTOMERS
-- -----------------------------------------------------------------------------
create table if not exists public.customers (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  phone text,
  email text,
  address text,
  notes text,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_business on public.customers(business_id);
create index if not exists idx_customers_business_status on public.customers(business_id, status);
create index if not exists idx_customers_business_created on public.customers(business_id, created_at desc);
create index if not exists idx_customers_name_trgm on public.customers using gin (name gin_trgm_ops);
create index if not exists idx_customers_email_trgm on public.customers using gin (email gin_trgm_ops);

-- Deduplication guards: at most one active customer per normalized phone/email
-- within a business. NULLs are ignored (multiple rows may omit either field).
create unique index if not exists idx_customers_business_phone on public.customers(business_id, phone)
  where phone is not null and phone <> '';
create unique index if not exists idx_customers_business_email on public.customers(business_id, email)
  where email is not null and email <> '';

-- -----------------------------------------------------------------------------
-- ORDERS
-- -----------------------------------------------------------------------------
create sequence if not exists public.order_number_seq;

create or replace function public.next_order_number()
returns text language sql set search_path = public as $$
  select 'QTN-' || to_char(now(), 'YYYYMMDD') || '-' || lpad((nextval('public.order_number_seq') % 100000)::text, 5, '0');
$$;

create table if not exists public.orders (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  order_number text not null,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'processing', 'ready', 'completed', 'cancelled')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  discount numeric(12, 2) not null default 0 check (discount >= 0),
  total numeric(12, 2) not null check (total >= 0),
  currency text not null default 'NGN',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, order_number)
);

create index if not exists idx_orders_business on public.orders(business_id);
create index if not exists idx_orders_business_status on public.orders(business_id, status);
create index if not exists idx_orders_business_created on public.orders(business_id, created_at desc);
create index if not exists idx_orders_business_customer on public.orders(business_id, customer_id);
create index if not exists idx_orders_business_number on public.orders(business_id, order_number);

-- -----------------------------------------------------------------------------
-- ORDER ITEMS (historical snapshots; never mutated after creation)
-- -----------------------------------------------------------------------------
create table if not exists public.order_items (
  id uuid primary key default uuid_generate_v4(),
  order_id uuid not null references public.orders(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  subtotal numeric(12, 2) not null check (subtotal >= 0)
);

create index if not exists idx_order_items_order on public.order_items(order_id);
create index if not exists idx_order_items_business on public.order_items(business_id);
create index if not exists idx_order_items_product on public.order_items(product_id);

-- -----------------------------------------------------------------------------
-- PAYMENTS (provider-agnostic ledger; automation lands in a later phase)
-- -----------------------------------------------------------------------------
create table if not exists public.payments (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'NGN',
  status text not null default 'pending' check (status in ('pending', 'successful', 'failed', 'refunded')),
  provider text,
  provider_reference text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_business on public.payments(business_id);
create index if not exists idx_payments_order on public.payments(order_id);

-- -----------------------------------------------------------------------------
-- updated_at triggers for every new table
-- -----------------------------------------------------------------------------
drop trigger if exists categories_updated_at on public.categories;
create trigger categories_updated_at
before update on public.categories
for each row execute procedure public.update_updated_at_column();

drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at
before update on public.products
for each row execute procedure public.update_updated_at_column();

drop trigger if exists inventory_updated_at on public.inventory;
create trigger inventory_updated_at
before update on public.inventory
for each row execute procedure public.update_updated_at_column();

drop trigger if exists customers_updated_at on public.customers;
create trigger customers_updated_at
before update on public.customers
for each row execute procedure public.update_updated_at_column();

drop trigger if exists orders_updated_at on public.orders;
create trigger orders_updated_at
before update on public.orders
for each row execute procedure public.update_updated_at_column();

drop trigger if exists payments_updated_at on public.payments;
create trigger payments_updated_at
before update on public.payments
for each row execute procedure public.update_updated_at_column();

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================

alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.inventory enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;

-- Helper: is the current user a member of the given business?
create or replace function public.is_business_member(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_members bm
    where bm.business_id = p_business_id and bm.user_id = auth.uid()
  );
$$;

revoke execute on function public.is_business_member(uuid) from public, anon;
grant execute on function public.is_business_member(uuid) to authenticated;

-- CATEGORIES ----------------------------------------------------------------
drop policy if exists "categories viewable to business members" on public.categories;
create policy "categories viewable to business members"
on public.categories for select using (public.is_business_member(business_id));

drop policy if exists "categories can be inserted by business members" on public.categories;
create policy "categories can be inserted by business members"
on public.categories for insert with check (public.is_business_member(business_id));

drop policy if exists "categories can be updated by business members" on public.categories;
create policy "categories can be updated by business members"
on public.categories for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "categories can be deleted by owners" on public.categories;
create policy "categories can be deleted by owners"
on public.categories for delete using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = categories.business_id and bm.user_id = auth.uid() and bm.role = 'owner'
  )
);

-- PRODUCTS ------------------------------------------------------------------
drop policy if exists "products viewable to business members" on public.products;
create policy "products viewable to business members"
on public.products for select using (public.is_business_member(business_id));

drop policy if exists "products can be inserted by business members" on public.products;
create policy "products can be inserted by business members"
on public.products for insert with check (
  public.is_business_member(business_id)
  and (category_id is null or exists (
    select 1 from public.categories c where c.id = category_id and c.business_id = products.business_id
  ))
);

drop policy if exists "products can be updated by business members" on public.products;
create policy "products can be updated by business members"
on public.products for update using (public.is_business_member(business_id))
with check (
  public.is_business_member(business_id)
  and (category_id is null or exists (
    select 1 from public.categories c where c.id = category_id and c.business_id = products.business_id
  ))
);

drop policy if exists "products can be deleted by owners" on public.products;
create policy "products can be deleted by owners"
on public.products for delete using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = products.business_id and bm.user_id = auth.uid() and bm.role = 'owner'
  )
);

-- INVENTORY (client writes disabled; adjustments only via adjust_inventory RPC)
drop policy if exists "inventory viewable to business members" on public.inventory;
create policy "inventory viewable to business members"
on public.inventory for select using (public.is_business_member(business_id));

-- INVENTORY MOVEMENTS (writes only via RPC/triggers)
drop policy if exists "inventory_movements viewable to business members" on public.inventory_movements;
create policy "inventory_movements viewable to business members"
on public.inventory_movements for select using (public.is_business_member(business_id));

-- CUSTOMERS -----------------------------------------------------------------
drop policy if exists "customers viewable to business members" on public.customers;
create policy "customers viewable to business members"
on public.customers for select using (public.is_business_member(business_id));

drop policy if exists "customers can be inserted by business members" on public.customers;
create policy "customers can be inserted by business members"
on public.customers for insert with check (public.is_business_member(business_id));

drop policy if exists "customers can be updated by business members" on public.customers;
create policy "customers can be updated by business members"
on public.customers for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "customers can be deleted by owners" on public.customers;
create policy "customers can be deleted by owners"
on public.customers for delete using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = customers.business_id and bm.user_id = auth.uid() and bm.role = 'owner'
  )
);

-- ORDERS (writes only via RPC so totals/status are always server-computed)
drop policy if exists "orders viewable to business members" on public.orders;
create policy "orders viewable to business members"
on public.orders for select using (public.is_business_member(business_id));

-- ORDER ITEMS (writes only via RPC)
drop policy if exists "order_items viewable to business members" on public.order_items;
create policy "order_items viewable to business members"
on public.order_items for select using (public.is_business_member(business_id));

-- PAYMENTS (writes only via RPC)
drop policy if exists "payments viewable to business members" on public.payments;
create policy "payments viewable to business members"
on public.payments for select using (public.is_business_member(business_id));

-- =============================================================================
-- BUSINESS-CRITICAL RPCs
-- =============================================================================

-- -----------------------------------------------------------------------------
-- adjust_inventory: atomically change stock with validation + movement record.
-- Returns jsonb {ok, quantity, status, movement_id, error?, available?}.
-- -----------------------------------------------------------------------------
create or replace function public.adjust_inventory(
  p_business_id uuid,
  p_product_id uuid,
  p_delta integer,
  p_type text,
  p_reason text default null,
  p_reference_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_product_ok boolean;
  v_current integer;
  v_threshold integer;
  v_new integer;
  v_status text;
  v_movement_id uuid;
  v_inventory_id uuid;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if p_type not in ('RESTOCK', 'SALE', 'MANUAL_ADJUSTMENT', 'RETURN', 'CORRECTION') then
    return jsonb_build_object('ok', false, 'error', 'invalid_movement_type');
  end if;

  select exists (
    select 1 from public.products p where p.id = p_product_id and p.business_id = p_business_id
  ) into v_product_ok;
  if not v_product_ok then
    return jsonb_build_object('ok', false, 'error', 'product_not_found');
  end if;

  select id, quantity, low_stock_threshold into v_inventory_id, v_current, v_threshold
  from public.inventory where product_id = p_product_id and business_id = p_business_id for update;

  if v_inventory_id is null then
    v_current := 0;
    v_threshold := 5;
  end if;

  v_new := v_current + coalesce(p_delta, 0);
  if v_new < 0 then
    return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'available', v_current);
  end if;

  insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)
  values (p_business_id, p_product_id, v_new, v_threshold)
  on conflict (product_id) do update
    set quantity = excluded.quantity, updated_at = now()
  returning id into v_inventory_id;

  insert into public.inventory_movements
    (business_id, product_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor)
  values
    (p_business_id, p_product_id, v_current, v_new, p_delta, p_type, p_reason, p_reference_id, auth.uid())
  returning id into v_movement_id;

  v_status := case
    when v_new = 0 then 'out_of_stock'
    when v_new <= v_threshold then 'low_stock'
    else 'in_stock'
  end;

  return jsonb_build_object(
    'ok', true,
    'quantity', v_new,
    'status', v_status,
    'movement_id', v_movement_id
  );
end;
$$;

revoke execute on function public.adjust_inventory(uuid, uuid, integer, text, text, uuid) from public, anon;
grant execute on function public.adjust_inventory(uuid, uuid, integer, text, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- set_inventory_threshold: change the low-stock threshold for a product.
-- -----------------------------------------------------------------------------
create or replace function public.set_inventory_threshold(
  p_business_id uuid,
  p_product_id uuid,
  p_threshold integer
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_inventory_id uuid;
  v_quantity integer;
  v_status text;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if p_threshold is null or p_threshold < 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_threshold');
  end if;

  select id, quantity into v_inventory_id, v_quantity
  from public.inventory where product_id = p_product_id and business_id = p_business_id for update;

  if v_inventory_id is null then
    return jsonb_build_object('ok', false, 'error', 'product_not_found');
  end if;

  update public.inventory set low_stock_threshold = p_threshold, updated_at = now() where id = v_inventory_id;

  v_status := case
    when v_quantity = 0 then 'out_of_stock'
    when v_quantity <= p_threshold then 'low_stock'
    else 'in_stock'
  end;

  return jsonb_build_object('ok', true, 'low_stock_threshold', p_threshold, 'status', v_status);
end;
$$;

revoke execute on function public.set_inventory_threshold(uuid, uuid, integer) from public, anon;
grant execute on function public.set_inventory_threshold(uuid, uuid, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- create_order: validate products/customer, compute totals server-side, create
-- order (status pending; no stock deduction) + order_items with price snapshots.
-- Returns jsonb {ok, order_id, order_number, subtotal, discount, total, error?}.
-- -----------------------------------------------------------------------------
create or replace function public.create_order(
  p_business_id uuid,
  p_customer_id uuid,
  p_items jsonb,
  p_discount numeric default 0,
  p_notes text default null,
  p_currency text default 'NGN'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_customer_ok boolean;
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
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'items_required');
  end if;

  if p_customer_id is null then
    return jsonb_build_object('ok', false, 'error', 'customer_required');
  end if;

  select exists (
    select 1 from public.customers c where c.id = p_customer_id and c.business_id = p_business_id
  ) into v_customer_ok;
  if not v_customer_ok then
    return jsonb_build_object('ok', false, 'error', 'customer_not_found');
  end if;

  if coalesce(p_discount, 0) < 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_discount');
  end if;

  v_item_count := jsonb_array_length(p_items);

  for v_i in 0 .. v_item_count - 1 loop
    begin
      v_product_id := (jsonb_array_element(p_items, v_i) ->> 'product_id')::uuid;
      v_quantity := (jsonb_array_element(p_items, v_i) ->> 'quantity')::int;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'invalid_item');
    end;

    if v_quantity <= 0 then
      return jsonb_build_object('ok', false, 'error', 'invalid_item');
    end if;

    select name, price, status, availability into v_product_name, v_product_price, v_product_status, v_product_availability
    from public.products p
    where p.id = v_product_id and p.business_id = p_business_id;

    if v_product_name is null then
      return jsonb_build_object('ok', false, 'error', 'product_not_found');
    end if;

    if v_product_status <> 'active' or v_product_availability <> 'available' then
      return jsonb_build_object('ok', false, 'error', 'product_unavailable', 'product', v_product_name);
    end if;

    v_subtotal := v_subtotal + (v_product_price * v_quantity);
  end loop;

  if coalesce(p_discount, 0) > v_subtotal then
    return jsonb_build_object('ok', false, 'error', 'discount_exceeds_subtotal');
  end if;

  v_total := v_subtotal - coalesce(p_discount, 0);
  v_order_number := public.next_order_number();

  insert into public.orders
    (business_id, customer_id, order_number, status, payment_status, subtotal, discount, total, currency, notes)
  values
    (p_business_id, p_customer_id, v_order_number, 'pending', 'unpaid', v_subtotal, coalesce(p_discount, 0), v_total, coalesce(p_currency, 'NGN'), p_notes)
  returning id into v_order_id;

  for v_i in 0 .. v_item_count - 1 loop
    v_product_id := (jsonb_array_element(p_items, v_i) ->> 'product_id')::uuid;
    v_quantity := (jsonb_array_element(p_items, v_i) ->> 'quantity')::int;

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
    'discount', coalesce(p_discount, 0),
    'total', v_total
  );
end;
$$;

revoke execute on function public.create_order(uuid, uuid, jsonb, numeric, text, text) from public, anon;
grant execute on function public.create_order(uuid, uuid, jsonb, numeric, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- set_order_status: enforce the lifecycle and, when required, adjust stock.
--
--   pending  -> confirmed  : deduct stock (SALE movements); fails if insufficient
--   pending  -> cancelled  : no stock change
--   confirmed/processing/ready -> cancelled : restore stock (CORRECTION movements)
--   confirmed/processing/ready -> completed : no stock change
--
-- Returns jsonb {ok, order_id, status, error?, from?, to?}.
-- -----------------------------------------------------------------------------
create or replace function public.set_order_status(
  p_business_id uuid,
  p_order_id uuid,
  p_new_status text,
  p_notes text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_current text;
  v_order_id uuid;
  v_item record;
  v_inv integer;
  v_prev integer;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if p_new_status not in ('pending', 'confirmed', 'processing', 'ready', 'completed', 'cancelled') then
    return jsonb_build_object('ok', false, 'error', 'invalid_status');
  end if;

  select id, status into v_order_id, v_current
  from public.orders where id = p_order_id and business_id = p_business_id for update;

  if v_order_id is null then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_current = p_new_status then
    if p_notes is not null then
      update public.orders set notes = p_notes where id = p_order_id;
    end if;
    return jsonb_build_object('ok', true, 'order_id', v_order_id, 'status', v_current, 'unchanged', true);
  end if;

  if not (
    (v_current = 'pending' and p_new_status in ('confirmed', 'cancelled'))
    or (v_current = 'confirmed' and p_new_status in ('processing', 'ready', 'completed', 'cancelled'))
    or (v_current = 'processing' and p_new_status in ('ready', 'completed', 'cancelled'))
    or (v_current = 'ready' and p_new_status in ('completed', 'cancelled'))
  ) then
    return jsonb_build_object('ok', false, 'error', 'invalid_transition', 'from', v_current, 'to', p_new_status);
  end if;

  -- PENDING -> CONFIRMED: verify stock, then deduct.
  if v_current = 'pending' and p_new_status = 'confirmed' then
    for v_item in
      select product_id, quantity, product_name from public.order_items where order_id = p_order_id
    loop
      select quantity into v_inv
      from public.inventory where product_id = v_item.product_id and business_id = p_business_id for update;
      v_inv := coalesce(v_inv, 0);
      if v_inv < v_item.quantity then
        return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'product', v_item.product_name, 'available', v_inv);
      end if;
    end loop;

    for v_item in
      select product_id, quantity from public.order_items where order_id = p_order_id
    loop
      select quantity into v_inv
      from public.inventory where product_id = v_item.product_id and business_id = p_business_id for update;
      v_inv := coalesce(v_inv, 0);

      update public.inventory set quantity = v_inv - v_item.quantity, updated_at = now()
      where product_id = v_item.product_id and business_id = p_business_id;

      insert into public.inventory_movements
        (business_id, product_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor)
      values
        (p_business_id, v_item.product_id, v_inv, v_inv - v_item.quantity, -v_item.quantity, 'SALE', 'order_confirmed', p_order_id, auth.uid());
    end loop;
  end if;

  -- CONFIRMED/PROCESSING/READY -> CANCELLED: restore stock.
  if v_current in ('confirmed', 'processing', 'ready') and p_new_status = 'cancelled' then
    for v_item in
      select product_id, quantity from public.order_items where order_id = p_order_id
    loop
      select quantity into v_inv
      from public.inventory where product_id = v_item.product_id and business_id = p_business_id for update;
      v_inv := coalesce(v_inv, 0);
      v_prev := v_inv;

      insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)
      values (p_business_id, v_item.product_id, v_inv + v_item.quantity, 5)
      on conflict (product_id) do update
        set quantity = excluded.quantity, updated_at = now();

      insert into public.inventory_movements
        (business_id, product_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor)
      values
        (p_business_id, v_item.product_id, v_prev, v_prev + v_item.quantity, v_item.quantity, 'CORRECTION', 'order_cancelled_restock', p_order_id, auth.uid());
    end loop;
  end if;

  update public.orders set status = p_new_status, notes = coalesce(p_notes, notes) where id = p_order_id;

  return jsonb_build_object('ok', true, 'order_id', p_order_id, 'status', p_new_status);
end;
$$;

revoke execute on function public.set_order_status(uuid, uuid, text, text) from public, anon;
grant execute on function public.set_order_status(uuid, uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- set_payment_status: record payment state transitions in the payments ledger.
-- Manual entries use provider = 'manual'; a real provider plugs in later.
-- -----------------------------------------------------------------------------
create or replace function public.set_payment_status(
  p_business_id uuid,
  p_order_id uuid,
  p_new_status text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_current text;
  v_order_id uuid;
  v_amount numeric;
  v_currency text;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if p_new_status not in ('unpaid', 'pending', 'paid', 'failed', 'refunded') then
    return jsonb_build_object('ok', false, 'error', 'invalid_payment_status');
  end if;

  select id, payment_status, total, currency into v_order_id, v_current, v_amount, v_currency
  from public.orders where id = p_order_id and business_id = p_business_id for update;

  if v_order_id is null then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_current = p_new_status then
    return jsonb_build_object('ok', true, 'order_id', v_order_id, 'payment_status', v_current, 'unchanged', true);
  end if;

  if not (
    (v_current = 'unpaid' and p_new_status in ('pending', 'paid', 'failed'))
    or (v_current = 'pending' and p_new_status in ('paid', 'failed', 'unpaid'))
    or (v_current = 'paid' and p_new_status = 'refunded')
    or (v_current = 'failed' and p_new_status in ('pending', 'unpaid', 'paid'))
  ) then
    return jsonb_build_object('ok', false, 'error', 'invalid_payment_transition', 'from', v_current, 'to', p_new_status);
  end if;

  if p_new_status = 'paid' then
    insert into public.payments (business_id, order_id, amount, currency, status, provider, paid_at)
    values (p_business_id, p_order_id, v_amount, v_currency, 'successful', 'manual', now());
  elsif p_new_status = 'refunded' then
    insert into public.payments (business_id, order_id, amount, currency, status, provider)
    values (p_business_id, p_order_id, v_amount, v_currency, 'refunded', 'manual');
  end if;

  update public.orders set payment_status = p_new_status where id = p_order_id;

  return jsonb_build_object('ok', true, 'order_id', p_order_id, 'payment_status', p_new_status);
end;
$$;

revoke execute on function public.set_payment_status(uuid, uuid, text) from public, anon;
grant execute on function public.set_payment_status(uuid, uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- set_order_notes: update an order's notes without touching status or stock.
-- -----------------------------------------------------------------------------
create or replace function public.set_order_notes(
  p_business_id uuid,
  p_order_id uuid,
  p_notes text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_order_id uuid;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select id into v_order_id from public.orders
  where id = p_order_id and business_id = p_business_id for update;

  if v_order_id is null then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  update public.orders set notes = p_notes, updated_at = now() where id = p_order_id;

  return jsonb_build_object('ok', true, 'order_id', p_order_id);
end;
$$;

revoke execute on function public.set_order_notes(uuid, uuid, text) from public, anon;
grant execute on function public.set_order_notes(uuid, uuid, text) to authenticated;
