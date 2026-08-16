-- =============================================================================
-- 016_phase6_intelligence.sql
-- Phase 6: Product, Customer & Sales Intelligence.
--
-- Adds the intelligence foundation on top of Phase 2's canonical business
-- core WITHOUT destructively changing it:
--
--   product_variants     variant SKUs, per-variant price/cost, option
--                        combination (jsonb) and status. Variant rows
--                        automatically get their own inventory row.
--   product_attributes   arbitrary, queryable key/value attributes at product
--                        OR variant level. No provider-specific columns.
--   product_media        multiple ordered media references per product or
--                        variant (http(s) URLs only; no credentials ever).
--   products.cost_price  nullable selling-side cost input (NULL = unknown);
--                        margins are derived, never stored.
--   inventory.variant_id nullable — variant-level stock beside the existing
--                        product-level rows. The unique(product_id) constraint
--                        is replaced by two conditional unique indexes that
--                        preserve every Phase 2 invariant.
--   inventory_movements.variant_id nullable — variant-level movement traces.
--
-- RPCs added (security-definer, mirroring Phase 5):
--   connector_upsert_product_v2   strict superset of connector_upsert_product
--                                 that also maps cost, variants, attributes
--                                 and media in ONE atomic write. The Phase 5
--                                 v1 RPC is left untouched for compatibility.
--   adjust_variant_inventory      variant-level stock adjustment (mirrors
--                                 adjust_inventory).
--   get_product_relationships     deterministic co-occurrence aggregation over
--                                 completed/confirmed order history.
--
-- SKU uniqueness stays guaranteed ACROSS both products and product_variants
-- per business via triggers, so a variant can never silently shadow a product
-- SKU and vice versa. Conflicting SKUs surface as review in the connector
-- pipeline instead of silent overwrites.
--
-- Does NOT touch migrations 001-015 destructively. All 004/015 inventory
-- conflict targets are re-created with the same semantics against the new
-- conditional indexes so stock discipline is preserved.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. products.cost_price — nullable; unknown cost stays unknown (NULL).
-- -----------------------------------------------------------------------------
alter table public.products
  add column if not exists cost_price numeric(12, 2)
  check (cost_price is null or cost_price >= 0);

