-- Error rate alerting: aggregate error counts in time windows and store alerts.

create table public.app_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_type text not null check (char_length(alert_type) between 1 and 64),
  error_code text check (char_length(error_code) between 1 and 64),
  source text check (char_length(source) between 1 and 64),
  hit_count integer not null check (hit_count > 0),
  window_minutes integer not null check (window_minutes > 0),
  threshold integer not null check (threshold > 0),
  sample_request_id text,
  sample_story_id uuid references public.stories(id) on delete set null,
  details jsonb,
  created_at timestamptz not null default now()
);

create index app_alerts_created_idx on public.app_alerts(created_at desc);
create index app_alerts_type_idx on public.app_alerts(alert_type, created_at desc);

alter table public.app_alerts enable row level security;
revoke all on public.app_alerts from public, anon, authenticated;
grant select, insert on public.app_alerts to service_role;

-- Check error rates and return rows that exceed thresholds.
-- Called periodically by the memory worker.
create function public.check_error_rate_thresholds(
  p_window_minutes integer default 5,
  p_code_threshold integer default 10,
  p_total_threshold integer default 50,
  p_dedup_minutes integer default 15
)
returns table(
  alert_type text,
  error_code text,
  source text,
  hit_count bigint,
  sample_request_id text,
  sample_story_id uuid
)
language sql stable set search_path = '' as $$
  with window_errors as (
    select e.error_code, e.source, count(*) as cnt,
      (array_agg(e.request_id order by e.created_at desc))[1] as latest_request_id,
      (array_agg(e.story_id order by e.created_at desc))[1] as latest_story_id
    from public.app_error_logs e
    where e.level = 'error'
      and e.created_at > now() - make_interval(mins := p_window_minutes)
    group by e.error_code, e.source
  ),
  total_errors as (
    select count(*) as cnt,
      (array_agg(e.request_id order by e.created_at desc))[1] as latest_request_id,
      (array_agg(e.story_id order by e.created_at desc))[1] as latest_story_id
    from public.app_error_logs e
    where e.level = 'error'
      and e.created_at > now() - make_interval(mins := p_window_minutes)
  )
  -- Per-code alerts
  select
    'error_rate_spike'::text as alert_type,
    w.error_code,
    w.source,
    w.cnt as hit_count,
    w.latest_request_id as sample_request_id,
    w.latest_story_id as sample_story_id
  from window_errors w
  where w.cnt >= p_code_threshold
    and not exists (
      select 1 from public.app_alerts a
      where a.alert_type = 'error_rate_spike'
        and a.error_code = w.error_code
        and a.source = w.source
        and a.created_at > now() - make_interval(mins := p_dedup_minutes)
    )
  union all
  -- Total error volume alert
  select
    'error_volume_spike'::text,
    null,
    null,
    t.cnt,
    t.latest_request_id,
    t.latest_story_id
  from total_errors t
  where t.cnt >= p_total_threshold
    and not exists (
      select 1 from public.app_alerts a
      where a.alert_type = 'error_volume_spike'
        and a.created_at > now() - make_interval(mins := p_dedup_minutes)
    );
$$;

revoke all on function public.check_error_rate_thresholds(integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_error_rate_thresholds(integer, integer, integer, integer)
  to service_role;

-- Cleanup old alerts (keep 30 days like error logs)
create function public.cleanup_app_alerts()
returns void language sql set search_path = '' as $$
  delete from public.app_alerts where created_at < now() - interval '30 days';
$$;

revoke all on function public.cleanup_app_alerts() from public, anon, authenticated;
select cron.schedule('cleanup-app-alerts-daily', '50 3 * * *', 'select public.cleanup_app_alerts();');

notify pgrst, 'reload schema';
