-- Patch: align latency_metrics privileges with app_error_logs / app_alerts pattern
-- and add set search_path = '' to SECURITY DEFINER functions.

-- 1. Table privileges: revoke client access, grant service_role only
revoke all on public.latency_metrics from public, anon, authenticated;
grant select, insert on public.latency_metrics to service_role;

-- 2. Recreate record_latency_metric with search_path hardened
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
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.latency_metrics
    (request_id, user_id, story_id, operation, total_ms, first_text_ms, model_ms, context_ms, result_code, http_status)
  values
    (p_request_id, p_user_id, p_story_id, p_operation, p_total_ms, p_first_text_ms, p_model_ms, p_context_ms, p_result_code, p_http_status);
end;
$$;

revoke all on function public.record_latency_metric(text, uuid, uuid, text, integer, integer, integer, integer, text, smallint)
  from public, anon, authenticated;
grant execute on function public.record_latency_metric(text, uuid, uuid, text, integer, integer, integer, integer, text, smallint)
  to service_role;

-- 3. Recreate latency_percentiles with search_path hardened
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
language sql stable security definer set search_path = ''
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

revoke all on function public.latency_percentiles(text, integer)
  from public, anon, authenticated;
grant execute on function public.latency_percentiles(text, integer)
  to service_role;

-- 4. Add refine_requirements_extracted to the event CHECK constraint
alter table public.generation_diagnostics drop constraint generation_diagnostics_event_check;
alter table public.generation_diagnostics add constraint generation_diagnostics_event_check check (event in (
  'server_received', 'preflight_rejected', 'first_prose', 'model_end', 'settlement',
  'browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left',
  'cancel_received', 'cancel_observed',
  'eval_started', 'eval_context_loaded', 'eval_requirements_extracted',
  'eval_model_started', 'eval_model_completed', 'eval_validated', 'eval_completed',
  'refine_started', 'refine_context_loaded', 'refine_requirements_extracted',
  'refine_model_started', 'refine_model_completed', 'refine_validated', 'refine_completed'
));

notify pgrst, 'reload schema';
