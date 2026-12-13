create index trial_read_events_created_at on public.trial_read_events(created_at);
create index generation_batches_created_at on public.generation_batches(created_at);
create index generation_requests_batch_lookup on public.generation_requests(batch_id) where batch_id is not null;

-- One bounded result. No session IDs, user IDs, titles or prose leave the database.
create function public.admin_writing_metrics(p_days integer) returns jsonb
language sql stable security definer set search_path = '' as $$
with bounds as (
  select (today - p_days + case when p_days = 1 then 0 else 1 end)::timestamp at time zone 'UTC' as lo,
         case when p_days = 1 then today::timestamp at time zone 'UTC' else statement_timestamp() end as hi
  from (select (now() at time zone 'UTC')::date as today) d where p_days in (1,7,14)
), usage as (
  select story_id, model, prompt_tokens as input, completion_tokens as output, cached_tokens as cached,
         prompt_tokens::bigint + completion_tokens as total
  from public.generation_diagnostics, bounds
  where event='model_end' and recorded_at >= lo and recorded_at < hi
), summaries as (
  select story_id, model, grouping(story_id,model) as level,
         count(*) as requests, count(total) as measured, sum(total) as tokens,
         sum(input) filter(where total is not null) as input,
         sum(output) filter(where total is not null) as output,
         sum(cached) filter(where total is not null) as cached
  from usage group by grouping sets ((),(story_id),(model))
), sessions as (
  select story_id, session_id, bool_or(event_type='trial_open') as opened,
    bool_or(event_type='read_start') as started,
    min(created_at) filter(where event_type='first_segment_complete') as completed,
    max(created_at) filter(where event_type='continue_click') as clicked,
    bool_or(event_type='third_segment_reached') as reached, bool_or(event_type='write_click') as wrote
  from public.trial_read_events, bounds where created_at >= lo and created_at < hi
  group by story_id,session_id
), funnel as (
  select count(*) filter(where opened) as opens, count(*) filter(where started and opened) as opened_starts,
    count(completed) filter(where opened) as opened_completions, count(completed) as completions,
    count(*) filter(where clicked > completed) as continues, count(*) filter(where started) as starts,
    count(*) filter(where started and reached) as thirds, count(*) filter(where started and wrote) as writes
  from sessions
), rounds as (
  select b.id,b.on_demand,count(*) as attempts,
    case when count(*) = count(d.prompt_tokens::bigint + d.completion_tokens)
      then sum(d.prompt_tokens::bigint + d.completion_tokens) end as tokens
  from public.generation_batches b
  join public.generation_requests r on r.batch_id=b.id and r.started_at is not null
  left join public.generation_diagnostics d on d.request_id=r.id and d.event='model_end'
  cross join bounds where b.status='settled' and b.created_at >= lo and b.created_at < hi
  group by b.id,b.on_demand
), draws as (
  select on_demand, count(*) as rounds, sum(attempts) as attempts, count(tokens) as measured,
    round(avg(tokens)) as average_tokens, count(*) filter(where attempts=1) as one,
    count(*) filter(where attempts=2) as two, count(*) filter(where attempts=3) as three
  from rounds group by on_demand
)
select jsonb_build_object(
  'summary',(select to_jsonb(s) from summaries s where level=3),
  'stories',coalesce((select jsonb_agg(s order by tokens desc, story_id) from
    (select * from summaries where level=1 and measured>0 order by tokens desc, story_id limit 10) s),'[]'),
  'models',coalesce((select jsonb_agg(s order by tokens desc nulls last, model) from summaries s where level=2),'[]'),
  'funnel',(select to_jsonb(f) from funnel f),
  'draws',coalesce((select jsonb_agg(d order by on_demand desc) from draws d),'[]')
) from bounds;
$$;
revoke all on function public.admin_writing_metrics(integer) from public, anon, authenticated;
grant execute on function public.admin_writing_metrics(integer) to service_role;
notify pgrst, 'reload schema';