-- -----------------------------------------------------------------------------
-- 2. product_variants
-- -----------------------------------------------------------------------------
create table if not exists public.product_variants (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  sku text,
  name text,
  price numeric(12, 2) check (price is null or price >= 0),
  cost_price numeric(12, 2) check (cost_price is null or cost_price >= 0),
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  status text not null default 'active' check (status in ('active', 'inactive', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.product_variants.sku is
  'Variant SKU. Unique per business across products AND variants (partial unique index + cross-table trigger).';
comment on column public.product_variants.price is
  'Variant-level price override; NULL falls back to the parent product price.';
comment on column public.product_variants.cost_price is
  'Variant-level cost input; NULL = unknown. Margin is derived, never stored.';
comment on column public.product_variants.options is
  'Display-friendly option combination, e.g. {"color":"Black","size":"42"}.';

create index if not exists idx_product_variants_business on public.product_variants(business_id);
create index if not exists idx_product_variants_business_product on public.product_variants(business_id, product_id);
create index if not exists idx_product_variants_business_status on public.product_variants(business_id, status);

-- Deduplication guard: at most one variant per SKU within a business.
create unique index if not exists idx_product_variants_business_sku
  on public.product_variants(business_id, sku)
  where (sku is not null and sku <> '');

-- Every variant always has an inventory row (variant-level stock).
create or replace function public.create_variant_inventory()
returns trigger language plpgsql set search_path = public as $$
begin
  insert into public.inventory (business_id, product_id, variant_id, quantity, low_stock_threshold)
  values (new.business_id, new.product_id, new.id, 0, 5)
  on conflict (business_id, variant_id) where (variant_id is not null) do nothing;
  return new;
end;
$$;

drop trigger if exists product_variants_create_inventory on public.product_variants;
create trigger product_variants_create_inventory
after insert on public.product_variants
for each row execute function public.create_variant_inventory();

-- -----------------------------------------------------------------------------
-- 3. Cross-table SKU collision guards.
--    A product and a variant may never share a SKU within a business. The
--    partial unique indexes cover each table internally; these triggers cover
--    the cross-table case so a variant can never silently shadow a product.
-- -----------------------------------------------------------------------------
create or replace function public.assert_product_sku_variant_free()
returns trigger language plpgsql set search_path = public as $$
declare
  v_sku text;
begin
  v_sku := nullif(btrim(coalesce(new.sku, '')), '');
  if v_sku is not null and exists (
    select 1 from public.product_variants pv
    where pv.business_id = new.business_id and pv.sku = v_sku
  ) then
    raise exception 'SKU "%" is already used by a product variant in this business.', v_sku;
  end if;
  return new;
end;
$$;

drop trigger if exists products_sku_variant_collision on public.products;
create trigger products_sku_variant_collision
before insert or update of sku on public.products
for each row execute function public.assert_product_sku_variant_free();

create or replace function public.assert_variant_sku_product_free()
returns trigger language plpgsql set search_path = public as $$
declare
  v_sku text;
begin
  v_sku := nullif(btrim(coalesce(new.sku, '')), '');
  if v_sku is not null and exists (
    select 1 from public.products p
    where p.business_id = new.business_id and p.sku = v_sku
  ) then
    raise exception 'SKU "%" is already used by a product in this business.', v_sku;
  end if;
  return new;
end;
$$;

drop trigger if exists product_variants_sku_product_collision on public.product_variants;
create trigger product_variants_sku_product_collision
before insert or update of sku on public.product_variants
for each row execute function public.assert_variant_sku_product_free();

-- -----------------------------------------------------------------------------
-- 4. inventory.variant_id + conditional unique indexes.
--    Product-level rows keep (business_id, product_id) unique when
--    variant_id IS NULL; variant rows are unique on (business_id, variant_id).
--    This preserves every Phase 2 invariant and every existing movement.
-- -----------------------------------------------------------------------------
alter table public.inventory
  add column if not exists variant_id uuid
  references public.product_variants(id) on delete cascade;

alter table public.inventory_movements
  add column if not exists variant_id uuid
  references public.product_variants(id) on delete set null;

alter table public.inventory drop constraint if exists inventory_product_id_key;

create unique index if not exists idx_inventory_product_unique
  on public.inventory(business_id, product_id)
  where (variant_id is null);

create unique index if not exists idx_inventory_variant_unique
  on public.inventory(business_id, variant_id)
  where (variant_id is not null);

-- Re-create the Phase 2 inventory functions against the new conflict targets.
-- Behavior for product-level rows is unchanged.
create or replace function public.create_product_inventory()
returns trigger language plpgsql set search_path = public as $$
begin
  insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)
  values (new.business_id, new.id, 0, 5)
  on conflict (business_id, product_id) where (variant_id is null) do nothing;
  return new;
end;
$$;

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
  from public.inventory
  where product_id = p_product_id and business_id = p_business_id and variant_id is null
  for update;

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
  on conflict (business_id, product_id) where (variant_id is null) do update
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
  from public.inventory
  where product_id = p_product_id and business_id = p_business_id and variant_id is null
  for update;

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

-- Order lifecycle stock math targets product-level rows only (orders reference
-- products, not variants). Same semantics as before for product stock.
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
      from public.inventory
      where product_id = v_item.product_id and business_id = p_business_id and variant_id is null
      for update;
      v_inv := coalesce(v_inv, 0);
      if v_inv < v_item.quantity then
        return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'product', v_item.product_name, 'available', v_inv);
      end if;
    end loop;

    for v_item in
      select product_id, quantity from public.order_items where order_id = p_order_id
    loop
      select quantity into v_inv
      from public.inventory
      where product_id = v_item.product_id and business_id = p_business_id and variant_id is null
      for update;
      v_inv := coalesce(v_inv, 0);

      update public.inventory set quantity = v_inv - v_item.quantity, updated_at = now()
      where product_id = v_item.product_id and business_id = p_business_id and variant_id is null;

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
      from public.inventory
      where product_id = v_item.product_id and business_id = p_business_id and variant_id is null
      for update;
      v_inv := coalesce(v_inv, 0);
      v_prev := v_inv;

      insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)
      values (p_business_id, v_item.product_id, v_inv + v_item.quantity, 5)
      on conflict (business_id, product_id) where (variant_id is null) do update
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

-- Phase 5 canonical inventory upsert now targets the conditional product index.
-- Behavior for product-level rows is unchanged.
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
  on conflict (business_id, product_id) where (variant_id is null) do update
    set quantity = excluded.quantity,
        low_stock_threshold = excluded.low_stock_threshold,
        updated_at = now()
  returning id into v_inventory_id;

  return jsonb_build_object('ok', true, 'id', v_inventory_id, 'product_id', p_product_id, 'quantity', p_quantity);
