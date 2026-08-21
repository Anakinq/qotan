-- =============================================================================
-- 006_ai_customer_agent.sql
-- Phase 4.1: Qotan AI Customer Agent — Foundation.
--
-- Adds the tenant-isolated foundation tables for the future AI customer agent:
--   ai_agent_settings     business-controlled agent configuration (1:1)
--   ai_conversations      one conversation belongs to exactly one business
--   ai_messages           messages belong to one conversation (indirectly tenant
--                         scoped through the conversation; business_id is
--                         denormalized for direct indexing and RLS, matching the
--                         order_items / knowledge_chunks convention)
--
-- Security posture (Phase 4.1 has NO business-action tools):
--   * Every conversation carries business_id; every message carries business_id.
--   * RLS scopes every row to business members (is_business_member).
--   * Members may only ever INSERT 'user' role messages. 'assistant' messages
--     are written exclusively by the server through the service role, so a
--     tenant can never forge assistant turns (prompt-injection defence).
--   * Agent settings are config, not code: the business can never override the
--     QOTAN core rules assembled in the application layer.
--   * No API keys, tokens, credentials or provider secrets are stored here.
--     Message metadata is a small, safe, structured jsonb object.
--
-- Append-only: runs exactly once in order after 001, 002, 003, 004, 005.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- AI AGENT SETTINGS (1:1 with business; sensible defaults, no setup required)
-- -----------------------------------------------------------------------------
create table if not exists public.ai_agent_settings (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  enabled boolean not null default true,
  agent_name text not null default 'Qotan Assistant',
  greeting text not null default 'Hello! How can I help you today?',
  tone text not null default 'friendly',
  instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- AI CONVERSATIONS
-- customer_id is nullable: anonymous / unidentified customers stay possible
-- (future channels may not identify a customer up front). channel is explicit
-- because not every conversation will originate from the website.
-- -----------------------------------------------------------------------------
create table if not exists public.ai_conversations (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  external_id text,
  channel text not null default 'web' check (channel in ('web', 'whatsapp', 'telegram', 'instagram', 'other')),
  status text not null default 'open' check (status in ('open', 'closed', 'waiting_for_customer', 'waiting_for_business')),
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_conversations_business_updated
  on public.ai_conversations(business_id, updated_at desc);
create index if not exists idx_ai_conversations_business_customer
  on public.ai_conversations(business_id, customer_id);
create index if not exists idx_ai_conversations_business_status
  on public.ai_conversations(business_id, status);

-- -----------------------------------------------------------------------------
-- AI MESSAGES (append-only; no updated_at by design)
-- content text not null: the message body. metadata holds only safe structured
-- provider info (model, latency_ms, usage) — NEVER keys or secrets.
-- -----------------------------------------------------------------------------
create table if not exists public.ai_messages (
  id uuid primary key default uuid_generate_v4(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system', 'tool')),
  content text not null,
  metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_messages_conversation_created
  on public.ai_messages(conversation_id, created_at);
create index if not exists idx_ai_messages_business_created
  on public.ai_messages(business_id, created_at);

-- -----------------------------------------------------------------------------
-- updated_at triggers for the mutable tables (messages are append-only)
-- -----------------------------------------------------------------------------
drop trigger if exists ai_agent_settings_updated_at on public.ai_agent_settings;
create trigger ai_agent_settings_updated_at
before update on public.ai_agent_settings
for each row execute procedure public.update_updated_at_column();

drop trigger if exists ai_conversations_updated_at on public.ai_conversations;
create trigger ai_conversations_updated_at
before update on public.ai_conversations
for each row execute procedure public.update_updated_at_column();

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================

alter table public.ai_agent_settings enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;

-- AI AGENT SETTINGS (settings: managers only, like business_profiles)
drop policy if exists "ai_agent_settings viewable to business members" on public.ai_agent_settings;
create policy "ai_agent_settings viewable to business members"
on public.ai_agent_settings for select using (public.is_business_member(business_id));

drop policy if exists "ai_agent_settings manageable by owners and admins" on public.ai_agent_settings;
create policy "ai_agent_settings manageable by owners and admins"
on public.ai_agent_settings for all using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

-- AI CONVERSATIONS (members run the internal test console: create, update status)
drop policy if exists "ai_conversations viewable to business members" on public.ai_conversations;
create policy "ai_conversations viewable to business members"
on public.ai_conversations for select using (public.is_business_member(business_id));

drop policy if exists "ai_conversations can be inserted by business members" on public.ai_conversations;
create policy "ai_conversations can be inserted by business members"
on public.ai_conversations for insert with check (public.is_business_member(business_id));

drop policy if exists "ai_conversations can be updated by business members" on public.ai_conversations;
create policy "ai_conversations can be updated by business members"
on public.ai_conversations for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "ai_conversations can be deleted by owners and admins" on public.ai_conversations;
create policy "ai_conversations can be deleted by owners and admins"
on public.ai_conversations for delete using (public.is_business_manager(business_id));

-- AI MESSAGES (members read; members insert only 'user' turns)
-- 'assistant' turns are written by the server via the service role, never by a
-- member session, so a tenant cannot forge assistant responses.
drop policy if exists "ai_messages viewable to business members" on public.ai_messages;
create policy "ai_messages viewable to business members"
on public.ai_messages for select using (public.is_business_member(business_id));

drop policy if exists "ai_messages can be inserted by business members" on public.ai_messages;
create policy "ai_messages can be inserted by business members"
on public.ai_messages for insert with check (public.is_business_member(business_id) and role = 'user');
