-- Latency metrics table: stores per-request timing data for generate, evaluate, refine
-- Supports P50/P95/P99 queries via percentile_cont aggregation

create table if not exists public.latency_metrics (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  request_id  text not null,
  user_id     uuid not null,
  story_id    uuid,
  operation   text not null check (operation in ('generate','evaluate','refine')),
  -- Millisecond timings
  total_ms    integer not null,
  first_text_ms integer,  -- time to first prose/token (generate only)
  model_ms    integer,    -- time spent in model call
  context_ms  integer,    -- time spent loading context
  -- Outcome
  result_code text not null,
  http_status smallint not null
);

create index if not exists idx_latency_metrics_operation_created
  on public.latency_metrics (operation, created_at desc);

create index if not exists idx_latency_metrics_story
  on public.latency_metrics (story_id, created_at desc)
  where story_id is not null;

-- RLS: service_role only (internal writes), admin reads via service_role
alter table public.latency_metrics enable row level security;

-- RPC to insert a latency metric row (called from server with service_role)
create or replace function public.record_latency_metric(
  p_request_id  text,
  p_user_id     uuid,
  p_story_id    uuid,
  p_operation   text,
  p_total_ms    integer,
  p_first_text_ms integer default null,
  p_model_ms    integer default null,
  p_context_ms  integer default null,
  p_result_code text default 'OK',
  p_http_status smallint default 200
) returns void
language plpgsql security definer
as $$
begin
  insert into public.latency_metrics
    (request_id, user_id, story_id, operation, total_ms, first_text_ms, model_ms, context_ms, result_code, http_status)
  values
    (p_request_id, p_user_id, p_story_id, p_operation, p_total_ms, p_first_text_ms, p_model_ms, p_context_ms, p_result_code, p_http_status);
end;
$$;

-- RPC to query latency percentiles for a given operation and time window
create or replace function public.latency_percentiles(
  p_operation text,
  p_window_minutes integer default 60
) returns table (
  operation     text,
  sample_count  bigint,
  p50_total_ms  numeric,
  p95_total_ms  numeric,
  p99_total_ms  numeric,
  p50_first_text_ms numeric,
  p95_first_text_ms numeric,
  p50_model_ms  numeric,
  p95_model_ms  numeric
)
language sql stable security definer
as $$
  select
    m.operation,
    count(*)::bigint as sample_count,
    percentile_cont(0.50) within group (order by m.total_ms) as p50_total_ms,
    percentile_cont(0.95) within group (order by m.total_ms) as p95_total_ms,
    percentile_cont(0.99) within group (order by m.total_ms) as p99_total_ms,
    percentile_cont(0.50) within group (order by m.first_text_ms) as p50_first_text_ms,
    percentile_cont(0.95) within group (order by m.first_text_ms) as p95_first_text_ms,
    percentile_cont(0.50) within group (order by m.model_ms) as p50_model_ms,
    percentile_cont(0.95) within group (order by m.model_ms) as p95_model_ms
  from public.latency_metrics m
  where m.operation = p_operation
    and m.created_at >= now() - make_interval(mins => p_window_minutes)
  group by m.operation;
$$;

-- Cleanup: keep 7 days of latency metrics
select cron.schedule(
  'cleanup-latency-metrics',
  '55 3 * * *',
  $$delete from public.latency_metrics where created_at < now() - interval '7 days'$$
);