end;
$$;

revoke execute on function public.connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer) to service_role;

-- -----------------------------------------------------------------------------
-- 5. product_attributes — arbitrary key/value, product OR variant level.
-- -----------------------------------------------------------------------------
create table if not exists public.product_attributes (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete cascade,
  name text not null,
  value text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_attributes_single_target check (
    (product_id is not null)::int + (variant_id is not null)::int = 1
  )
);

comment on table public.product_attributes is
  'Arbitrary, queryable key/value attributes. A row targets exactly one product OR one variant.';

create index if not exists idx_product_attributes_business on public.product_attributes(business_id);
create index if not exists idx_product_attributes_business_product on public.product_attributes(business_id, product_id);
create index if not exists idx_product_attributes_business_variant on public.product_attributes(business_id, variant_id);

-- One attribute per (business, product, name) and per (business, variant, name).
create unique index if not exists idx_product_attributes_product_name
  on public.product_attributes(business_id, product_id, name)
  where (variant_id is null);
create unique index if not exists idx_product_attributes_variant_name
  on public.product_attributes(business_id, variant_id, name)
  where (product_id is null);

-- -----------------------------------------------------------------------------
-- 6. product_media — multiple ordered media references per product/variant.
-- -----------------------------------------------------------------------------
create table if not exists public.product_media (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete cascade,
  url text not null,
  media_type text not null default 'image' check (media_type in ('image', 'video', 'other')),
  alt_text text,
  position integer not null default 0 check (position >= 0),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_media_single_target check (
    (product_id is not null)::int + (variant_id is not null)::int = 1
  )
);

comment on table public.product_media is
  'Ordered media references. Only http(s) URL references are stored — never credentials, never raw files.';

create index if not exists idx_product_media_business on public.product_media(business_id);
create index if not exists idx_product_media_business_product on public.product_media(business_id, product_id, position);
create index if not exists idx_product_media_business_variant on public.product_media(business_id, variant_id, position);

-- -----------------------------------------------------------------------------
-- 7. RPC: adjust_variant_inventory — variant-level stock adjustment.
-- -----------------------------------------------------------------------------
create or replace function public.adjust_variant_inventory(
  p_business_id uuid,
  p_variant_id uuid,
  p_delta integer,
  p_type text,
  p_reason text default null,
  p_reference_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_variant_ok boolean;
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
    select 1 from public.product_variants pv
    where pv.id = p_variant_id and pv.business_id = p_business_id
  ) into v_variant_ok;
  if not v_variant_ok then
    return jsonb_build_object('ok', false, 'error', 'variant_not_found');
  end if;

  select id, quantity, low_stock_threshold into v_inventory_id, v_current, v_threshold
  from public.inventory
  where variant_id = p_variant_id and business_id = p_business_id
  for update;

  if v_inventory_id is null then
    v_current := 0;
    v_threshold := 5;
  end if;

  v_new := v_current + coalesce(p_delta, 0);
  if v_new < 0 then
    return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'available', v_current);
  end if;

  select product_id into v_inventory_id from public.product_variants where id = p_variant_id;

  insert into public.inventory (business_id, product_id, variant_id, quantity, low_stock_threshold)
  values (p_business_id, v_inventory_id, p_variant_id, v_new, v_threshold)
  on conflict (business_id, variant_id) where (variant_id is not null) do update
    set quantity = excluded.quantity, updated_at = now()
  returning id into v_inventory_id;

  insert into public.inventory_movements
    (business_id, product_id, variant_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor)
  values
    (p_business_id, v_inventory_id, p_variant_id, v_current, v_new, p_delta, p_type, p_reason, p_reference_id, auth.uid())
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

revoke execute on function public.adjust_variant_inventory(uuid, uuid, integer, text, text, uuid) from public, anon;
grant execute on function public.adjust_variant_inventory(uuid, uuid, integer, text, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. RPC: get_product_relationships — deterministic co-occurrence over order
--    history. Security-definer but guards on business membership and always
--    filters by business_id, so cross-tenant data can never leak.
-- -----------------------------------------------------------------------------
create or replace function public.get_product_relationships(
  p_business_id uuid,
  p_product_id uuid,
  p_limit integer default 10
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_result jsonb;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', t.product_id,
    'product_name', t.product_name,
    'cooccurrences', t.cooccurrences
  )), '[]'::jsonb)
  into v_result
  from (
    select oi2.product_id as product_id,
           max(p2.name) as product_name,
           count(distinct oi2.order_id) as cooccurrences
    from public.order_items oi1
    join public.order_items oi2
      on oi2.order_id = oi1.order_id
     and oi2.product_id is distinct from oi1.product_id
    join public.orders o on o.id = oi1.order_id
    left join public.products p2 on p2.id = oi2.product_id
    where oi1.product_id = p_product_id
      and o.business_id = p_business_id
      and o.status in ('confirmed', 'processing', 'ready', 'completed')
    group by oi2.product_id
    order by cooccurrences desc
    limit p_limit
  ) t;

  return jsonb_build_object('ok', true, 'data', v_result);
