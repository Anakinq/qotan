create extension if not exists "uuid-ossp";

create table if not exists public.profiles (
  id uuid primary key default uuid_generate_v4(),
  email text not null unique,
  full_name text,
  avatar_url text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.businesses (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  slug text not null unique,
  logo text,
  description text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.business_members (
  id uuid primary key default uuid_generate_v4(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'staff' check (role in ('owner', 'admin', 'staff')),
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create index if not exists idx_businesses_slug on public.businesses(slug);
create index if not exists idx_business_members_business on public.business_members(business_id);
create index if not exists idx_business_members_user on public.business_members(user_id);

create or replace function public.update_updated_at_column()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists businesses_updated_at on public.businesses;
create trigger businesses_updated_at
before update on public.businesses
for each row execute procedure public.update_updated_at_column();

drop trigger if exists business_members_updated_at on public.business_members;
create trigger business_members_updated_at
before update on public.business_members
for each row execute procedure public.update_updated_at_column();

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at
before update on public.profiles
for each row execute procedure public.update_updated_at_column();

alter table public.profiles enable row level security;
alter table public.businesses enable row level security;
alter table public.business_members enable row level security;

drop policy if exists "profiles are viewable by their owner" on public.profiles;
create policy "profiles are viewable by their owner"
on public.profiles
for select using (auth.uid() = id);

drop policy if exists "profiles can be updated by their owner" on public.profiles;
create policy "profiles can be updated by their owner"
on public.profiles
for update using (auth.uid() = id);

drop policy if exists "businesses are viewable to members" on public.businesses;
create policy "businesses are viewable to members"
on public.businesses
for select using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = businesses.id and bm.user_id = auth.uid()
  )
);

drop policy if exists "businesses can be updated by owners or admins" on public.businesses;
create policy "businesses can be updated by owners or admins"
on public.businesses
for update using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = businesses.id and bm.user_id = auth.uid() and bm.role in ('owner', 'admin')
  )
);

drop policy if exists "business_members are viewable to business members" on public.business_members;
create policy "business_members are viewable to business members"
on public.business_members
for select using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id and bm.user_id = auth.uid()
  )
);

drop policy if exists "business_members can be updated by owners or admins" on public.business_members;
create policy "business_members can be updated by owners or admins"
on public.business_members
for update using (
  exists (
    select 1 from public.business_members bm
    where bm.business_id = business_members.business_id and bm.user_id = auth.uid() and bm.role in ('owner', 'admin')
  )
);
