-- =============================================================================
-- 005_business_knowledge.sql
-- Phase 3: Qotan Business Knowledge & Intelligence Layer.
--
-- Adds tenant-isolated tables that capture the knowledge a business lives on:
--   business_profiles, business_hours, business_delivery, business_delivery_zones,
--   business_payment_info, business_policies, business_faqs,
--   knowledge_documents, knowledge_chunks
--
-- Also adds:
--   - is_business_owner / is_business_manager helpers (owner+admin)
--   - is_business_open(...) SECURITY DEFINER RPC so future automation can answer
--     "are you open now?" without hardcoded logic
--   - a private `business-documents` storage bucket (no public policies; access
--     is only ever granted through short-lived server-side signed URLs)
--
-- Append-only: runs exactly once in order after 001, 002, 003, 004.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- BUSINESS PROFILES (1:1 with businesses; structured facts for future AI)
-- -----------------------------------------------------------------------------
create table if not exists public.business_profiles (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  phone text,
  email text,
  website text,
  address text,
  city text,
  state text,
  country text not null default 'NG',
  timezone text not null default 'Africa/Lagos',
  currency text not null default 'NGN',
  industry text,
  support_email text,
  support_phone text,
  social_links jsonb not null default '{}' check (jsonb_typeof(social_links) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- BUSINESS HOURS (1:many; multiple opening periods per day are allowed)
-- ISO week: day_of_week 1 = Monday ... 7 = Sunday.
-- A row with is_closed = true represents a full-day closure.
-- -----------------------------------------------------------------------------
create table if not exists public.business_hours (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  day_of_week integer not null check (day_of_week between 1 and 7),
  open_time time not null,
  close_time time not null,
  is_closed boolean not null default false,
  label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, day_of_week, open_time, close_time)
);

create index if not exists idx_business_hours_business on public.business_hours(business_id, day_of_week);

-- -----------------------------------------------------------------------------
-- BUSINESS DELIVERY (1:1 base config) + ZONES (1:many, per-area pricing)
-- -----------------------------------------------------------------------------
create table if not exists public.business_delivery (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  delivery_available boolean not null default false,
  delivery_fee numeric(12, 2) not null default 0 check (delivery_fee >= 0),
  free_delivery_threshold numeric(12, 2) check (free_delivery_threshold >= 0),
  estimated_minutes integer check (estimated_minutes between 1 and 10080),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.business_delivery_zones (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  fee numeric(12, 2) not null default 0 check (fee >= 0),
  free_delivery_threshold numeric(12, 2) check (free_delivery_threshold >= 0),
  estimated_minutes integer check (estimated_minutes between 1 and 10080),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, name)
);

create index if not exists idx_business_delivery_zones_business on public.business_delivery_zones(business_id, is_active);

-- -----------------------------------------------------------------------------
-- BUSINESS PAYMENT INFORMATION (operational, customer-facing facts only)
-- NEVER store API/provider secret keys here; those live in Supabase Vault.
-- -----------------------------------------------------------------------------
create table if not exists public.business_payment_info (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  accepted_methods text[] not null default '{}',
  bank_name text,
  account_name text,
  account_number text check (account_number is null or account_number ~ '^[0-9]{6,20}$'),
  payment_instructions text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- BUSINESS POLICIES (source of truth for policy content; one active per type)
-- -----------------------------------------------------------------------------
create table if not exists public.business_policies (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  type text not null check (type in ('return', 'refund', 'cancellation', 'delivery', 'payment', 'privacy', 'customer_service', 'other')),
  title text not null,
  content text not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_business_policies_business on public.business_policies(business_id);
create index if not exists idx_business_policies_business_active on public.business_policies(business_id, is_active);
create index if not exists idx_business_policies_title_trgm on public.business_policies using gin (title gin_trgm_ops);
create index if not exists idx_business_policies_content_trgm on public.business_policies using gin (content gin_trgm_ops);

-- At most one ACTIVE policy per type per business.
create unique index if not exists idx_business_policies_active_type
  on public.business_policies(business_id, type) where is_active;

-- -----------------------------------------------------------------------------
-- BUSINESS FAQS
-- -----------------------------------------------------------------------------
create table if not exists public.business_faqs (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  question text not null,
  answer text not null,
  category text,
  is_active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_business_faqs_business on public.business_faqs(business_id);
create index if not exists idx_business_faqs_business_active on public.business_faqs(business_id, is_active);
create index if not exists idx_business_faqs_question_trgm on public.business_faqs using gin (question gin_trgm_ops);
create index if not exists idx_business_faqs_answer_trgm on public.business_faqs using gin (answer gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- KNOWLEDGE DOCUMENTS (metadata + secure storage reference; never the content)
-- -----------------------------------------------------------------------------
create table if not exists public.knowledge_documents (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  file_name text not null,
  storage_path text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes >= 0),
  status text not null default 'uploaded' check (status in ('uploaded', 'processing', 'ready', 'failed')),
  status_message text,
  title text,
  source text,
  chunk_count integer not null default 0,
  extracted_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_knowledge_documents_business on public.knowledge_documents(business_id);
create index if not exists idx_knowledge_documents_business_status on public.knowledge_documents(business_id, status);
create index if not exists idx_knowledge_documents_title_trgm on public.knowledge_documents using gin (title gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- KNOWLEDGE CHUNKS (searchable extracted text, tied to their source document)
-- -----------------------------------------------------------------------------
create table if not exists public.knowledge_chunks (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  chunk_index integer not null,
  content text not null,
  source_title text,
  source_location text,
  created_at timestamptz not null default now()
);

create index if not exists idx_knowledge_chunks_business on public.knowledge_chunks(business_id);
create index if not exists idx_knowledge_chunks_document on public.knowledge_chunks(document_id);
create index if not exists idx_knowledge_chunks_content_trgm on public.knowledge_chunks using gin (content gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- updated_at triggers for every mutable new table
-- -----------------------------------------------------------------------------
drop trigger if exists business_profiles_updated_at on public.business_profiles;
create trigger business_profiles_updated_at
before update on public.business_profiles
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_hours_updated_at on public.business_hours;
create trigger business_hours_updated_at
before update on public.business_hours
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_delivery_updated_at on public.business_delivery;
create trigger business_delivery_updated_at
before update on public.business_delivery
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_delivery_zones_updated_at on public.business_delivery_zones;
create trigger business_delivery_zones_updated_at
before update on public.business_delivery_zones
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_payment_info_updated_at on public.business_payment_info;
create trigger business_payment_info_updated_at
before update on public.business_payment_info
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_policies_updated_at on public.business_policies;
create trigger business_policies_updated_at
before update on public.business_policies
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_faqs_updated_at on public.business_faqs;
create trigger business_faqs_updated_at
before update on public.business_faqs
for each row execute procedure public.update_updated_at_column();

drop trigger if exists knowledge_documents_updated_at on public.knowledge_documents;
create trigger knowledge_documents_updated_at
before update on public.knowledge_documents
for each row execute procedure public.update_updated_at_column();

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================

alter table public.business_profiles enable row level security;
alter table public.business_hours enable row level security;
alter table public.business_delivery enable row level security;
alter table public.business_delivery_zones enable row level security;
alter table public.business_payment_info enable row level security;
alter table public.business_policies enable row level security;
alter table public.business_faqs enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.knowledge_chunks enable row level security;

-- Role helpers (owners + admins manage settings; members see everything).
create or replace function public.is_business_owner(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_members bm
    where bm.business_id = p_business_id and bm.user_id = auth.uid() and bm.role = 'owner'
  );
$$;

create or replace function public.is_business_manager(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.business_members bm
    where bm.business_id = p_business_id and bm.user_id = auth.uid() and bm.role in ('owner', 'admin')
  );
$$;

revoke execute on function public.is_business_owner(uuid) from public, anon;
revoke execute on function public.is_business_manager(uuid) from public, anon;
grant execute on function public.is_business_owner(uuid) to authenticated;
grant execute on function public.is_business_manager(uuid) to authenticated;

-- BUSINESS PROFILES (settings: managers only)
drop policy if exists "business_profiles viewable to business members" on public.business_profiles;
create policy "business_profiles viewable to business members"
on public.business_profiles for select using (public.is_business_member(business_id));

drop policy if exists "business_profiles manageable by owners and admins" on public.business_profiles;
create policy "business_profiles manageable by owners and admins"
on public.business_profiles for all using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

-- BUSINESS HOURS (content: members edit, managers delete)
drop policy if exists "business_hours viewable to business members" on public.business_hours;
create policy "business_hours viewable to business members"
on public.business_hours for select using (public.is_business_member(business_id));

drop policy if exists "business_hours can be inserted by business members" on public.business_hours;
create policy "business_hours can be inserted by business members"
on public.business_hours for insert with check (public.is_business_member(business_id));

drop policy if exists "business_hours can be updated by business members" on public.business_hours;
create policy "business_hours can be updated by business members"
on public.business_hours for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "business_hours can be deleted by owners and admins" on public.business_hours;
create policy "business_hours can be deleted by owners and admins"
on public.business_hours for delete using (public.is_business_manager(business_id));

-- BUSINESS DELIVERY (settings: managers only)
drop policy if exists "business_delivery viewable to business members" on public.business_delivery;
create policy "business_delivery viewable to business members"
on public.business_delivery for select using (public.is_business_member(business_id));

drop policy if exists "business_delivery manageable by owners and admins" on public.business_delivery;
create policy "business_delivery manageable by owners and admins"
on public.business_delivery for all using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

-- BUSINESS DELIVERY ZONES (content: members edit, managers delete)
drop policy if exists "business_delivery_zones viewable to business members" on public.business_delivery_zones;
create policy "business_delivery_zones viewable to business members"
on public.business_delivery_zones for select using (public.is_business_member(business_id));

drop policy if exists "business_delivery_zones can be inserted by business members" on public.business_delivery_zones;
create policy "business_delivery_zones can be inserted by business members"
on public.business_delivery_zones for insert with check (public.is_business_member(business_id));

drop policy if exists "business_delivery_zones can be updated by business members" on public.business_delivery_zones;
create policy "business_delivery_zones can be updated by business members"
on public.business_delivery_zones for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "business_delivery_zones can be deleted by owners and admins" on public.business_delivery_zones;
create policy "business_delivery_zones can be deleted by owners and admins"
on public.business_delivery_zones for delete using (public.is_business_manager(business_id));

-- BUSINESS PAYMENT INFORMATION (settings: managers only; customers only ever see it
-- through the business-facing responses, never provider secrets)
drop policy if exists "business_payment_info viewable to business members" on public.business_payment_info;
create policy "business_payment_info viewable to business members"
on public.business_payment_info for select using (public.is_business_member(business_id));

drop policy if exists "business_payment_info manageable by owners and admins" on public.business_payment_info;
create policy "business_payment_info manageable by owners and admins"
on public.business_payment_info for all using (public.is_business_manager(business_id))
with check (public.is_business_manager(business_id));

-- BUSINESS POLICIES (content: members edit, managers delete)
drop policy if exists "business_policies viewable to business members" on public.business_policies;
create policy "business_policies viewable to business members"
on public.business_policies for select using (public.is_business_member(business_id));

drop policy if exists "business_policies can be inserted by business members" on public.business_policies;
create policy "business_policies can be inserted by business members"
on public.business_policies for insert with check (public.is_business_member(business_id));

drop policy if exists "business_policies can be updated by business members" on public.business_policies;
create policy "business_policies can be updated by business members"
on public.business_policies for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "business_policies can be deleted by owners and admins" on public.business_policies;
create policy "business_policies can be deleted by owners and admins"
on public.business_policies for delete using (public.is_business_manager(business_id));

-- BUSINESS FAQS (content: members edit, managers delete)
drop policy if exists "business_faqs viewable to business members" on public.business_faqs;
create policy "business_faqs viewable to business members"
on public.business_faqs for select using (public.is_business_member(business_id));

drop policy if exists "business_faqs can be inserted by business members" on public.business_faqs;
create policy "business_faqs can be inserted by business members"
on public.business_faqs for insert with check (public.is_business_member(business_id));

drop policy if exists "business_faqs can be updated by business members" on public.business_faqs;
create policy "business_faqs can be updated by business members"
on public.business_faqs for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "business_faqs can be deleted by owners and admins" on public.business_faqs;
create policy "business_faqs can be deleted by owners and admins"
on public.business_faqs for delete using (public.is_business_manager(business_id));

-- KNOWLEDGE DOCUMENTS (content: members upload/edit, managers delete)
drop policy if exists "knowledge_documents viewable to business members" on public.knowledge_documents;
create policy "knowledge_documents viewable to business members"
on public.knowledge_documents for select using (public.is_business_member(business_id));

drop policy if exists "knowledge_documents can be inserted by business members" on public.knowledge_documents;
create policy "knowledge_documents can be inserted by business members"
on public.knowledge_documents for insert with check (public.is_business_member(business_id));

drop policy if exists "knowledge_documents can be updated by business members" on public.knowledge_documents;
create policy "knowledge_documents can be updated by business members"
on public.knowledge_documents for update using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "knowledge_documents can be deleted by owners and admins" on public.knowledge_documents;
create policy "knowledge_documents can be deleted by owners and admins"
on public.knowledge_documents for delete using (public.is_business_manager(business_id));

-- KNOWLEDGE CHUNKS (read-only for members; written only by the processing
-- pipeline through the service role)
drop policy if exists "knowledge_chunks viewable to business members" on public.knowledge_chunks;
create policy "knowledge_chunks viewable to business members"
on public.knowledge_chunks for select using (public.is_business_member(business_id));

-- =============================================================================
-- SECURITY DEFINER RPC: is_business_open
-- Answers "are you open now?" using the business's timezone and hours table.
-- Returns jsonb {ok, open, day_closed, timezone, day_of_week, local_time, period?}.
-- =============================================================================
create or replace function public.is_business_open(p_business_id uuid, p_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_member boolean;
  v_timezone text;
  v_local timestamptz;
  v_dow integer;
  v_time time;
  v_count integer;
  v_hour record;
begin
  select public.is_business_member(p_business_id) into v_member;
  if not v_member then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select timezone into v_timezone from public.business_profiles where business_id = p_business_id;
  v_timezone := coalesce(v_timezone, 'Africa/Lagos');

  v_local := coalesce(p_at, now());
  v_dow := extract(isodow from v_local at time zone v_timezone);
  v_time := (v_local at time zone v_timezone)::time;

  select count(*) into v_count
  from public.business_hours
  where business_id = p_business_id and day_of_week = v_dow and is_closed;

  if v_count > 0 then
    return jsonb_build_object(
      'ok', true, 'open', false, 'day_closed', true,
      'timezone', v_timezone, 'day_of_week', v_dow, 'local_time', v_time
    );
  end if;

  for v_hour in
    select open_time, close_time, label
    from public.business_hours
    where business_id = p_business_id and day_of_week = v_dow and not is_closed
    order by open_time
  loop
    if v_hour.open_time < v_hour.close_time then
      if v_time >= v_hour.open_time and v_time < v_hour.close_time then
        return jsonb_build_object(
          'ok', true, 'open', true, 'day_closed', false,
          'period', jsonb_build_object('open_time', v_hour.open_time, 'close_time', v_hour.close_time, 'label', v_hour.label),
          'timezone', v_timezone, 'day_of_week', v_dow, 'local_time', v_time
        );
      end if;
    else
      -- Overnight period, e.g. 22:00 -> 02:00
      if v_time >= v_hour.open_time or v_time < v_hour.close_time then
        return jsonb_build_object(
          'ok', true, 'open', true, 'day_closed', false,
          'period', jsonb_build_object('open_time', v_hour.open_time, 'close_time', v_hour.close_time, 'label', v_hour.label),
          'timezone', v_timezone, 'day_of_week', v_dow, 'local_time', v_time
        );
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true, 'open', false, 'day_closed', false,
    'timezone', v_timezone, 'day_of_week', v_dow, 'local_time', v_time
  );
end;
$$;

revoke execute on function public.is_business_open(uuid, timestamptz) from public, anon;
grant execute on function public.is_business_open(uuid, timestamptz) to authenticated;

-- =============================================================================
-- PRIVATE STORAGE BUCKET FOR BUSINESS DOCUMENTS
-- Files are only ever reachable through short-lived signed URLs that the
-- server generates with the service role. Nothing is public.
--
-- Postgres RLS ORs permissive policies together, so a `... and false` policy
-- would NOT override an existing broad permissive policy on storage.objects.
-- RESTRICTIVE policies instead AND with permissive ones and force the row to
-- be refused, so this bucket stays locked even if the project already grants
-- "authenticated can read any bucket". The policy is scoped to this bucket
-- only, so other buckets are unaffected, and the service role bypasses RLS.
-- =============================================================================
insert into storage.buckets (id, name, public)
values ('business-documents', 'business-documents', false)
on conflict (id) do nothing;

drop policy if exists "restrict business-documents objects" on storage.objects;
create policy "restrict business-documents objects"
on storage.objects as restrictive for all
using (bucket_id <> 'business-documents')
with check (bucket_id <> 'business-documents');