end;
$$;

revoke execute on function public.get_product_relationships(uuid, uuid, integer) from public, anon;
grant execute on function public.get_product_relationships(uuid, uuid, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 9. RPC: connector_upsert_product_v2 — Phase 5 superset with cost, variants,
--    attributes and media in ONE atomic write. v1 is untouched.
-- -----------------------------------------------------------------------------
create or replace function public.connector_upsert_product_v2(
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
  v_cost numeric;
  v_category_id uuid;
  v_product_id uuid;
  v_created boolean;
  v_variants jsonb;
  v_variant jsonb;
  v_variant_count int;
  v_vi int;
  v_v_sku text;
  v_v_name text;
  v_v_price numeric;
  v_v_cost numeric;
  v_v_options jsonb;
  v_variant_id uuid;
  v_variant_created boolean;
  v_variant_results jsonb := '[]'::jsonb;
  v_attributes jsonb;
  v_ak text;
  v_attr_value text;
  v_media jsonb;
  v_media_count int;
  v_mi int;
  v_m_url text;
  v_m_type text;
  v_m_alt text;
  v_m_position int;
  v_m_primary boolean;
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

  v_cost := nullif(p_payload ->> 'cost', '');
  if v_cost is not null then
    begin
      v_cost := v_cost::numeric;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'invalid_cost', 'code', 'CONNECTOR_INVALID_COST');
    end;
    if v_cost < 0 or v_cost > 999999999 then
      return jsonb_build_object('ok', false, 'error', 'invalid_cost', 'code', 'CONNECTOR_INVALID_COST');
    end if;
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

  -- Upsert the product itself (same Phase 5 semantics + cost_price).
  begin
    if v_sku is not null then
      insert into public.products
        (business_id, category_id, name, description, sku, price, currency, images, cost_price)
      values
        (p_business_id, v_category_id, v_name, v_description, v_sku, v_price, v_currency, v_images, v_cost)
      on conflict (business_id, sku) where (sku is not null and sku <> '') do update
        set category_id = excluded.category_id,
            name = excluded.name,
            description = excluded.description,
            price = excluded.price,
            currency = excluded.currency,
            images = excluded.images,
            cost_price = excluded.cost_price,
            status = 'active',
            availability = 'available',
            updated_at = now()
      returning id, (xmax = 0) into v_product_id, v_created;
    else
      insert into public.products
        (business_id, category_id, name, description, sku, price, currency, images, cost_price)
      values
        (p_business_id, v_category_id, v_name, v_description, null, v_price, v_currency, v_images, v_cost)
      returning id into v_product_id;
      v_created := true;
    end if;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'duplicate', 'code', 'CONNECTOR_DUPLICATE_PRODUCT');
  when raise_exception then
    -- Cross-table SKU guard: a variant already owns this SKU.
    return jsonb_build_object('ok', false, 'error', 'sku_conflict', 'code', 'CONNECTOR_SKU_CONFLICT');
  end;

  -- Variants: matched by sku, else by option combination; upsert in place.
  v_variants := coalesce(p_payload -> 'variants', '[]'::jsonb);
  if jsonb_typeof(v_variants) <> 'array' or jsonb_array_length(v_variants) > 50 then
    return jsonb_build_object('ok', false, 'error', 'invalid_variants', 'code', 'CONNECTOR_INVALID_VARIANTS');
  end if;
  v_variant_count := jsonb_array_length(v_variants);

  for v_vi in 0 .. v_variant_count - 1 loop
    v_variant := jsonb_array_element(v_variants, v_vi);
    v_v_sku := nullif(btrim(coalesce(v_variant ->> 'sku', '')), '');
    v_v_name := nullif(v_variant ->> 'name', '');
    v_v_price := nullif(v_variant ->> 'price', '');
    if v_v_price is not null then
      begin
        v_v_price := v_v_price::numeric;
      exception when others then
        v_variant_results := v_variant_results || jsonb_build_object(
          'ok', false, 'sku', v_v_sku, 'error', 'invalid_price', 'code', 'CONNECTOR_INVALID_PRICE'
        );
        continue;
      end;
      if v_v_price < 0 or v_v_price > 999999999 then
        v_variant_results := v_variant_results || jsonb_build_object(
          'ok', false, 'sku', v_v_sku, 'error', 'invalid_price', 'code', 'CONNECTOR_INVALID_PRICE'
        );
        continue;
      end if;
    end if;
    v_v_cost := nullif(v_variant ->> 'cost', '');
    if v_v_cost is not null then
      begin
        v_v_cost := v_v_cost::numeric;
      exception when others then
        v_variant_results := v_variant_results || jsonb_build_object(
          'ok', false, 'sku', v_v_sku, 'error', 'invalid_cost', 'code', 'CONNECTOR_INVALID_COST'
        );
        continue;
      end;
      if v_v_cost < 0 or v_v_cost > 999999999 then
        v_variant_results := v_variant_results || jsonb_build_object(
          'ok', false, 'sku', v_v_sku, 'error', 'invalid_cost', 'code', 'CONNECTOR_INVALID_COST'
        );
        continue;
      end if;
    end if;
    v_v_options := coalesce(v_variant -> 'options', '{}'::jsonb);
    if jsonb_typeof(v_v_options) <> 'object' then
      v_variant_results := v_variant_results || jsonb_build_object(
        'ok', false, 'sku', v_v_sku, 'error', 'invalid_options', 'code', 'CONNECTOR_INVALID_OPTIONS'
      );
      continue;
    end if;
    if v_v_name is not null and length(v_v_name) > 200 then
      v_variant_results := v_variant_results || jsonb_build_object(
        'ok', false, 'sku', v_v_sku, 'error', 'invalid_name', 'code', 'CONNECTOR_INVALID_NAME'
      );
      continue;
    end if;

    v_variant_id := null;
    v_variant_created := false;
    if v_v_sku is not null then
      select id into v_variant_id
      from public.product_variants
      where business_id = p_business_id and sku = v_v_sku
      limit 1;
    end if;
    if v_variant_id is null then
      select id into v_variant_id
      from public.product_variants
      where business_id = p_business_id and product_id = v_product_id and options = v_v_options
      limit 1;
    end if;

    begin
      if v_variant_id is null then
        insert into public.product_variants (business_id, product_id, sku, name, price, cost_price, options)
        values (p_business_id, v_product_id, v_v_sku, v_v_name, v_v_price, v_v_cost, v_v_options)
        returning id into v_variant_id;
        v_variant_created := true;
      else
        update public.product_variants
        set name = coalesce(v_v_name, name),
            price = coalesce(v_v_price, price),
            cost_price = coalesce(v_v_cost, cost_price),
            options = coalesce(v_v_options, options),
            status = 'active',
            updated_at = now()
        where id = v_variant_id;
      end if;
    exception when unique_violation or raise_exception then
      v_variant_id := null;
      v_variant_created := false;
    end;

    if v_variant_id is null then
      v_variant_results := v_variant_results || jsonb_build_object(
        'ok', false, 'sku', v_v_sku, 'error', 'sku_conflict', 'code', 'CONNECTOR_VARIANT_SKU_CONFLICT'
      );
    else
      v_variant_results := v_variant_results || jsonb_build_object(
        'ok', true, 'id', v_variant_id, 'sku', v_v_sku, 'created', v_variant_created, 'updated', not v_variant_created
      );
    end if;
  end loop;

  -- Attributes: upsert by (product, name).
  v_attributes := coalesce(p_payload -> 'attributes', '{}'::jsonb);
  if jsonb_typeof(v_attributes) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_attributes', 'code', 'CONNECTOR_INVALID_ATTRIBUTES');
  end if;
  for v_ak, v_attr_value in select key, value from jsonb_each_text(v_attributes) loop
    if length(v_ak) > 100 or length(v_attr_value) > 500 then
      return jsonb_build_object('ok', false, 'error', 'invalid_attributes', 'code', 'CONNECTOR_INVALID_ATTRIBUTES');
    end if;
    insert into public.product_attributes (business_id, product_id, name, value)
    values (p_business_id, v_product_id, v_ak, v_attr_value)
    on conflict (business_id, product_id, name) where (variant_id is null)
    do update set value = excluded.value, updated_at = now();
  end loop;

  -- Media: replace-all for the product (idempotent; media has no natural key).
  v_media := coalesce(p_payload -> 'media', '[]'::jsonb);
  if jsonb_typeof(v_media) <> 'array' or jsonb_array_length(v_media) > 24 then
    return jsonb_build_object('ok', false, 'error', 'invalid_media', 'code', 'CONNECTOR_INVALID_MEDIA');
  end if;
  v_media_count := jsonb_array_length(v_media);

  delete from public.product_media
  where business_id = p_business_id and product_id = v_product_id and variant_id is null;

  for v_mi in 0 .. v_media_count - 1 loop
    v_m_url := nullif(btrim(coalesce(jsonb_array_element(v_media, v_mi) ->> 'url', '')), '');
    if v_m_url is null or length(v_m_url) > 2048 or left(v_m_url, 4) <> 'http' then
      continue;
    end if;
    v_m_type := coalesce(nullif(jsonb_array_element(v_media, v_mi) ->> 'media_type', ''), 'image');
    if v_m_type not in ('image', 'video', 'other') then
      v_m_type := 'other';
    end if;
    v_m_alt := nullif(jsonb_array_element(v_media, v_mi) ->> 'alt_text', '');
    if v_m_alt is not null and length(v_m_alt) > 300 then
      v_m_alt := left(v_m_alt, 300);
    end if;
    begin
      v_m_position := coalesce((jsonb_array_element(v_media, v_mi) ->> 'position')::int, v_mi);
    exception when others then
      v_m_position := v_mi;
    end;
    if v_m_position < 0 then
      v_m_position := v_mi;
    end if;
    v_m_primary := coalesce((jsonb_array_element(v_media, v_mi) ->> 'is_primary')::boolean, false);

    insert into public.product_media
      (business_id, product_id, url, media_type, alt_text, position, is_primary)
    values
      (p_business_id, v_product_id, v_m_url, v_m_type, v_m_alt, v_m_position, v_m_primary);
  end loop;

  return jsonb_build_object(
    'ok', true,
    'id', v_product_id,
    'created', coalesce(v_created, false),
    'updated', not coalesce(v_created, false),
    'variants', v_variant_results
  );
