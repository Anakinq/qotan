-- Migration 024: AI-initiated payments (Phase 3.1/3.2)
--
-- Trusted, server-side RPCs that record a payment intent (a pending row in the
-- payments ledger carrying the provider reference) and finalize it once the
-- provider confirms. These are invoked by the AI gateway (create_payment_link)
-- and by the Paystack webhook — never by an end-user session — so they are
-- granted to the service role only.
--
-- The amount is ALWAYS read from the order server-side. A caller cannot inject
-- or influence the amount, which keeps "compute money from the order, never from
-- the model or the customer" true at the database boundary.

-- Idempotency / lookup index for webhook reconciliation by provider reference.
create index if not exists idx_payments_provider_reference
  on public.payments (provider, provider_reference);

-- ---------------------------------------------------------------------------
-- record_payment_intent: create a pending payment for an order, computing the
-- amount and currency from the order itself.
-- ---------------------------------------------------------------------------
create or replace function public.record_payment_intent(
  p_business_id uuid,
  p_order_id uuid,
  p_provider text,
  p_provider_reference text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_payment_id uuid;
begin
  if p_provider is null or length(btrim(p_provider)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_provider');
  end if;

  if p_provider_reference is null or length(btrim(p_provider_reference)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_reference');
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and business_id = p_business_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  if v_order.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'order_cancelled');
  end if;

  if v_order.payment_status in ('paid', 'refunded') then
    return jsonb_build_object('ok', false, 'error', 'already_paid');
  end if;

  insert into public.payments (business_id, order_id, amount, currency, status, provider, provider_reference)
  values (p_business_id, p_order_id, v_order.total, v_order.currency, 'pending', p_provider, p_provider_reference)
  returning id into v_payment_id;

  -- Reflect "awaiting payment" on the order without disturbing a paid order.
  if v_order.payment_status in ('unpaid', 'failed') then
    update public.orders
    set payment_status = 'pending', updated_at = now()
    where id = p_order_id and business_id = p_business_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_id', v_payment_id,
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'amount', v_order.total,
    'currency', v_order.currency,
    'provider_reference', p_provider_reference
  );
end;
$$;

revoke all on function public.record_payment_intent(uuid, uuid, text, text) from public;
revoke all on function public.record_payment_intent(uuid, uuid, text, text) from anon;
revoke all on function public.record_payment_intent(uuid, uuid, text, text) from authenticated;
grant execute on function public.record_payment_intent(uuid, uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- finalize_payment: settle a previously-recorded intent. Idempotent by
-- (business, provider, reference). On success the order becomes 'paid'; on
-- failure a still-pending order becomes 'failed'. A paid order is never
-- downgraded.
-- ---------------------------------------------------------------------------
create or replace function public.finalize_payment(
  p_business_id uuid,
  p_provider text,
  p_provider_reference text,
  p_status text,
  p_paid_at timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
  v_previous_status text;
  v_order_payment_status text;
begin
  if p_status not in ('successful', 'failed') then
    return jsonb_build_object('ok', false, 'error', 'invalid_status');
  end if;

  select * into v_payment
  from public.payments
  where business_id = p_business_id
    and provider = p_provider
    and provider_reference = p_provider_reference
  order by created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'payment_not_found');
  end if;

  if v_payment.status = 'successful' and p_status = 'successful' then
    return jsonb_build_object(
      'ok', true,
      'unchanged', true,
      'payment_id', v_payment.id,
      'order_id', v_payment.order_id,
      'payment_status', 'paid'
    );
  end if;

  v_previous_status := v_payment.status;

  update public.payments
  set status = p_status,
      paid_at = case when p_status = 'successful' then coalesce(p_paid_at, now()) else paid_at end,
      updated_at = now()
  where id = v_payment.id;

  if p_status = 'successful' then
    update public.orders
    set payment_status = 'paid', updated_at = now()
    where id = v_payment.order_id
      and business_id = p_business_id
      and payment_status not in ('paid', 'refunded');

    v_order_payment_status := 'paid';
  else
    -- Only move a still-pending order to failed; never downgrade a paid one.
    if v_previous_status = 'pending' then
      update public.orders
      set payment_status = 'failed', updated_at = now()
      where id = v_payment.order_id
        and business_id = p_business_id
        and payment_status = 'pending';
    end if;

    v_order_payment_status := 'failed';
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_id', v_payment.id,
    'order_id', v_payment.order_id,
    'payment_status', v_order_payment_status
  );
end;
$$;

revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from public;
revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from anon;
revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from authenticated;
grant execute on function public.finalize_payment(uuid, text, text, text, timestamptz) to service_role;
