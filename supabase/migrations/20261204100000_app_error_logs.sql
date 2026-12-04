create table public.app_error_logs (
  id uuid primary key default gen_random_uuid(),
  request_id text,
  source text not null check (char_length(source) between 1 and 64),
  route text not null check (char_length(route) between 1 and 200),
  level text not null default 'error' check (level in ('warn', 'error')),
  error_code text not null check (char_length(error_code) between 1 and 64),
  http_status integer check (http_status is null or http_status between 100 and 599),
  user_id uuid references auth.users(id) on delete set null,
  story_id uuid references public.stories(id) on delete set null,
  provider text check (provider is null or char_length(provider) <= 64),
  upstream_status integer check (upstream_status is null or upstream_status between 100 and 599),
  message text,
  details jsonb,
  created_at timestamptz not null default now()
);

create index app_error_logs_created_idx on public.app_error_logs(created_at desc);
create index app_error_logs_request_id_idx on public.app_error_logs(request_id) where request_id is not null;
create index app_error_logs_story_id_idx on public.app_error_logs(story_id, created_at desc) where story_id is not null;
create index app_error_logs_user_id_idx on public.app_error_logs(user_id, created_at desc) where user_id is not null;
create index app_error_logs_error_code_idx on public.app_error_logs(error_code, created_at desc);

alter table public.app_error_logs enable row level security;
revoke all on public.app_error_logs from public, anon, authenticated;
grant select, insert on public.app_error_logs to service_role;

create function public.cleanup_app_error_logs()
returns void language sql set search_path = '' as $$
  delete from public.app_error_logs where created_at < now() - interval '30 days';
$$;

revoke all on function public.cleanup_app_error_logs() from public, anon, authenticated;
select cron.schedule('cleanup-app-error-logs-daily', '45 3 * * *', 'select public.cleanup_app_error_logs();');

notify pgrst, 'reload schema';
