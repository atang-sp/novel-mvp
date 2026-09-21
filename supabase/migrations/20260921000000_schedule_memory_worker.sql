-- Run the background worker from Supabase so Vercel Hobby deployments do not
-- depend on Vercel Cron. Secret values are provisioned separately in Vault.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

create or replace function public.invoke_memory_worker()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  worker_url text;
  worker_secret text;
  request_id bigint;
begin
  select decrypted_secret
    into worker_url
    from vault.decrypted_secrets
   where name = 'memory_worker_app_url'
   limit 1;

  select decrypted_secret
    into worker_secret
    from vault.decrypted_secrets
   where name = 'memory_worker_cron_secret'
   limit 1;

  if nullif(worker_url, '') is null or nullif(worker_secret, '') is null then
    raise warning 'Memory worker Vault secrets are not configured';
    return null;
  end if;

  if worker_url !~ '^https://[^/]+(?:/.*)?$' then
    raise warning 'Memory worker URL must use HTTPS';
    return null;
  end if;

  select net.http_post(
    url := pg_catalog.rtrim(worker_url, '/') || '/api/internal/memory-jobs',
    body := pg_catalog.jsonb_build_object('source', 'supabase-cron'),
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || worker_secret
    ),
    timeout_milliseconds := 60000
  ) into request_id;

  return request_id;
end;
$$;

revoke execute on function public.invoke_memory_worker() from public, anon, authenticated;
grant execute on function public.invoke_memory_worker() to service_role;

do $$
declare
  existing_job_id bigint;
begin
  select jobid
    into existing_job_id
    from cron.job
   where jobname = 'memory-worker-every-5-minutes'
   limit 1;

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'memory-worker-every-5-minutes',
    '*/5 * * * *',
    'select public.invoke_memory_worker();'
  );
end;
$$;

