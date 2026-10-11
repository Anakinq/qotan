-- Migration 030: Owner-by-chat (Phase 4.3)
--
-- Links an owner's Telegram/WhatsApp identity to their platform owner role
-- via a one-time link code. Messages from linked identities are routed to
-- an owner command handler instead of the customer AI.

create table if not exists public.owner_chat_links (
  id uuid primary key default uuid_generate_v4(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  channel text not null check (channel in ('telegram', 'whatsapp')),
  channel_connection_id uuid not null references public.channel_connections(id) on delete cascade,
  channel_identity_id uuid references public.channel_identities(id) on delete set null,
  external_user_id text not null,
  external_username text,
  link_code text not null unique,
  link_code_expires_at timestamptz not null,
  linked_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists uq_owner_chat_link_unique
  on public.owner_chat_links(owner_user_id, business_id, channel)
  where revoked_at is null;

create index if not exists idx_owner_chat_links_code on public.owner_chat_links(link_code);
create index if not exists idx_owner_chat_links_external on public.owner_chat_links(channel, external_user_id);

comment on table public.owner_chat_links is 'One-time link codes connecting owner chat identities to platform owner role (Phase 4.3)';

drop trigger if exists owner_chat_links_updated_at on public.owner_chat_links;
create trigger owner_chat_links_updated_at before update on public.owner_chat_links
for each row execute procedure public.update_updated_at_column();

-- Per-business AI pause state for owner-by-chat
alter table public.businesses
  add column if not exists ai_paused boolean not null default false,
  add column if not exists ai_paused_by uuid references public.profiles(id) on delete set null,
  add column if not exists ai_paused_at timestamptz;

comment on column public.businesses.ai_paused is 'AI globally paused for this business via owner chat command';
comment on column public.businesses.ai_paused_by is 'Owner user who paused AI';
comment on column public.businesses.ai_paused_at is 'When AI was paused';

alter table public.businesses enable row level security;

-- Owner chat links: readable by platform owners and the owning user; writable by service role
alter table public.owner_chat_links enable row level security;

drop policy if exists "owner_chat_links owner read" on public.owner_chat_links;
create policy "owner_chat_links owner read" on public.owner_chat_links for select
using (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
  or auth.uid() = owner_user_id
);

drop policy if exists "owner_chat_links owner write" on public.owner_chat_links;
create policy "owner_chat_links owner write" on public.owner_chat_links for insert
with check (
  public.is_platform_owner()
  or public.is_platform_admin()
  or exists (
    select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.role in ('qotan_owner','qotan_admin')
  )
  or auth.uid() = owner_user_id
);

grant select on public.owner_chat_links to authenticated;
grant all on public.owner_chat_links to service_role;