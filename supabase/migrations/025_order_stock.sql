-- Migration 025: confirm order stock on payment (Phase 3.2)
--
-- When a Paystack payment settles, the webhook confirms the order's stock. The
-- normal set_order_status RPC cannot be used from the webhook because it checks
-- public.is_business_member(auth.uid()) and a service-role call has no end-user
-- identity. This RPC performs the same atomic pending -> confirmed stock check
-- and SALE deduction without the member gate, and is granted to the service role
-- only. It is a no-op (skipped) for orders that are not pending, so it can never
-- double-deduct stock.

create or replace function public.confirm_order_stock(
  p_business_id uuid,
  p_order_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_item record;
  v_inv integer;
begin
  select status into v_status
  from public.orders
  where id = p_order_id and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'order_cancelled');
  end if;

  if v_status <> 'pending' then
    return jsonb_build_object('ok', true, 'skipped', true, 'status', v_status);
  end if;

  -- Verify sufficient stock for every line before deducting anything.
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

    update public.inventory
    set quantity = v_inv - v_item.quantity, updated_at = now()
    where product_id = v_item.product_id and business_id = p_business_id;

    insert into public.inventory_movements
      (business_id, product_id, previous_quantity, new_quantity, change, type, reason, reference_id, actor)
    values
      (p_business_id, v_item.product_id, v_inv, v_inv - v_item.quantity, -v_item.quantity, 'SALE', 'order_paid', p_order_id, null);
  end loop;

  update public.orders set status = 'confirmed', updated_at = now() where id = p_order_id;

  return jsonb_build_object('ok', true, 'order_id', p_order_id, 'status', 'confirmed');
end;
$$;

revoke all on function public.confirm_order_stock(uuid, uuid) from public;
revoke all on function public.confirm_order_stock(uuid, uuid) from anon;
revoke all on function public.confirm_order_stock(uuid, uuid) from authenticated;
grant execute on function public.confirm_order_stock(uuid, uuid) to service_role;
