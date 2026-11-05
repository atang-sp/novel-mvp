-- The worker can spend over a minute extracting continuity from a full chapter.
-- Keep the pg_net request open longer than the worker's 120 second function limit.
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
  select decrypted_secret into worker_url
    from vault.decrypted_secrets
   where name = 'memory_worker_app_url'
   limit 1;

  select decrypted_secret into worker_secret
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
    timeout_milliseconds := 130000
  ) into request_id;

  return request_id;
end;
$$;

revoke execute on function public.invoke_memory_worker() from public, anon, authenticated;
grant execute on function public.invoke_memory_worker() to service_role;
