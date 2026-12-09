create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
declare
  missing_secrets text;
  app_url text;
begin
  select string_agg(required.name, ', ' order by required.name)
  into missing_secrets
  from (
    values
      ('qotan_app_url'),
      ('qotan_cron_channels_secret'),
      ('qotan_cron_automations_secret'),
      ('qotan_cron_marketing_secret'),
      ('qotan_cron_audit_cleanup_secret'),
      ('qotan_cron_briefing_secret')
  ) as required(name)
  where not exists (
    select 1
    from vault.decrypted_secrets secret
    where secret.name = required.name
      and nullif(secret.decrypted_secret, '') is not null
  );

  if missing_secrets is not null then
    raise exception 'Missing required Supabase Vault secrets: %', missing_secrets;
  end if;

  select decrypted_secret
  into app_url
  from vault.decrypted_secrets
  where name = 'qotan_app_url';

  if app_url !~ '^https://' then
    raise exception 'Supabase Vault secret qotan_app_url must be an HTTPS URL';
  end if;
end
$$;

select cron.schedule(
  'qotan-channels',
  '*/2 * * * *',
  $job$
    select net.http_get(
      url := (
        select rtrim(decrypted_secret, '/') || '/api/cron/channels'
        from vault.decrypted_secrets
        where name = 'qotan_app_url'
      ),
      headers := jsonb_build_object(
        'x-qotan-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'qotan_cron_channels_secret')
      ),
      timeout_milliseconds := 60000
    );
  $job$
);

select cron.schedule(
  'qotan-automations',
  '*/5 * * * *',
  $job$
    select net.http_get(
      url := (
        select rtrim(decrypted_secret, '/') || '/api/cron/automations'
        from vault.decrypted_secrets
        where name = 'qotan_app_url'
      ),
      headers := jsonb_build_object(
        'x-qotan-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'qotan_cron_automations_secret')
      ),
      timeout_milliseconds := 60000
    );
  $job$
);

select cron.schedule(
  'qotan-marketing',
  '*/15 * * * *',
  $job$
    select net.http_get(
      url := (
        select rtrim(decrypted_secret, '/') || '/api/cron/marketing'
        from vault.decrypted_secrets
        where name = 'qotan_app_url'
      ),
      headers := jsonb_build_object(
        'x-qotan-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'qotan_cron_marketing_secret')
      ),
      timeout_milliseconds := 60000
    );
  $job$
);

select cron.schedule(
  'qotan-audit-cleanup',
  '0 3 * * *',
  $job$
    select net.http_get(
      url := (
        select rtrim(decrypted_secret, '/') || '/api/cron/audit-cleanup'
        from vault.decrypted_secrets
        where name = 'qotan_app_url'
      ),
      headers := jsonb_build_object(
        'x-qotan-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'qotan_cron_audit_cleanup_secret')
      ),
      timeout_milliseconds := 60000
    );
  $job$
);

select cron.schedule(
  'qotan-briefing',
  '0 * * * *',
  $job$
    select net.http_get(
      url := (
        select rtrim(decrypted_secret, '/') || '/api/cron/briefing'
        from vault.decrypted_secrets
        where name = 'qotan_app_url'
      ),
      headers := jsonb_build_object(
        'x-qotan-cron-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'qotan_cron_briefing_secret')
      ),
      timeout_milliseconds := 60000
    );
  $job$
);
