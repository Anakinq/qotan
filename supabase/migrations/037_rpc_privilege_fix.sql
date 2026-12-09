-- Migration 037: reassert server-only EXECUTE privileges for trusted RPCs.
--
-- Business-facing RPCs are intentionally omitted here. Functions such as
-- is_business_member, create_order, set_order_status, adjust_inventory,
-- adjust_variant_inventory and get_product_relationships are callable by
-- authenticated members and enforce membership/role checks with auth.uid().
-- Revoking authenticated access would break both RLS policies and those flows.

-- Payment settlement and stock confirmation are server-only.
revoke all on function public.record_payment_intent(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_payment_intent(uuid, uuid, text, text) to service_role;

revoke all on function public.finalize_payment(uuid, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.finalize_payment(uuid, text, text, text, timestamptz) to service_role;

revoke all on function public.confirm_order_stock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.confirm_order_stock(uuid, uuid) to service_role;

-- Trigger entry point. Function EXECUTE is not the authorization mechanism
-- for firing its trigger, but keep direct invocation unavailable to clients.
revoke all on function public.start_default_subscription() from public, anon, authenticated;
grant execute on function public.start_default_subscription() to service_role;

-- Vault helpers must only be called by trusted server-side code.
revoke all on function public.create_secret(text, text) from public, anon, authenticated;
grant execute on function public.create_secret(text, text) to service_role;

revoke all on function public.get_business_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.get_business_secret(uuid, text) to service_role;

revoke all on function public.get_channel_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_channel_secret(uuid) to service_role;

revoke all on function public.get_channel_outbound_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_channel_outbound_secret(uuid) to service_role;

revoke all on function public.get_connector_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_connector_secret(uuid) to service_role;

-- Connector synchronization performs tenant-scoped mutations through service code.
revoke all on function public.connector_connection_available(uuid, uuid) from public, anon, authenticated;
grant execute on function public.connector_connection_available(uuid, uuid) to service_role;

revoke all on function public.connector_upsert_product(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_upsert_product(uuid, uuid, text, jsonb) to service_role;

revoke all on function public.connector_upsert_product_v2(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_upsert_product_v2(uuid, uuid, text, jsonb) to service_role;

revoke all on function public.connector_upsert_customer(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_upsert_customer(uuid, uuid, text, jsonb) to service_role;

revoke all on function public.connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer) to service_role;

revoke all on function public.connector_import_order(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.connector_import_order(uuid, uuid, text, jsonb) to service_role;

-- Platform role predicates are needed by authenticated RLS and app checks.
revoke all on function public.is_platform_owner() from public, anon;
grant execute on function public.is_platform_owner() to authenticated;

revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

