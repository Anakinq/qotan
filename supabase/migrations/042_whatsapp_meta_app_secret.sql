-- Keep the Meta webhook verify token and App Secret in separate Vault slots.
-- webhook_secret_id remains the GET hub.verify_token credential; this new
-- reference is used only for WhatsApp POST X-Hub-Signature-256 validation.
alter table public.channel_connections
  add column if not exists meta_app_secret_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.channel_connections'::regclass
      and conname = 'channel_connections_meta_app_secret_fkey'
  ) then
    alter table public.channel_connections
      add constraint channel_connections_meta_app_secret_fkey
      foreign key (meta_app_secret_id) references vault.secrets(id) on delete set null;
  end if;
end $$;

create or replace function public.get_channel_meta_app_secret(p_connection_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret_id uuid;
  v_secret text;
begin
  select meta_app_secret_id into v_secret_id
  from public.channel_connections
  where id = p_connection_id;

  if v_secret_id is null then
    return null;
  end if;

  select decrypted_secret::text into v_secret
  from vault.decrypted_secrets
  where id = v_secret_id;

  return v_secret;
end;
$$;

revoke execute on function public.get_channel_meta_app_secret(uuid) from public, anon, authenticated;
grant execute on function public.get_channel_meta_app_secret(uuid) to service_role;
