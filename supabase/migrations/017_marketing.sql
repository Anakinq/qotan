-- Phase 7: Marketing Engine
--
-- Tables:
--   marketing_campaigns         — campaign container
--   marketing_content           — platform-specific content items
--   marketing_content_products  — content-to-product junction
--   marketing_publications      — publication records + idempotency + analytics foundation

-- ---------------------------------------------------------------------------
-- marketing_campaigns
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_campaigns (
  id              uuid primary key default uuid_generate_v4(),
  business_id     uuid not null references public.businesses(id) on delete cascade,
  name            text not null,
  objective       text,
  description     text,
  status          text not null default 'draft'
    check (status in (
      'draft','pending_approval','approved','publishing',
      'published','partially_published','failed','cancelled'
    )),
  target_segment  text check (target_segment in (
    'all','new','active','inactive','high_value','frequent','at_risk'
  ) or target_segment is null),
  start_date      timestamptz,
  end_date        timestamptz,
  created_by      uuid references public.profiles(id) on delete set null,
  approved_by     uuid references public.profiles(id) on delete set null,
  approved_at     timestamptz,
  cancelled_at    timestamptz,
  cancel_reason   text,
  metadata        jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_marketing_campaigns_business
  on public.marketing_campaigns(business_id);

create index if not exists idx_marketing_campaigns_business_status
  on public.marketing_campaigns(business_id, status);

create index if not exists idx_marketing_campaigns_business_created
  on public.marketing_campaigns(business_id, created_at desc);

alter table public.marketing_campaigns enable row level security;

drop policy if exists marketing_campaigns_select on public.marketing_campaigns;
create policy marketing_campaigns_select on public.marketing_campaigns
  for select using (public.is_business_member(business_id));

drop policy if exists marketing_campaigns_insert on public.marketing_campaigns;
create policy marketing_campaigns_insert on public.marketing_campaigns
  for insert with check (public.is_business_manager(business_id));

drop policy if exists marketing_campaigns_update on public.marketing_campaigns;
create policy marketing_campaigns_update on public.marketing_campaigns
  for update using (public.is_business_manager(business_id));

drop policy if exists marketing_campaigns_delete on public.marketing_campaigns;
create policy marketing_campaigns_delete on public.marketing_campaigns
  for delete using (public.is_business_manager(business_id));

-- ---------------------------------------------------------------------------
-- marketing_content
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_content (
  id                uuid primary key default uuid_generate_v4(),
  business_id       uuid not null references public.businesses(id) on delete cascade,
  campaign_id       uuid not null references public.marketing_campaigns(id) on delete cascade,
  channel           text not null check (channel in (
    'telegram','whatsapp','instagram','facebook','x','email'
  )),
  content_type      text not null default 'text'
    check (content_type in ('text','image_caption','email','link_post')),
  subject           text,
  body              text not null,
  hashtags          text[],
  media_urls        text[] not null default '{}',
  status            text not null default 'draft'
    check (status in (
      'draft','pending_approval','approved','scheduled',
      'publishing','published','partially_published','failed','cancelled'
    )),
  scheduled_at      timestamptz,
  timezone          text,
  source            text not null default 'manual'
    check (source in ('ai_generated','manual','manual_edited')),
  is_ai_edited      boolean not null default false,
  approved_by       uuid references public.profiles(id) on delete set null,
  approved_at       timestamptz,
  rejection_reason  text,
  published_at      timestamptz,
  metadata          jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_marketing_content_business
  on public.marketing_content(business_id);

create index if not exists idx_marketing_content_campaign
  on public.marketing_content(campaign_id);

create index if not exists idx_marketing_content_business_status
  on public.marketing_content(business_id, status);

create index if not exists idx_marketing_content_scheduled
  on public.marketing_content(scheduled_at, status)
  where status = 'scheduled';

alter table public.marketing_content enable row level security;

drop policy if exists marketing_content_select on public.marketing_content;
create policy marketing_content_select on public.marketing_content
  for select using (public.is_business_member(business_id));

drop policy if exists marketing_content_insert on public.marketing_content;
create policy marketing_content_insert on public.marketing_content
  for insert with check (public.is_business_manager(business_id));

drop policy if exists marketing_content_update on public.marketing_content;
create policy marketing_content_update on public.marketing_content
  for update using (public.is_business_manager(business_id));

drop policy if exists marketing_content_delete on public.marketing_content;
create policy marketing_content_delete on public.marketing_content
  for delete using (public.is_business_manager(business_id));

-- ---------------------------------------------------------------------------
-- marketing_content_products (junction)
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_content_products (
  id          uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  content_id  uuid not null references public.marketing_content(id) on delete cascade,
  product_id  uuid not null references public.products(id) on delete cascade,
  variant_id  uuid references public.product_variants(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (business_id, content_id, product_id)
);

create index if not exists idx_mcp_business
  on public.marketing_content_products(business_id);

create index if not exists idx_mcp_content
  on public.marketing_content_products(content_id);

alter table public.marketing_content_products enable row level security;

drop policy if exists mcp_select on public.marketing_content_products;
create policy mcp_select on public.marketing_content_products
  for select using (public.is_business_member(business_id));

drop policy if exists mcp_insert on public.marketing_content_products;
create policy mcp_insert on public.marketing_content_products
  for insert with check (public.is_business_manager(business_id));

drop policy if exists mcp_delete on public.marketing_content_products;
create policy mcp_delete on public.marketing_content_products
  for delete using (public.is_business_manager(business_id));

-- ---------------------------------------------------------------------------
-- marketing_publications (analytics foundation + idempotency)
-- ---------------------------------------------------------------------------

create table if not exists public.marketing_publications (
  id                    uuid primary key default uuid_generate_v4(),
  business_id           uuid not null references public.businesses(id) on delete cascade,
  content_id            uuid not null references public.marketing_content(id) on delete cascade,
  campaign_id           uuid not null references public.marketing_campaigns(id) on delete cascade,
  channel               text not null check (channel in (
    'telegram','whatsapp','instagram','facebook','x','email'
  )),
  channel_connection_id uuid references public.channel_connections(id) on delete set null,
  status                text not null default 'queued'
    check (status in ('queued','processing','sent','failed')),
  attempt_count         integer not null default 0,
  claimed_at            timestamptz,
  sent_at               timestamptz,
  failed_at             timestamptz,
  last_error            jsonb check (jsonb_typeof(last_error) = 'object'),
  provider_message_id   text,
  idempotency_key       text not null,
  metadata              jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (business_id, content_id, channel)
);

create index if not exists idx_mp_business
  on public.marketing_publications(business_id);

create index if not exists idx_mp_content
  on public.marketing_publications(content_id);

create index if not exists idx_mp_campaign
  on public.marketing_publications(campaign_id);

create index if not exists idx_mp_status
  on public.marketing_publications(business_id, status)
  where status in ('queued', 'processing', 'failed');

alter table public.marketing_publications enable row level security;

drop policy if exists mp_select on public.marketing_publications;
create policy mp_select on public.marketing_publications
  for select using (public.is_business_member(business_id));

-- All other DML on marketing_publications is service-role only (no member INSERT/UPDATE/DELETE policies).
