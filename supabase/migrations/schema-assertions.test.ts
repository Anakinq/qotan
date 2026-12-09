import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const migrationsDir = join(process.cwd(), 'supabase', 'migrations')

function readMigration(name: string) {
  return readFileSync(join(migrationsDir, name), 'utf8')
}

describe('migration schema assertions', () => {
  it('001 creates the core foundation tables', () => {
    const sql = readMigration('001_foundation_tables.sql')

    expect(sql).toContain('create table if not exists public.profiles')
    expect(sql).toContain('create table if not exists public.businesses')
    expect(sql).toContain('create table if not exists public.business_members')
    expect(sql).toContain('enable row level security')
  })

  it('003 adds businesses.owner_id as a required column', () => {
    const sql = readMigration('003_foundation_repair.sql')

    expect(sql).toContain('add column if not exists owner_id')
    expect(sql).toContain('alter column owner_id set not null')
    expect(sql).toContain('businesses_owner_id_fkey')
  })

  it('003 creates the integration tables with tenant-scoped RLS', () => {
    const sql = readMigration('003_foundation_repair.sql')

    expect(sql).toContain('create table if not exists public.integration_connections')
    expect(sql).toContain('create table if not exists public.integration_audit_logs')
    expect(sql).toContain('create policy "integration_connections viewable to business members"')
    expect(sql).toContain('create policy "integration_audit_logs viewable to business members"')
  })

  it('003 guards the last owner at the database level', () => {
    const sql = readMigration('003_foundation_repair.sql')

    expect(sql).toContain('protect_last_business_owner')
    expect(sql).toContain('cannot_remove_last_owner')
    expect(sql).toContain('before update or delete on public.business_members')
  })

  it('003 prevents owner assignment through client RLS', () => {
    const sql = readMigration('003_foundation_repair.sql')

    expect(sql).toContain("business_members.role in ('admin', 'staff')")
  })

  it('003 exposes Vault RPCs to the service role only', () => {
    const sql = readMigration('003_foundation_repair.sql')

    expect(sql).toContain('create or replace function public.create_secret')
    expect(sql).toContain('create or replace function public.get_business_secret')
    expect(sql).toContain('revoke execute on function public.create_secret(text, text) from public')
    expect(sql).toContain('grant execute on function public.create_secret(text, text) to service_role')
    expect(sql).toContain('grant execute on function public.get_business_secret(uuid, text) to service_role')
  })

  it('042 stores the WhatsApp Meta App Secret separately and exposes it only to service_role', () => {
    const sql = readMigration('042_whatsapp_meta_app_secret.sql')

    expect(sql).toContain('add column if not exists meta_app_secret_id uuid')
    expect(sql).toContain('references vault.secrets(id) on delete set null')
    expect(sql).toContain('create or replace function public.get_channel_meta_app_secret')
    expect(sql).toContain('revoke execute on function public.get_channel_meta_app_secret(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.get_channel_meta_app_secret(uuid) to service_role')
  })

  it('004 creates every Phase 2 business-core table', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('create extension if not exists pg_trgm')
    expect(sql).toContain('create table if not exists public.categories')
    expect(sql).toContain('create table if not exists public.products')
    expect(sql).toContain('create table if not exists public.inventory')
    expect(sql).toContain('create table if not exists public.inventory_movements')
    expect(sql).toContain('create table if not exists public.customers')
    expect(sql).toContain('create table if not exists public.orders')
    expect(sql).toContain('create table if not exists public.order_items')
    expect(sql).toContain('create table if not exists public.payments')
  })

  it('004 enables RLS on every new table', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('alter table public.categories enable row level security')
    expect(sql).toContain('alter table public.products enable row level security')
    expect(sql).toContain('alter table public.inventory enable row level security')
    expect(sql).toContain('alter table public.inventory_movements enable row level security')
    expect(sql).toContain('alter table public.customers enable row level security')
    expect(sql).toContain('alter table public.orders enable row level security')
    expect(sql).toContain('alter table public.order_items enable row level security')
    expect(sql).toContain('alter table public.payments enable row level security')
  })

  it('004 scopes all new tables to business members', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('create policy "products viewable to business members"')
    expect(sql).toContain('create policy "inventory viewable to business members"')
    expect(sql).toContain('create policy "inventory_movements viewable to business members"')
    expect(sql).toContain('create policy "customers viewable to business members"')
    expect(sql).toContain('create policy "orders viewable to business members"')
    expect(sql).toContain('create policy "order_items viewable to business members"')
    expect(sql).toContain('create policy "payments viewable to business members"')
  })

  it('004 blocks direct client writes to the money tables', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('create policy "orders viewable to business members"')
    expect(sql).toContain('create policy "order_items viewable to business members"')
    expect(sql).toContain('create policy "payments viewable to business members"')
    expect(sql).toContain('create policy "inventory_movements viewable to business members"')
    expect(sql).not.toContain('create policy "orders can be inserted')
    expect(sql).not.toContain('create policy "payments can be inserted')
  })

  it('004 defines the business-critical RPCs with SECURITY DEFINER and member checks', () => {
    const sql = readMigration('004_business_core.sql')

    for (const fn of ['is_business_member', 'next_order_number', 'create_product_inventory', 'adjust_inventory', 'set_inventory_threshold', 'create_order', 'set_order_status', 'set_payment_status', 'set_order_notes']) {
      expect(sql).toContain(`create or replace function public.${fn}`)
    }
    expect(sql).toContain('language plpgsql security definer')
    expect(sql).toContain('grant execute on function public.create_order')
    expect(sql).toContain('grant execute on function public.adjust_inventory')
    expect(sql).toContain('grant execute on function public.set_order_status')
  })

  it('004 keeps RPC grants out of anon and public roles', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('revoke execute on function public.adjust_inventory')
    expect(sql).toContain('revoke execute on function public.create_order')
    expect(sql).toContain('revoke execute on function public.set_order_status(uuid, uuid, text, text) from public, anon')
    expect(sql).toContain('revoke execute on function public.set_order_notes')
  })

  it('004 enforces stock discipline in the order lifecycle', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain("p_new_status not in ('pending', 'confirmed', 'processing', 'ready', 'completed', 'cancelled')")
    expect(sql).toContain("if v_current = 'pending' and p_new_status = 'confirmed'")
    expect(sql).toContain('insufficient_stock')
    expect(sql).toContain('quantity integer not null check (quantity > 0)')
  })

  it('004 snapshots product pricing into order items', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('select name, price, status, availability')
    expect(sql).toContain('insert into public.order_items')
    expect(sql).toContain('product_name')
    expect(sql).toContain('unit_price')
  })

  it('004 validates payment transitions in the ledger', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('p_new_status not in (')
    expect(sql).toContain("v_current = 'unpaid' and p_new_status in ('pending', 'paid', 'failed')")
    expect(sql).toContain('invalid_payment_transition')
  })

  it('004 preserves customer order history on deactivation', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('customer_id uuid references public.customers(id) on delete set null')
  })

  it('004 rejects duplicate SKUs, phones, and emails per business', () => {
    const sql = readMigration('004_business_core.sql')

    expect(sql).toContain('idx_products_business_sku_unique on public.products(business_id, sku)')
    expect(sql).toContain('idx_customers_business_phone on public.customers(business_id, phone)')
    expect(sql).toContain('idx_customers_business_email on public.customers(business_id, email)')
  })

  it('005 creates every Phase 3 knowledge table', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('create table if not exists public.business_profiles')
    expect(sql).toContain('create table if not exists public.business_hours')
    expect(sql).toContain('create table if not exists public.business_delivery')
    expect(sql).toContain('create table if not exists public.business_delivery_zones')
    expect(sql).toContain('create table if not exists public.business_payment_info')
    expect(sql).toContain('create table if not exists public.business_policies')
    expect(sql).toContain('create table if not exists public.business_faqs')
    expect(sql).toContain('create table if not exists public.knowledge_documents')
    expect(sql).toContain('create table if not exists public.knowledge_chunks')
  })

  it('005 enables RLS on every new table', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('alter table public.business_profiles enable row level security')
    expect(sql).toContain('alter table public.business_hours enable row level security')
    expect(sql).toContain('alter table public.business_delivery enable row level security')
    expect(sql).toContain('alter table public.business_delivery_zones enable row level security')
    expect(sql).toContain('alter table public.business_payment_info enable row level security')
    expect(sql).toContain('alter table public.business_policies enable row level security')
    expect(sql).toContain('alter table public.business_faqs enable row level security')
    expect(sql).toContain('alter table public.knowledge_documents enable row level security')
    expect(sql).toContain('alter table public.knowledge_chunks enable row level security')
  })

  it('005 defines role helpers and scopes settings tables to managers', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('create or replace function public.is_business_owner')
    expect(sql).toContain('create or replace function public.is_business_manager')
    expect(sql).toContain('create policy "business_profiles manageable by owners and admins"')
    expect(sql).toContain('create policy "business_delivery manageable by owners and admins"')
    expect(sql).toContain('create policy "business_payment_info manageable by owners and admins"')
    expect(sql).toContain('business_payment_info for all using (public.is_business_manager(business_id))')
  })

  it('005 treats hours, zones, policies, FAQs and documents as member-editable content', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('create policy "business_hours can be inserted by business members"')
    expect(sql).toContain('create policy "business_delivery_zones can be inserted by business members"')
    expect(sql).toContain('create policy "business_policies can be inserted by business members"')
    expect(sql).toContain('create policy "business_faqs can be inserted by business members"')
    expect(sql).toContain('create policy "knowledge_documents can be inserted by business members"')
    expect(sql).toContain('create policy "knowledge_documents can be deleted by owners and admins"')
  })

  it('005 keeps knowledge chunks read-only for members', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('create policy "knowledge_chunks viewable to business members"')
    expect(sql).not.toContain('create policy "knowledge_chunks can be inserted')
    expect(sql).not.toContain('create policy "knowledge_chunks can be updated')
    expect(sql).not.toContain('create policy "knowledge_chunks can be deleted')
  })

  it('005 enforces one active policy per type per business', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('create unique index if not exists idx_business_policies_active_type')
    expect(sql).toContain('on public.business_policies(business_id, type) where is_active')
  })

  it('005 adds trgm indexes for knowledge search', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('idx_business_policies_title_trgm on public.business_policies using gin (title gin_trgm_ops)')
    expect(sql).toContain('idx_business_faqs_question_trgm on public.business_faqs using gin (question gin_trgm_ops)')
    expect(sql).toContain('idx_knowledge_chunks_content_trgm on public.knowledge_chunks using gin (content gin_trgm_ops)')
  })

  it('005 defines the is_business_open RPC for authenticated members only', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain('create or replace function public.is_business_open(p_business_id uuid, p_at timestamptz default null)')
    expect(sql).toContain('language plpgsql security definer set search_path = public')
    expect(sql).toContain('revoke execute on function public.is_business_open(uuid, timestamptz) from public, anon')
    expect(sql).toContain('grant execute on function public.is_business_open(uuid, timestamptz) to authenticated')
  })

  it('005 creates a private documents bucket with a restrictive deny policy', () => {
    const sql = readMigration('005_business_knowledge.sql')

    expect(sql).toContain("insert into storage.buckets (id, name, public)")
    expect(sql).toContain("values ('business-documents', 'business-documents', false)")
    expect(sql).toContain('on storage.objects as restrictive for all')
    expect(sql).toContain("using (bucket_id <> 'business-documents')")
    expect(sql).toContain("with check (bucket_id <> 'business-documents')")
    // A permissive `... and false` policy cannot override a broad permissive
    // policy (RLS ORs permissive policies), so it must never be used here.
    expect(sql).not.toMatch(/on storage\.objects for (select|insert|update|delete) using \(bucket_id = 'business-documents' and false\)/)
  })

  it('005 keeps document content out of the metadata table', () => {
    const sql = readMigration('005_business_knowledge.sql')

    const docTable = sql.slice(
      sql.indexOf('create table if not exists public.knowledge_documents'),
      sql.indexOf('create table if not exists public.knowledge_chunks'),
    )

    expect(docTable).toContain('storage_path text not null')
    expect(docTable).toContain('mime_type text not null')
    expect(docTable).not.toContain('content text')
  })

  it('006 creates every Phase 4.1 AI foundation table', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain('create table if not exists public.ai_agent_settings')
    expect(sql).toContain('create table if not exists public.ai_conversations')
    expect(sql).toContain('create table if not exists public.ai_messages')
  })

  it('006 scopes every AI table to business members and never to anon', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain('alter table public.ai_agent_settings enable row level security')
    expect(sql).toContain('alter table public.ai_conversations enable row level security')
    expect(sql).toContain('alter table public.ai_messages enable row level security')

    expect(sql).toContain('create policy "ai_agent_settings viewable to business members"')
    expect(sql).toContain('create policy "ai_conversations viewable to business members"')
    expect(sql).toContain('create policy "ai_messages viewable to business members"')

    expect(sql).not.toMatch(/create policy[^;]*on public\.ai_(agent_settings|conversations|messages)[^;]*to anon/i)
  })

  it('006 keeps agent settings manager-only', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain('create policy "ai_agent_settings manageable by owners and admins"')
    expect(sql).toContain('on public.ai_agent_settings for all using (public.is_business_manager(business_id))')
  })

  it('006 allows members to insert only user-role messages', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain('create policy "ai_messages can be inserted by business members"')
    expect(sql).toContain("role = 'user'")
    expect(sql).toContain("check (role in ('user', 'assistant', 'system', 'tool'))")
  })

  it('006 supports channels, statuses, and anonymous conversations', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain("channel in ('web', 'whatsapp', 'telegram', 'instagram', 'other')")
    expect(sql).toContain("status in ('open', 'closed', 'waiting_for_customer', 'waiting_for_business')")
    expect(sql).toContain('customer_id uuid references public.customers(id) on delete set null')
  })

  it('006 indexes conversations and messages for retrieval', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain('idx_ai_conversations_business_updated')
    expect(sql).toContain('idx_ai_conversations_business_customer')
    expect(sql).toContain('idx_ai_messages_conversation_created')
    expect(sql).toContain('idx_ai_messages_business_created')
  })

  it('006 keeps message metadata safe and structured', () => {
    const sql = readMigration('006_ai_customer_agent.sql')

    expect(sql).toContain("metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object')")
  })

  it('009 creates the Phase 4.4A channel tables', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain('create table if not exists public.channel_connections')
    expect(sql).toContain('create table if not exists public.channel_identities')
    expect(sql).toContain('create table if not exists public.channel_messages')

    // Outbound persistence, provider adapters and integration table reshaping
    // are deliberately NOT part of 4.4A.
    expect(sql).not.toContain('channel_outbound_messages')
  })

  it('009 uses a generic 8-channel model with no provider-specific columns', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain("check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email'))")
    expect(sql).not.toContain('telegram_token_secret_id')
    expect(sql).not.toMatch(/alter table public\.integration_connections/)
    expect(sql).not.toMatch(/add column if not exists enabled/)
  })

  it('009 scopes channel identities to connections and keeps customer nullable', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain('constraint channel_identities_connection_user_uidx')
    expect(sql).toContain('unique (business_id, channel_connection_id, external_user_id)')
    expect(sql).toContain('customer_id is nullable ON PURPOSE')
  })

  it('009 enforces inbound dedupe and deterministic conversation mapping', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain('channel_messages_dedupe_uidx')
    expect(sql).toContain('(business_id, channel_connection_id, external_message_id)')
    expect(sql).toContain("where (external_message_id <> '')")
    expect(sql).toContain('ai_conversations_channel_external_uidx')
    expect(sql).toContain('on public.ai_conversations (business_id, channel, external_id)')
    expect(sql).toContain("where (external_id is not null and external_id <> '')")
  })

  it('009 widens the ai_conversations channel check to the 8 types', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain('add constraint ai_conversations_channel_check')
    expect(sql).toContain("check (channel in ('web', 'telegram', 'whatsapp', 'instagram', 'facebook', 'x', 'tiktok', 'email'))")
  })

  it('009 scopes channel tables: members read, managers manage connections, writes service-role only', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain('alter table public.channel_connections enable row level security')
    expect(sql).toContain('alter table public.channel_identities enable row level security')
    expect(sql).toContain('alter table public.channel_messages enable row level security')

    expect(sql).toContain('create policy "channel_connections viewable to business members"')
    expect(sql).toContain('create policy "channel_connections manageable by owners and admins"')
    expect(sql).toContain('create policy "channel_identities viewable to business members"')
    expect(sql).toContain('create policy "channel_messages viewable to business members"')

    expect(sql).not.toMatch(/create policy[^;]*on public\.channel_[a-z]+[^;]*to anon/i)
  })

  it('009 exposes channel secrets only through get_channel_secret (service role)', () => {
    const sql = readMigration('009_channels.sql')

    expect(sql).toContain('create or replace function public.get_channel_secret(p_connection_id uuid)')
    expect(sql).toContain('revoke execute on function public.get_channel_secret(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.get_channel_secret(uuid) to service_role')
  })

  it('010 adds the inbound AI lifecycle columns to channel_messages', () => {
    const sql = readMigration('010_channels_ai.sql')

    expect(sql).toContain('add column if not exists ai_status text')
    expect(sql).toContain("check (ai_status in ('processing', 'completed', 'failed'))")
    expect(sql).toContain('add column if not exists ai_attempt_count integer not null default 0')
    expect(sql).toContain('add column if not exists ai_claimed_at timestamptz')
    expect(sql).toContain("ai_error jsonb check (jsonb_typeof(ai_error) = 'object')")
    expect(sql).toContain('add column if not exists ai_user_message_id uuid')
    expect(sql).toContain('add column if not exists ai_assistant_message_id uuid')
  })

  it('010 links the transcript rows on delete set null', () => {
    const sql = readMigration('010_channels_ai.sql')

    expect(sql).toContain('channel_messages_ai_user_message_fkey')
    expect(sql).toContain('channel_messages_ai_assistant_message_fkey')
    expect(sql).toContain('on delete set null')
  })

  it('010 adds a pending-work index that leaves the predicate on claim', () => {
    const sql = readMigration('010_channels_ai.sql')

    expect(sql).toContain('channel_messages_ai_pending_idx')
    expect(sql).toContain('on public.channel_messages (business_id, ai_status)')
    expect(sql).toContain('where (ai_status is null)')
  })

  it('010 adds no RLS changes and no outbound infrastructure', () => {
    const sql = readMigration('010_channels_ai.sql')

    expect(sql).not.toMatch(/create policy/)
    expect(sql).not.toMatch(/(^|\n)create table/i)
    expect(sql).not.toMatch(/(^|\n)alter table public\.channel_outbound_messages/)
    expect(sql).not.toContain('alter table public.channel_messages enable row level security')
  })

  it('011 creates the outbound queue table with the claim protocol', () => {
    const sql = readMigration('011_channels_outbound.sql')

    expect(sql).toContain('create table if not exists public.channel_outbound_messages')
    expect(sql).toContain("status text not null default 'queued'")
    expect(sql).toContain("check (status in ('queued', 'processing', 'sent', 'failed'))")
    expect(sql).toContain('attempt_count integer not null default 0')
    expect(sql).toContain('claimed_at timestamptz')
    expect(sql).toContain("last_error jsonb check (jsonb_typeof(last_error) = 'object')")
  })

  it('011 enforces exactly-once enqueue and business-scoped pending scan', () => {
    const sql = readMigration('011_channels_outbound.sql')

    expect(sql).toContain('channel_outbound_dedupe_uidx')
    expect(sql).toContain('on public.channel_outbound_messages (business_id, channel_message_id, ai_message_id)')
    expect(sql).toContain('channel_outbound_pending_idx')
    expect(sql).toContain('on public.channel_outbound_messages (business_id, status, claimed_at)')
    expect(sql).toContain("where (status in ('queued', 'processing', 'failed'))")
  })

  it('011 keeps member RLS select-only on the outbound log', () => {
    const sql = readMigration('011_channels_outbound.sql')

    expect(sql).toContain('alter table public.channel_outbound_messages enable row level security')
    expect(sql).toContain('create policy "channel_outbound_messages viewable to business members"')
    expect(sql).not.toMatch(/create policy "channel_outbound_messages (can be|for all)/)
  })

  it('011 exposes outbound credentials only through get_channel_outbound_secret (service role)', () => {
    const sql = readMigration('011_channels_outbound.sql')

    expect(sql).toContain('create or replace function public.get_channel_outbound_secret(p_connection_id uuid)')
    expect(sql).toContain('revoke execute on function public.get_channel_outbound_secret(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.get_channel_outbound_secret(uuid) to service_role')
  })

  it('012 reconciles the outbound table to the 011 spec idempotently', () => {
    const sql = readMigration('012_channels_outbound_reconcile.sql')

    // Repair path: converge the stale live table to the 011 shape.
    expect(sql).toContain('alter table public.channel_outbound_messages')
    expect(sql).toContain('add column if not exists channel_message_id uuid')
    expect(sql).toContain("add column if not exists status text not null default 'queued'")
    // Idempotency guards everywhere.
    expect(sql).toContain('add column if not exists')
    expect(sql).toContain('if not exists (')
    expect(sql).toContain('pg_constraint')
  })

  it('012 restores the exactly-once and pending-work indexes', () => {
    const sql = readMigration('012_channels_outbound_reconcile.sql')

    expect(sql).toContain('drop index if exists channel_outbound_dedupe_uidx')
    expect(sql).toContain('create unique index channel_outbound_dedupe_uidx')
    expect(sql).toContain('on public.channel_outbound_messages (business_id, channel_message_id, ai_message_id)')
    expect(sql).toContain('drop index if exists channel_outbound_pending_idx')
    expect(sql).toContain('create index channel_outbound_pending_idx')
  })

  it('012 restores the outbound credential slot and its service-role RPC', () => {
    const sql = readMigration('012_channels_outbound_reconcile.sql')

    expect(sql).toContain('add column if not exists outbound_secret_id uuid')
    expect(sql).toContain('channel_connections_outbound_secret_fkey')
    expect(sql).toContain('create or replace function public.get_channel_outbound_secret(p_connection_id uuid)')
    expect(sql).toContain('revoke execute on function public.get_channel_outbound_secret(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.get_channel_outbound_secret(uuid) to service_role')
  })

  it('044 aligns outbound queue statuses with the worker lifecycle', () => {
    const sql = readMigration('044_channel_outbound_status_constraint.sql')

    expect(sql).toContain('drop constraint if exists channel_outbound_messages_status_check')
    expect(sql).toContain("set status = 'queued'")
    expect(sql).toContain("where status = 'pending'")
    expect(sql).toContain("check (status in ('queued', 'processing', 'sent', 'failed'))")
  })

  it('012 does not introduce any new tables', () => {
    const sql = readMigration('012_channels_outbound_reconcile.sql')

    expect(sql).not.toMatch(/(^|\n)create table/i)
    expect(sql).not.toContain('integration_')
    expect(sql).not.toMatch(/(^|\n)create table if not exists public\.ai_conversations/)
  })

  it('013 widens the lifecycle status to the full 4.4F cycle', () => {
    const sql = readMigration('013_channels_management.sql')

    expect(sql).toContain('add constraint channel_connections_status_check')
    expect(sql).toContain("check (status in ('connected', 'disconnected', 'error', 'configuring', 'disconnecting'))")
    expect(sql).toMatch(/pg_constraint/)
    expect(sql).toMatch(/attname = 'status'/)
  })

  it('013 adds the health axis with an explicit unknown default', () => {
    const sql = readMigration('013_channels_management.sql')

    expect(sql).toContain('add column if not exists health_status text not null default \'unknown\'')
    expect(sql).toContain("check (health_status in ('healthy', 'degraded', 'error', 'unknown'))")
    expect(sql).toContain('add column if not exists last_health_check_at timestamptz')
    expect(sql).toContain('channel_connections_health_idx')
    expect(sql).toContain('on public.channel_connections (business_id, health_status)')
  })

  it('013 adds per-direction settings defaulting to enabled', () => {
    const sql = readMigration('013_channels_management.sql')

    expect(sql).toContain('add column if not exists inbound_enabled boolean not null default true')
    expect(sql).toContain('add column if not exists outbound_enabled boolean not null default true')
  })

  it('013 introduces no new tables and no RLS or secret changes', () => {
    const sql = readMigration('013_channels_management.sql')

    expect(sql).not.toMatch(/(^|\n)create table/i)
    expect(sql).not.toMatch(/create policy/i)
    expect(sql).not.toContain('enable row level security')
    expect(sql).not.toContain('vault')
    expect(sql).not.toContain('integration_')
  })

  it('014 adds the conversation-level read marker for the inbox', () => {
    const sql = readMigration('014_channels_inbox.sql')

    expect(sql).toContain('add column if not exists read_at timestamptz')
    expect(sql).toMatch(/alter table public\.ai_conversations/)
  })

  it('014 distinguishes outbound sources and adds operator idempotency', () => {
    const sql = readMigration('014_channels_inbox.sql')

    expect(sql).toContain("add column if not exists source text not null default 'assistant'")
    expect(sql).toContain("check (source in ('assistant', 'operator'))")
    expect(sql).toContain('add column if not exists client_message_id uuid')
    expect(sql).toContain('channel_outbound_operator_dedupe_uidx')
    expect(sql).toContain('on public.channel_outbound_messages (business_id, conversation_id, client_message_id)')
    expect(sql).toContain('where (source = \'operator\')')
  })

  it('014 adds the inbox retrieval indexes scoped by business', () => {
    const sql = readMigration('014_channels_inbox.sql')

    expect(sql).toContain('create index if not exists channel_messages_inbox_idx')
    expect(sql).toContain('on public.channel_messages (business_id, conversation_id, created_at desc)')
    expect(sql).toContain('create index if not exists channel_outbound_inbox_idx')
    expect(sql).toContain('on public.channel_outbound_messages (business_id, conversation_id, created_at desc)')
  })

  it('014 introduces no new tables and no RLS or secret changes', () => {
    const sql = readMigration('014_channels_inbox.sql')

    expect(sql).not.toMatch(/(^|\n)create table/i)
    expect(sql).not.toMatch(/create policy/i)
    expect(sql).not.toContain('enable row level security')
    expect(sql).not.toContain('vault')
    expect(sql).not.toContain('integration_')
  })

  it('015 creates every Phase 5 connector table', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('create table if not exists public.connector_definitions')
    expect(sql).toContain('create table if not exists public.connector_connections')
    expect(sql).toContain('create table if not exists public.connector_sync_jobs')
    expect(sql).toContain('create table if not exists public.connector_sync_records')
  })

  it('015 allows many connections per type and scopes them to businesses', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('connector_connections_business_fkey')
    expect(sql).toContain('references public.businesses(id) on delete cascade')
    expect(sql).toContain('connector_connections_type_fkey')
    expect(sql).toContain('references public.connector_definitions(provider_type) on delete restrict')
    expect(sql).not.toMatch(/unique \(business_id, connector_type\)/)
  })

  it('015 models the full connector lifecycle including disabled', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain("check (status in ('configuring', 'connected', 'disconnected', 'error', 'disabled'))")
    expect(sql).toContain('enabled boolean not null default true')
  })

  it('015 models the job lifecycle and execution metadata', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain("check (status in ('pending', 'running', 'completed', 'failed', 'cancelled'))")
    expect(sql).toContain("check (direction in ('source_to_qotan', 'qotan_to_source', 'bidirectional'))")
    expect(sql).toContain('records_discovered integer not null default 0')
    expect(sql).toContain('records_accepted integer not null default 0')
    expect(sql).toContain('records_rejected integer not null default 0')
    expect(sql).toContain('records_review integer not null default 0')
    expect(sql).toContain('claimed_at timestamptz')
    expect(sql).toContain('attempt_count integer not null default 0')
  })

  it('015 records per-entity outcomes with validation errors and conflicts', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain("check (entity_type in ('product', 'customer', 'order', 'inventory'))")
    expect(sql).toContain("check (status in ('accepted', 'rejected', 'review', 'skipped'))")
    expect(sql).toContain("check (action in ('create', 'update', 'skip', 'reject', 'review'))")
    expect(sql).toContain("validation_errors jsonb not null default '[]'")
    expect(sql).toContain("conflicts jsonb not null default '[]'")
    expect(sql).toContain('canonical_target_id uuid')
  })

  it('015 keeps external_ref server-side and stays append-only across repeat imports', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('external_ref text')
    expect(sql).toContain('connector_sync_records_target_idx')
    expect(sql).toContain('on public.connector_sync_records (business_id, connection_id, entity_type, external_ref, created_at desc)')
    expect(sql).not.toContain('connector_sync_records_target_uidx')
    expect(sql).toContain('Provider-private identifier. Server-side ONLY')
  })

  it('015 exposes connector credentials only through get_connector_secret (service role)', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('create or replace function public.get_connector_secret(p_connection_id uuid)')
    expect(sql).toContain('revoke execute on function public.get_connector_secret(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.get_connector_secret(uuid) to service_role')
    expect(sql).toContain('connector_connections_auth_secret_fkey')
    expect(sql).toContain('references vault.secrets(id) on delete set null')
  })

  it('015 guards canonical writes with a service-role connection-ownership helper', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('create or replace function public.connector_connection_available(p_connection_id uuid, p_business_id uuid)')
    expect(sql).toContain('cc.enabled = true')
    expect(sql).toContain("cc.status = 'connected'")
    expect(sql).toContain('revoke execute on function public.connector_connection_available(uuid, uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.connector_connection_available(uuid, uuid) to service_role')
  })

  it('015 defines all four canonical upsert RPCs as service-role only', () => {
    const sql = readMigration('015_connectors.sql')

    for (const fn of ['connector_upsert_product', 'connector_upsert_customer', 'connector_upsert_inventory', 'connector_import_order']) {
      expect(sql).toContain(`create or replace function public.${fn}`)
expect(sql).toContain('language sql')
      expect(sql).toMatch(new RegExp(`revoke execute on function public\\.${fn}\\w*\\([^)]*\\) from public, anon, authenticated`))
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${fn}\\w*\\([^)]*\\) to service_role`))
    }
    // Every canonical RPC (plus the shared guard) is SECURITY DEFINER.
    const definerCount = sql.split('security definer').length - 1
    expect(definerCount).toBeGreaterThanOrEqual(5)
  })

  it('015 keeps Phase 2 invariants authoritative in the canonical RPCs', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('v_price < 0')
    expect(sql).toContain('price >= 0')
    expect(sql).toContain('on conflict (business_id, sku) where (sku is not null and sku <> \'\')')
    expect(sql).toContain('v_subtotal := v_subtotal + (v_product_price * v_quantity)')
    expect(sql).toContain("v_product_status <> 'active' or v_product_availability <> 'available'")
    expect(sql).toContain('on conflict (product_id) do update')
    expect(sql).toContain('insert into public.inventory (business_id, product_id, quantity, low_stock_threshold)')
  })

  it('015 treats connector payloads as untrusted input', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain("jsonb_typeof(p_payload) <> 'object'")
    expect(sql).toContain('invalid_price')
    expect(sql).toContain('invalid_quantity')
    expect(sql).toContain('invalid_email')
    expect(sql).toContain('invalid_payload')
  })

  it('015 scopes connector resources: members read, managers manage, records service-role written', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain('alter table public.connector_connections enable row level security')
    expect(sql).toContain('alter table public.connector_sync_jobs enable row level security')
    expect(sql).toContain('alter table public.connector_sync_records enable row level security')

    expect(sql).toContain('create policy "connector_connections viewable to business members"')
    expect(sql).toContain('create policy "connector_connections manageable by owners and admins"')
    expect(sql).toContain('create policy "connector_sync_jobs viewable to business members"')
    expect(sql).toContain('create policy "connector_sync_jobs manageable by owners and admins"')
    expect(sql).toContain('create policy "connector_sync_records viewable to business members"')

    expect(sql).not.toMatch(/create policy "connector_sync_records (can be|for all)/)
    expect(sql).not.toMatch(/create policy[^;]*on public\.connector_[a-z]+[^;]*to anon/i)
  })

  it('015 seeds a reference CSV connector as the only active definition', () => {
    const sql = readMigration('015_connectors.sql')

    expect(sql).toContain("('csv', 'CSV / JSON import (reference connector)'")
    expect(sql).toContain('is_active')
    // Future providers are catalogued as planned, never implied as supported.
    expect(sql).toContain("('shopify', 'Shopify'")
    expect(sql).toContain("('woocommerce', 'WooCommerce'")
    expect(sql).toContain("('website', 'Website'")
    expect(sql).toContain("('excel', 'Excel spreadsheet'")
  })

  it('016 creates the Phase 6 intelligence tables and cost price', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('create table if not exists public.product_variants')
    expect(sql).toContain('create table if not exists public.product_attributes')
    expect(sql).toContain('create table if not exists public.product_media')
    expect(sql).toContain('add column if not exists cost_price numeric(12, 2)')
    expect(sql).toContain('add column if not exists variant_id uuid')
  })

  it('016 keeps unknown cost unknown and never stores margins', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('cost_price is null or cost_price >= 0')
    expect(sql).toContain('Margin is derived, never stored')
    expect(sql).not.toContain('gross_margin numeric')
  })

  it('016 keeps SKU uniqueness across products AND variants per business', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('idx_product_variants_business_sku')
    expect(sql).toContain('on public.product_variants(business_id, sku)')
    expect(sql).toContain('where (sku is not null and sku <> \'\')')
    expect(sql).toContain('assert_product_sku_variant_free')
    expect(sql).toContain('assert_variant_sku_product_free')
    expect(sql).toContain('before insert or update of sku on public.products')
    expect(sql).toContain('before insert or update of sku on public.product_variants')
  })

  it('016 replaces inventory uniqueness with conditional product/variant indexes', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('drop constraint if exists inventory_product_id_key')
    expect(sql).toContain('idx_inventory_product_unique')
    expect(sql).toContain('on public.inventory(business_id, product_id)')
    expect(sql).toContain('where (variant_id is null)')
    expect(sql).toContain('idx_inventory_variant_unique')
    expect(sql).toContain('on public.inventory(business_id, variant_id)')
    expect(sql).toContain('where (variant_id is not null)')
  })

  it('016 preserves Phase 2 inventory conflict targets against the new indexes', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('on conflict (business_id, product_id) where (variant_id is null) do nothing')
    expect(sql).toContain('on conflict (business_id, product_id) where (variant_id is null) do update')
    expect(sql).toContain('and variant_id is null')
  })

  it('016 gives every variant its own inventory row and movement trace', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('create_variant_inventory')
    expect(sql).toContain('after insert on public.product_variants')
    expect(sql).toContain('add column if not exists variant_id uuid')
    expect(sql).toContain('adjust_variant_inventory')
  })

  it('016 scopes attributes and media to a single product OR variant target', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('product_attributes_single_target')
    expect(sql).toContain('product_media_single_target')
    expect(sql).toContain('(product_id is not null)::int + (variant_id is not null)::int = 1')
    expect(sql).toContain('idx_product_attributes_product_name')
    expect(sql).toContain('idx_product_attributes_variant_name')
  })

  it('016 stores only safe http(s) media references, never credentials', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain("check (media_type in ('image', 'video', 'other'))")
    expect(sql).toContain('url text not null')
    expect(sql).toContain('never credentials, never raw files')
    expect(sql).not.toContain('media_key')
    expect(sql).not.toContain('media_secret')
  })

  it('016 defines connector_upsert_product_v2 as a strict service-role superset', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('create or replace function public.connector_upsert_product_v2')
    expect(sql).toContain('language plpgsql')
    expect(sql).toContain('security definer')
    expect(sql).toContain('revoke execute on function public.connector_upsert_product_v2(uuid, uuid, text, jsonb) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.connector_upsert_product_v2(uuid, uuid, text, jsonb) to service_role')
    // v1 stays untouched for Phase 5 compatibility.
    expect(sql).not.toContain('create or replace function public.connector_upsert_product(uuid')
  })

  it('016 surfaces variant SKU conflicts as review instead of silent overwrites', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('CONNECTOR_VARIANT_SKU_CONFLICT')
    expect(sql).toContain('CONNECTOR_SKU_CONFLICT')
    expect(sql).toContain('sku_conflict')
  })

  it('016 exposes deterministic co-occurrence through a member-guarded RPC', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('create or replace function public.get_product_relationships')
    expect(sql).toContain('security definer')
    expect(sql).toContain('is_business_member')
    expect(sql).toContain("o.status in ('confirmed', 'processing', 'ready', 'completed')")
    expect(sql).toContain('count(distinct oi2.order_id) as cooccurrences')
    expect(sql).toContain('revoke execute on function public.get_product_relationships(uuid, uuid, integer) from public, anon')
    expect(sql).toContain('grant execute on function public.get_product_relationships(uuid, uuid, integer) to authenticated')
  })

  it('016 scopes intelligence tables: members read, managers mutate', () => {
    const sql = readMigration('016_phase6_intelligence.sql')

    expect(sql).toContain('alter table public.product_variants enable row level security')
    expect(sql).toContain('alter table public.product_attributes enable row level security')
    expect(sql).toContain('alter table public.product_media enable row level security')

    expect(sql).toContain('create policy "product_variants viewable to business members"')
    expect(sql).toContain('create policy "product_variants manageable by owners and admins"')
    expect(sql).toContain('create policy "product_attributes viewable to business members"')
    expect(sql).toContain('create policy "product_attributes manageable by owners and admins"')
    expect(sql).toContain('create policy "product_media viewable to business members"')
    expect(sql).toContain('create policy "product_media manageable by owners and admins"')

    expect(sql).not.toMatch(/create policy[^;]*on public\.product_(variants|attributes|media)[^;]*to anon/i)
  })

  it('017 creates every Phase 7 marketing table', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('create table if not exists public.marketing_campaigns')
    expect(sql).toContain('create table if not exists public.marketing_content')
    expect(sql).toContain('create table if not exists public.marketing_content_products')
    expect(sql).toContain('create table if not exists public.marketing_publications')
  })

  it('017 enables RLS on every marketing table', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('alter table public.marketing_campaigns enable row level security')
    expect(sql).toContain('alter table public.marketing_content enable row level security')
    expect(sql).toContain('alter table public.marketing_content_products enable row level security')
    expect(sql).toContain('alter table public.marketing_publications enable row level security')
  })

  it('017 scopes marketing campaigns to managers for writes and members for reads', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('marketing_campaigns_select')
    expect(sql).toContain('marketing_campaigns_insert')
    expect(sql).toContain('marketing_campaigns_update')
    expect(sql).toContain('marketing_campaigns_delete')
    expect(sql).toContain('is_business_member(business_id)')
    expect(sql).toContain('is_business_manager(business_id)')
  })

  it('017 scopes marketing content to managers for writes and members for reads', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('marketing_content_select')
    expect(sql).toContain('marketing_content_insert')
    expect(sql).toContain('marketing_content_update')
    expect(sql).toContain('marketing_content_delete')
  })

  it('017 keeps marketing_publications service-role written (no member DML)', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('mp_select')
    expect(sql).not.toMatch(/mp_insert|mp_update|mp_delete/)
  })

  it('017 models the campaign lifecycle with all required states', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain("check (status in (")
    expect(sql).toContain("'draft'")
    expect(sql).toContain("'pending_approval'")
    expect(sql).toContain("'approved'")
    expect(sql).toContain("'publishing'")
    expect(sql).toContain("'published'")
    expect(sql).toContain("'cancelled'")
  })

  it('017 models content with channel, source tracking, and scheduling', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain("check (channel in (")
    expect(sql).toContain("'telegram'")
    expect(sql).toContain("'whatsapp'")
    expect(sql).toContain("'email'")
    expect(sql).toContain("check (source in ('ai_generated','manual','manual_edited'))")
    expect(sql).toContain('scheduled_at')
    expect(sql).toContain('timezone')
  })

  it('017 enforces publication idempotency with a unique constraint', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('unique (business_id, content_id, channel)')
    expect(sql).toContain('idempotency_key')
    expect(sql).toContain('text not null')
  })

  it('017 supports the publication claim protocol', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain("check (status in ('queued','processing','sent','failed'))")
    expect(sql).toContain('attempt_count')
    expect(sql).toContain('claimed_at')
    expect(sql).toContain('last_error')
  })

  it('017 links publications to channel connections for credential reuse', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('channel_connection_id uuid references public.channel_connections(id)')
  })

  it('017 links content to products via a junction table', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('marketing_content_products')
    expect(sql).toContain('content_id')
    expect(sql).toContain('references public.marketing_content(id) on delete cascade')
    expect(sql).toContain('product_id')
    expect(sql).toContain('references public.products(id) on delete cascade')
    expect(sql).toContain('unique (business_id, content_id, product_id)')
  })

  it('017 references businesses, profiles, and existing tables with cascade', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('business_id uuid not null references public.businesses(id) on delete cascade')
    expect(sql).toContain('created_by')
    expect(sql).toContain('references public.profiles(id) on delete set null')
    expect(sql).toContain('approved_by')
  })

  it('017 introduces no Vault, connector, or channel infrastructure changes', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).not.toContain('vault')
    expect(sql).not.toContain('create_secret')
    expect(sql).not.toContain('connector_')
    expect(sql).not.toContain('channel_outbound_messages')
    expect(sql).not.toMatch(/create or replace function/)
  })

  it('017 adds business-scoped indexes for all marketing tables', () => {
    const sql = readMigration('017_marketing.sql')

    expect(sql).toContain('idx_marketing_campaigns_business')
    expect(sql).toContain('idx_marketing_campaigns_business_status')
    expect(sql).toContain('idx_marketing_content_business')
    expect(sql).toContain('idx_marketing_content_campaign')
    expect(sql).toContain('idx_mcp_business')
    expect(sql).toContain('idx_mp_business')
    expect(sql).toContain('idx_mp_content')
  })

  it('024 adds service-role-only AI payment RPCs with a provider-reference index', () => {
    const sql = readMigration('024_ai_payments.sql')

    expect(sql).toContain('create or replace function public.record_payment_intent')
    expect(sql).toContain('create or replace function public.finalize_payment')
    expect(sql).toContain('idx_payments_provider_reference')
    expect(sql).toContain('grant execute on function public.record_payment_intent(uuid, uuid, text, text) to service_role')
    expect(sql).toContain('grant execute on function public.finalize_payment(uuid, text, text, text, timestamptz) to service_role')
    expect(sql).not.toContain('grant execute on function public.record_payment_intent(uuid, uuid, text, text) to authenticated')
  })

  it('025 adds a service-role-only stock confirmation RPC', () => {
    const sql = readMigration('025_order_stock.sql')

    expect(sql).toContain('create or replace function public.confirm_order_stock')
    expect(sql).toContain("'SALE', 'order_paid'")
    expect(sql).toContain('grant execute on function public.confirm_order_stock(uuid, uuid) to service_role')
    expect(sql).not.toContain('grant execute on function public.confirm_order_stock(uuid, uuid) to authenticated')
  })

  it('026 adds plans + subscriptions with a seeded default and trial autoprovision', () => {
    const sql = readMigration('026_subscriptions.sql')

    expect(sql).toContain('create table if not exists public.plans')
    expect(sql).toContain('create table if not exists public.subscriptions')
    expect(sql).toContain('cancel_at_period_end boolean not null default false')
    expect(sql).toContain('current_period_end timestamptz')
    expect(sql).toContain('uq_subscriptions_active_business')
    expect(sql).toContain("('free_trial'")
    expect(sql).toContain("('starter'")
    expect(sql).toContain("('growth'")
    expect(sql).toContain('create or replace function public.start_default_subscription')
    expect(sql).toContain('after insert on public.businesses')
    expect(sql).toContain('enable row level security')
    // Function has SECURITY DEFINER, fixed search_path, and service-role-only EXECUTE
    expect(sql).toContain('language plpgsql')
    expect(sql).toContain('security definer')
    expect(sql).toContain('set search_path = public')
    expect(sql).toContain('revoke all on function public.start_default_subscription() from public')
    expect(sql).toContain('revoke all on function public.start_default_subscription() from anon')
    expect(sql).toContain('revoke all on function public.start_default_subscription() from authenticated')
    expect(sql).toContain('grant execute on function public.start_default_subscription() to service_role')
    // Trigger is created for the function
    expect(sql).toContain('create trigger businesses_start_subscription after insert on public.businesses')
  })

  it('027 adds ai_request_logs for cost tracking', () => {
    const sql = readMigration('027_ai_request_logs.sql')

    expect(sql).toContain('create table if not exists public.ai_request_logs')
    expect(sql).toContain('prompt_tokens integer not null default 0')
    expect(sql).toContain('completion_tokens integer not null default 0')
    expect(sql).toContain('total_tokens integer not null default 0')
    expect(sql).toContain('cost_usd numeric(14,6) not null default 0')
    expect(sql).toContain('status text not null default')
    expect(sql).toContain('idx_ai_request_logs_business_created')
    expect(sql).toContain('idx_ai_request_logs_model')
    expect(sql).toContain('enable row level security')
    expect(sql).toContain('ai_request_logs viewable to business members')
    expect(sql).toContain('grant select on public.ai_request_logs to authenticated')
    expect(sql).toContain('grant all on public.ai_request_logs to service_role')
  })

  it('028 adds extended onboarding states for guided wizard', () => {
    const sql = readMigration('028_onboarding_extended.sql')

    expect(sql).toContain('businesses_onboarding_state_check')
    expect(sql).toContain("'connect_channel'")
    expect(sql).toContain("'import_data'")
    expect(sql).toContain("'go_live_checklist'")
    expect(sql).not.toContain("DROP COLUMN")
  })

  it('029 adds briefings table and per-business briefing settings', () => {
    const sql = readMigration('029_briefing.sql')

    expect(sql).toContain('create table if not exists public.briefings')
    expect(sql).toContain('period_start timestamptz not null')
    expect(sql).toContain('period_end timestamptz not null')
    expect(sql).toContain('orders_count integer not null default 0')
    expect(sql).toContain('revenue_ngn numeric(12,2) not null default 0')
    expect(sql).toContain('new_customers integer not null default 0')
    expect(sql).toContain('unanswered_conversations integer not null default 0')
    expect(sql).toContain('handed_over_conversations integer not null default 0')
    expect(sql).toContain('low_stock_products integer not null default 0')
    expect(sql).toContain('failed_outbound_messages integer not null default 0')
    expect(sql).toContain('suggested_action text')
    expect(sql).toContain('suggested_action_source text')
    expect(sql).toContain('idx_briefings_business_period')
    expect(sql).toContain('idx_briefings_generated')
    expect(sql).toContain('enable row level security')
    expect(sql).toContain('briefings viewable to business members')
    expect(sql).toContain('grant select on public.briefings to authenticated')
    expect(sql).toContain('grant all on public.briefings to service_role')
    expect(sql).toContain('briefing_enabled boolean not null default true')
    expect(sql).toContain('briefing_time time not null default')
  })

  it('031 adds owner_chat_confirmations table with rate limit function', () => {
    const sql = readMigration('031_owner_chat_confirmations.sql')

    expect(sql).toContain('create table if not exists public.owner_chat_confirmations')
    expect(sql).toContain('link_id uuid not null references public.owner_chat_links')
    expect(sql).toContain('code text not null unique')
    expect(sql).toContain('expires_at timestamptz not null')
    expect(sql).toContain('consumed_at timestamptz')
    expect(sql).toContain('idx_owner_chat_confirmations_link')
    expect(sql).toContain('idx_owner_chat_confirmations_code')
    expect(sql).toContain('idx_owner_chat_confirmations_expires')
    expect(sql).toContain('enable row level security')
    expect(sql).toContain('owner_chat_confirmations owner read')
    expect(sql).toContain('grant select on public.owner_chat_confirmations to authenticated')
    expect(sql).toContain('grant all on public.owner_chat_confirmations to service_role')
    expect(sql).toContain('create or replace function public.check_owner_chat_confirmation_rate_limit')
    expect(sql).toContain('language plpgsql')
    expect(sql).toContain('security definer')
    expect(sql).toContain('set search_path = public')
    expect(sql).toContain('revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from public')
    expect(sql).toContain('grant execute on function public.check_owner_chat_confirmation_rate_limit(uuid) to service_role')
  })

  it('031 adds owner_chat_confirmations table with rate limit function', () => {
    const sql = readMigration('031_owner_chat_confirmations.sql')

    expect(sql).toContain('create table if not exists public.owner_chat_confirmations')
    expect(sql).toContain('link_id uuid not null references public.owner_chat_links')
    expect(sql).toContain('code text not null unique')
    expect(sql).toContain('expires_at timestamptz not null')
    expect(sql).toContain('consumed_at timestamptz')
    expect(sql).toContain('idx_owner_chat_confirmations_link')
    expect(sql).toContain('idx_owner_chat_confirmations_code')
    expect(sql).toContain('idx_owner_chat_confirmations_expires')
    expect(sql).toContain('enable row level security')
    expect(sql).toContain('owner_chat_confirmations owner read')
    expect(sql).toContain('grant select on public.owner_chat_confirmations to authenticated')
    expect(sql).toContain('grant all on public.owner_chat_confirmations to service_role')
    expect(sql).toContain('create or replace function public.check_owner_chat_confirmation_rate_limit')
    expect(sql).toContain('language plpgsql')
    expect(sql).toContain('security definer')
    expect(sql).toContain('set search_path = public')
    expect(sql).toContain('revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from public')
    expect(sql).toContain('grant execute on function public.check_owner_chat_confirmation_rate_limit(uuid) to service_role')
  })

  it('032 fixes is_platform_member EXECUTE privileges', () => {
    const sql = readMigration('032_is_platform_member_fix.sql')
    const definition = readMigration('022_platform_owner.sql')

    expect(sql).toContain('revoke execute on function public.is_platform_member(uuid) from public')
    expect(sql).toContain('revoke execute on function public.is_platform_member(uuid) from anon')
    expect(sql).toContain('revoke execute on function public.is_platform_member(uuid) from authenticated')
    expect(sql).toContain('grant execute on function public.is_platform_member(uuid) to service_role')
    expect(definition).toContain('language sql')
    expect(definition).toContain('security definer')
    expect(definition).toContain('set search_path = public')
    expect(definition).toContain('select false')
  })

  it('037 locks server-only RPCs to service_role using their real signatures', () => {
    const sql = readMigration('037_rpc_privilege_fix.sql')
    const serverOnlyFunctions = [
      'record_payment_intent(uuid, uuid, text, text)',
      'finalize_payment(uuid, text, text, text, timestamptz)',
      'confirm_order_stock(uuid, uuid)',
      'start_default_subscription()',
      'create_secret(text, text)',
      'get_business_secret(uuid, text)',
      'get_channel_secret(uuid)',
      'get_channel_outbound_secret(uuid)',
      'get_connector_secret(uuid)',
      'connector_connection_available(uuid, uuid)',
      'connector_upsert_product(uuid, uuid, text, jsonb)',
      'connector_upsert_product_v2(uuid, uuid, text, jsonb)',
      'connector_upsert_customer(uuid, uuid, text, jsonb)',
      'connector_upsert_inventory(uuid, uuid, text, uuid, integer, integer)',
      'connector_import_order(uuid, uuid, text, jsonb)',
    ]

    for (const signature of serverOnlyFunctions) {
      expect(sql).toContain(`revoke all on function public.${signature} from public, anon, authenticated`)
      expect(sql).toContain(`grant execute on function public.${signature} to service_role`)
    }
  })

  it('037 preserves authenticated access to member-checked business RPCs', () => {
    const sql = readMigration('037_rpc_privilege_fix.sql')
    const memberCheckedFunctions = [
      'is_business_member',
      'is_business_owner',
      'is_business_manager',
      'is_business_open',
      'adjust_inventory',
      'set_inventory_threshold',
      'create_order',
      'set_order_status',
      'set_payment_status',
      'set_order_notes',
      'adjust_variant_inventory',
      'get_product_relationships',
    ]

    for (const functionName of memberCheckedFunctions) {
      expect(sql).not.toContain(`revoke all on function public.${functionName}`)
    }

    for (const [migration, functionName] of [
      ['004_business_core.sql', 'is_business_member'],
      ['004_business_core.sql', 'adjust_inventory'],
      ['004_business_core.sql', 'set_inventory_threshold'],
      ['004_business_core.sql', 'create_order'],
      ['004_business_core.sql', 'set_order_status'],
      ['004_business_core.sql', 'set_payment_status'],
      ['004_business_core.sql', 'set_order_notes'],
      ['005_business_knowledge.sql', 'is_business_owner'],
      ['005_business_knowledge.sql', 'is_business_manager'],
      ['005_business_knowledge.sql', 'is_business_open'],
      ['016_phase6_intelligence.sql', 'adjust_variant_inventory'],
      ['016_phase6_intelligence.sql', 'get_product_relationships'],
    ]) {
      expect(readMigration(migration)).toMatch(new RegExp(`grant execute on function public\\.${functionName}\\([^;]*\\) to authenticated`, 'i'))
    }
  })

  it('038 reasserts the owner-chat rate-limit RPC as service-only', () => {
    const sql = readMigration('038_rpc_additional.sql')

    expect(sql).toContain('revoke all on function public.check_owner_chat_confirmation_rate_limit(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.check_owner_chat_confirmation_rate_limit(uuid) to service_role')
    expect(sql).toContain('revoke all on function public.is_platform_member(uuid) from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.is_platform_member(uuid) to service_role')
  })

  it('035 seeds topic-rule defaults for existing and new businesses', () => {
    const sql = readMigration('035_topic_rules.sql')

    expect(sql).toContain('create table if not exists public.ai_topic_rules')
    expect(sql).toContain('alter table public.ai_topic_rules enable row level security')
    expect(sql).toContain('default extensions.uuid_generate_v4()')
    expect(sql).toContain('create or replace function public.seed_default_ai_topic_rules_for_new_business()')
    expect(sql).toContain('after insert on public.businesses')
    expect(sql).toContain("(new.id, 'always_handoff', 'refunds'")
    expect(sql).toContain("(new.id, 'never_discuss', 'politics'")
    expect(sql).toContain('on conflict (business_id, rule_type, topic) do nothing')
    expect(sql).toContain('grant select, insert, update, delete on public.ai_topic_rules to authenticated')
    expect(sql).toContain('revoke execute on function public.seed_default_ai_topic_rules_for_new_business() from public, anon, authenticated')
  })

  it('035 and 036 provide the RLS-protected tables used by deterministic retrieval', () => {
    const topicRules = readMigration('035_topic_rules.sql')
    const scopeGuard = readMigration('036_scope_guard.sql')
    const sources = readFileSync(join(process.cwd(), 'lib', 'retrieval', 'sources.ts'), 'utf8')

    expect(sources).toContain(".from('ai_topic_rules')")
    expect(sources).toContain(".from('ai_scope_guard')")
    expect(topicRules).toContain('create table if not exists public.ai_topic_rules')
    expect(topicRules).toContain('alter table public.ai_topic_rules enable row level security')
    expect(scopeGuard).toContain('create table if not exists public.ai_scope_guard')
    expect(scopeGuard).toContain('alter table public.ai_scope_guard enable row level security')
    expect(scopeGuard).toContain('create policy "ai_scope_guard viewable to business members"')
  })

  it('verify.ts has Whapi verification probe', () => {
    const sql = readFileSync(join(process.cwd(), 'lib', 'channels', 'verify.ts'), 'utf8')
    expect(sql).toContain('async function verifyWhapi')
    expect(sql).toContain('channel ===')
    expect(sql).toContain('return verifyWhapi')
    expect(sql).toContain("'whapi'")
  })

  it('health.ts includes Whapi in verification probe', () => {
    const sql = readFileSync(join(process.cwd(), 'lib', 'channels', 'health.ts'), 'utf8')
    expect(sql).toContain("channel === 'whapi'")
  })

  it('provisioning.ts has Whapi webhook registration', () => {
    const sql = readFileSync(join(process.cwd(), 'lib', 'channels', 'provisioning.ts'), 'utf8')
    expect(sql).toContain("connection.channel === 'whapi'")
    expect(sql).toContain('WHAPI_BASE_URL')
    expect(sql).toContain("CHANNEL_WEBHOOK_CREDENTIAL_MISSING")
  })

  it('043 implements reversible tombstones without changing business or billing status', () => {
    const sql = readMigration('043_reversible_business_soft_delete.sql')

    expect(sql).toContain('add column if not exists deleted_at timestamptz')
    expect(sql).toContain('create or replace function public.soft_delete_business')
    expect(sql).toContain('create or replace function public.restore_business')
    expect(sql).toContain('create trigger businesses_protect_tombstone')
    expect(sql).toContain("'business.soft_deleted'")
    expect(sql).toContain("'business.restored'")
    expect(sql).toContain('public.is_business_member(id)')
    expect(sql).toContain('public.is_business_auditor(business_id)')
    expect(sql).toContain('drop policy if exists "businesses can be deleted by owners"')
    expect(sql).not.toContain('delete from public.businesses')
    expect(sql).not.toContain('update public.subscriptions')
    expect(sql).not.toContain("set status = 'archived'")
  })
})
