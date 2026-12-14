-- Keep the ten-argument writer for older deployments. NULL means unobserved.
alter table public.latency_metrics
  add column characters integer check (characters >= 0),
  add column retried boolean,
  add column reused boolean;

create function public.record_latency_metric(
  p_request_id text, p_user_id uuid, p_story_id uuid, p_operation text,
  p_total_ms integer, p_first_text_ms integer, p_model_ms integer, p_context_ms integer,
  p_result_code text, p_http_status smallint, p_characters integer, p_retried boolean, p_reused boolean
) returns void language sql security definer set search_path = '' as $$
  insert into public.latency_metrics
    (request_id,user_id,story_id,operation,total_ms,first_text_ms,model_ms,context_ms,
     result_code,http_status,characters,retried,reused)
  values (p_request_id,p_user_id,p_story_id,p_operation,p_total_ms,p_first_text_ms,p_model_ms,
          p_context_ms,p_result_code,p_http_status,p_characters,p_retried,p_reused);
$$;

revoke all on function public.record_latency_metric(text,uuid,uuid,text,integer,integer,integer,integer,text,smallint,integer,boolean,boolean)
  from public, anon, authenticated;
grant execute on function public.record_latency_metric(text,uuid,uuid,text,integer,integer,integer,integer,text,smallint,integer,boolean,boolean)
  to service_role;

create function public.writing_latency_summary()
returns table (
  minutes integer, operation text, outcome text, samples bigint, retry_samples bigint,
  retries bigint, reuses bigint, p50_ms float8, p95_ms float8, p99_ms float8,
  fresh_saves bigint, fresh_ms float8, reused_ms float8,
  first_ms float8, model_ms float8, context_ms float8, per_k_ms float8
) language sql stable security definer set search_path = '' as $$
  with classified as (
    select m.*, case
      when m.http_status >= 400 then 'failed'
      when m.operation = 'evaluate' and m.result_code in ('NEEDS_REVISION','REQUIREMENTS_CONFLICT','DETERMINISTIC_BLOCKED') then 'issues'
      when (m.operation = 'generate' and m.result_code = 'finish:stop')
        or (m.operation = 'evaluate' and m.result_code in ('COMPLETE','PARAGRAPH_COMPLETE'))
        or (m.operation = 'refine' and m.result_code = 'REFINE_OK') then 'ok'
      else 'failed' end as category
    from public.latency_metrics m where m.created_at >= now() - interval '24 hours'
  )
  select w.mins, c.operation, c.category, count(*), count(c.retried),
    count(*) filter (where c.retried), count(*) filter (where c.reused),
    percentile_cont(0.5) within group (order by c.total_ms),
    percentile_cont(0.95) within group (order by c.total_ms),
    percentile_cont(0.99) within group (order by c.total_ms),
    -- Only core save reviews set reused. Other review purposes leave it null.
    count(*) filter (where c.reused is false),
    percentile_cont(0.5) within group (order by c.total_ms) filter (where c.reused is false),
    percentile_cont(0.5) within group (order by c.total_ms) filter (where c.reused),
    percentile_cont(0.5) within group (order by c.first_text_ms),
    percentile_cont(0.5) within group (order by c.model_ms),
    percentile_cont(0.5) within group (order by c.context_ms),
    percentile_cont(0.5) within group (order by c.total_ms * 1000.0 / nullif(c.characters,0))
      filter (where c.operation = 'generate' and c.category = 'ok')
  from classified c cross join (values (60),(1440)) w(mins)
  where c.created_at >= now() - make_interval(mins => w.mins)
  group by w.mins,c.operation,c.category;
$$;
revoke all on function public.writing_latency_summary() from public, anon, authenticated;
grant execute on function public.writing_latency_summary() to service_role;
notify pgrst, 'reload schema';