end;
$$;

revoke execute on function public.connector_upsert_product_v2(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_upsert_product_v2(uuid, uuid, text, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 10. Row level security.
--     Members read intelligence data; managers perform the consequential
--     mutations (variants, attributes, media, cost). Product cost_price is
--     additionally gated at the API layer (manager-only PATCH).
-- -----------------------------------------------------------------------------
alter table public.product_variants enable row level security;
alter table public.product_attributes enable row level security;
alter table public.product_media enable row level security;

drop policy if exists "product_variants viewable to business members" on public.product_variants;
create policy "product_variants viewable to business members"
  on public.product_variants
  for select using (public.is_business_member(business_id));

drop policy if exists "product_variants manageable by owners and admins" on public.product_variants;
create policy "product_variants manageable by owners and admins"
  on public.product_variants
  for all using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

drop policy if exists "product_attributes viewable to business members" on public.product_attributes;
create policy "product_attributes viewable to business members"
  on public.product_attributes
  for select using (public.is_business_member(business_id));

drop policy if exists "product_attributes manageable by owners and admins" on public.product_attributes;
create policy "product_attributes manageable by owners and admins"
  on public.product_attributes
  for all using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

drop policy if exists "product_media viewable to business members" on public.product_media;
create policy "product_media viewable to business members"
  on public.product_media
  for select using (public.is_business_member(business_id));

drop policy if exists "product_media manageable by owners and admins" on public.product_media;
create policy "product_media manageable by owners and admins"
  on public.product_media
  for all using (public.is_business_manager(business_id))
  with check (public.is_business_manager(business_id));

-- -----------------------------------------------------------------------------
-- 11. updated_at triggers for the new mutable tables.
-- -----------------------------------------------------------------------------
drop trigger if exists product_variants_updated_at on public.product_variants;
create trigger product_variants_updated_at
  before update on public.product_variants
  for each row execute procedure public.update_updated_at_column();

drop trigger if exists product_attributes_updated_at on public.product_attributes;
create trigger product_attributes_updated_at
  before update on public.product_attributes
  for each row execute procedure public.update_updated_at_column();

drop trigger if exists product_media_updated_at on public.product_media;
create trigger product_media_updated_at
  before update on public.product_media
  for each row execute procedure public.update_updated_at_column();
