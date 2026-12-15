-- Detailed multi-dimensional admin analytics RPC.
-- Strictly excludes private titles, premises, prose content, prompt snapshots, and session IDs.

create index if not exists idx_generation_requests_reserved_at
  on public.generation_requests (reserved_at desc);

create index if not exists idx_story_segments_created_at
  on public.story_segments (created_at desc);

create index if not exists idx_stories_created_at
  on public.stories (created_at desc);

create function public.admin_detailed_analytics(p_days integer default 7) returns jsonb
language sql stable security definer set search_path = '' as $$
with bounds as (
  select
    p_days as days,
    today,
    (today - p_days + case when p_days = 1 then 0 else 1 end)::timestamp at time zone 'UTC' as lo,
    case when p_days = 1 then today::timestamp at time zone 'UTC' else statement_timestamp() end as hi,
    (today - p_days + case when p_days = 1 then 0 else 1 end)::date as day_start,
    case when p_days = 1 then (today - 1)::date else today end as day_end
  from (select (now() at time zone 'UTC')::date as today) d
  where p_days in (1, 7, 14, 30)
),
period_days as (
  select generate_series(b.day_start, b.day_end, interval '1 day')::date as day
  from bounds b
),
trend_days_30 as (
  select (b.today - n)::date as day
  from bounds b, generate_series(0, 29) n
),
users_agg as (
  select
    count(*)::integer as total,
    count(*) filter (where u.created_at >= b.lo and u.created_at < b.hi)::integer as new_in_period,
    count(*) filter (where (u.last_sign_in_at at time zone 'UTC')::date = b.today)::integer as signed_in_today,
    count(*) filter (where (u.last_sign_in_at at time zone 'UTC')::date >= b.today - 6)::integer as signed_in_7d,
    count(*) filter (where (u.last_sign_in_at at time zone 'UTC')::date >= b.today - 29)::integer as signed_in_30d
  from auth.users u, bounds b
),
wallets_agg as (
  select
    count(*)::integer as wallet_count,
    coalesce(sum(credits), 0)::bigint as total_balance,
    count(*) filter (where credits = 0)::integer as zero_balance_users,
    count(*) filter (where credits > 0 and credits <= 3)::integer as low_balance_users
  from public.user_balances
),
forum_bound_agg as (
  select count(distinct user_id)::integer as forum_bound
  from public.external_identities
),
stories_lifecycle as (
  select
    count(*)::integer as total_stories,
    count(*) filter (where is_public)::integer as public_stories,
    count(*) filter (where created_at >= b.lo and created_at < b.hi)::integer as new_stories_in_period,
    count(distinct user_id)::integer as created_story_users,
    count(distinct user_id) filter (where is_public)::integer as published_story_users
  from public.stories, bounds b
),
gen_users_all as (
  select count(distinct user_id)::integer as started_generation_users
  from public.generation_requests
),
saved_chapter_users as (
  select count(distinct s.user_id)::integer as saved_chapter_users
  from public.story_segments seg
  join public.stories s on s.id = seg.story_id
  where seg.withdrawn_at is null
),
gen_period as (
  select r.*
  from public.generation_requests r, bounds b
  where r.reserved_at >= b.lo and r.reserved_at < b.hi
),
gen_summary as (
  select
    count(*)::integer as total,
    count(*) filter (where status = 'succeeded')::integer as succeeded,
    count(*) filter (where status = 'refunded')::integer as refunded,
    count(*) filter (where status = 'failed')::integer as failed,
    count(*) filter (where cancel_requested_at is not null or error_code = 'GENERATION_CANCELLED')::integer as cancelled,
    count(*) filter (where status in ('reserved', 'running', 'refund_pending'))::integer as in_progress,
    count(distinct user_id)::integer as active_writers
  from gen_period
),
gen_by_kind as (
  select
    kind,
    count(*)::integer as total,
    count(*) filter (where status = 'succeeded')::integer as succeeded,
    count(*) filter (where status = 'refunded')::integer as refunded,
    count(*) filter (where status = 'failed')::integer as failed,
    count(*) filter (where cancel_requested_at is not null or error_code = 'GENERATION_CANCELLED')::integer as cancelled,
    round(avg(extract(epoch from (settled_at - coalesce(started_at, reserved_at))) * 1000) filter (where settled_at is not null))::integer as avg_duration_ms
  from gen_period
  group by kind
),
gen_errors as (
  select
    error_code as code,
    count(*)::integer as gen_count,
    count(distinct user_id)::integer as gen_users,
    array_agg(distinct user_id) as user_ids,
    max(coalesce(settled_at, updated_at, reserved_at)) as last_seen
  from gen_period
  where error_code is not null
  group by error_code
),
app_errors as (
  select
    e.error_code as code,
    count(*)::integer as app_count,
    array_agg(distinct e.user_id) filter (where e.user_id is not null) as user_ids,
    max(e.created_at) as last_seen
  from public.app_error_logs e, bounds b
  where e.created_at >= b.lo and e.created_at < b.hi
  group by e.error_code
),
combined_errors as (
  select
    coalesce(g.code, a.code) as code,
    coalesce(g.gen_count, 0)::integer as generation_count,
    coalesce(a.app_count, 0)::integer as app_log_count,
    (
      select count(distinct uid)::integer
      from unnest(coalesce(g.user_ids, array[]::uuid[]) || coalesce(a.user_ids, array[]::uuid[])) as uid
      where uid is not null
    ) as affected_users,
    greatest(g.last_seen, a.last_seen) as last_seen
  from gen_errors g
  full outer join app_errors a on a.code = g.code
),
top_errors as (
  select code, generation_count as "generationCount", app_log_count as "appLogCount",
         affected_users as "affectedUsers", last_seen as "lastSeen"
  from combined_errors
  order by (generation_count + app_log_count) desc, code
  limit 10
),
credits_period as (
  select t.*
  from public.credit_transactions t, bounds b
  where t.created_at >= b.lo and t.created_at < b.hi
),
credits_summary as (
  select
    coalesce(sum(amount) filter (where source in ('invite', 'sso_grant', 'forum_grant', 'admin_grant')), 0)::bigint as period_granted,
    coalesce(-sum(amount) filter (where source = 'generation_reserve'), 0)::bigint as period_reserved,
    coalesce(sum(amount) filter (where source = 'generation_refund'), 0)::bigint as period_refunded,
    coalesce(-sum(amount) filter (where source in ('generation_reserve', 'generation_refund')), 0)::bigint as period_net_generation,
    coalesce(-sum(amount) filter (where source = 'admin_deduct'), 0)::bigint as period_admin_deducted
  from credits_period
),
credits_lifetime as (
  select coalesce(-sum(amount), 0)::bigint as lifetime_net_generation
  from public.credit_transactions
  where source in ('generation_reserve', 'generation_refund')
),
credits_by_source as (
  select
    source,
    count(*)::integer as count,
    count(distinct user_id)::integer as users,
    sum(amount)::bigint as amount
  from credits_period
  group by source
),
segments_agg as (
  select
    count(*) filter (where seg.withdrawn_at is null)::integer as total_retained_chapters,
    count(*) filter (where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null)::integer as saved_chapters_in_period,
    count(*) filter (where seg.withdrawn_at >= b.lo and seg.withdrawn_at < b.hi)::integer as withdrawn_chapters_in_period,
    coalesce(sum(char_length(seg.content)) filter (where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null), 0)::bigint as chars_saved_in_period,
    round(avg(char_length(seg.content)) filter (where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null))::integer as avg_chars_per_chapter,
    count(*) filter (where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null and seg.review_status = 'passed')::integer as review_passed,
    count(*) filter (where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null and seg.review_status = 'skipped')::integer as review_skipped,
    count(*) filter (where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null and seg.review_status = 'unverified')::integer as review_unverified
  from public.story_segments seg, bounds b
),
active_stories_agg as (
  select count(distinct story_id)::integer as active_stories_in_period
  from (
    select seg.story_id
    from public.story_segments seg, bounds b
    where seg.created_at >= b.lo and seg.created_at < b.hi
    union all
    select r.story_id
    from gen_period r
    where r.story_id is not null
  ) s
),
memory_jobs_agg as (
  select
    count(*) filter (where m.created_at >= b.lo and m.created_at < b.hi)::integer as period_total,
    count(*) filter (where m.created_at >= b.lo and m.created_at < b.hi and m.status = 'succeeded')::integer as period_succeeded,
    count(*) filter (where m.status in ('queued', 'running', 'retry'))::integer as current_pending,
    count(*) filter (where m.status = 'failed')::integer as current_failed,
    count(*) filter (where m.status = 'permanently_failed')::integer as current_dead_letter
  from public.memory_jobs m, bounds b
),
feedbacks_agg as (
  select
    count(*) filter (where f.feedback_type = 'thumbs_up')::integer as thumbs_up,
    count(*) filter (where f.feedback_type = 'thumbs_down')::integer as thumbs_down,
    count(*) filter (where f.feedback_type = 'text')::integer as text_count
  from public.user_feedbacks f, bounds b
  where f.created_at >= b.lo and f.created_at < b.hi
),
token_usage_rows as (
  select
    d.story_id,
    d.model,
    (d.recorded_at at time zone 'UTC')::date as day,
    d.prompt_tokens as input,
    d.completion_tokens as output,
    d.cached_tokens as cached,
    d.prompt_tokens::bigint + d.completion_tokens as total
  from public.generation_diagnostics d, bounds b
  where d.event = 'model_end' and d.recorded_at >= b.lo and d.recorded_at < b.hi
),
token_summary_raw as (
  select
    count(*)::integer as requests,
    count(total)::integer as measured,
    sum(total)::bigint as tokens,
    sum(input) filter (where total is not null)::bigint as input,
    sum(output) filter (where total is not null)::bigint as output,
    sum(cached) filter (where total is not null)::bigint as cached
  from token_usage_rows
),
token_by_model as (
  select
    model,
    count(*)::integer as requests,
    count(total)::integer as measured,
    sum(total)::bigint as tokens,
    sum(input) filter (where total is not null)::bigint as input,
    sum(output) filter (where total is not null)::bigint as output,
    sum(cached) filter (where total is not null)::bigint as cached
  from token_usage_rows
  group by model
),
token_by_story_base as (
  select
    story_id,
    count(*)::integer as requests,
    count(total)::integer as measured,
    sum(total)::bigint as tokens,
    sum(input) filter (where total is not null)::bigint as input,
    sum(output) filter (where total is not null)::bigint as output,
    sum(cached) filter (where total is not null)::bigint as cached
  from token_usage_rows
  group by story_id
  having count(total) > 0
  order by sum(total) desc, story_id
  limit 10
),
story_seg_stats as (
  select
    seg.story_id,
    count(*) filter (where seg.withdrawn_at is null)::integer as retained_chapters,
    coalesce(sum(char_length(seg.content)) filter (where seg.withdrawn_at is null), 0)::bigint as total_chars
  from public.story_segments seg
  where seg.story_id in (select story_id from token_by_story_base)
  group by seg.story_id
),
story_gen_stats as (
  select
    r.story_id,
    count(*)::integer as period_requests,
    count(*) filter (where r.status = 'succeeded')::integer as period_succeeded
  from gen_period r
  where r.story_id in (select story_id from token_by_story_base)
  group by r.story_id
),
token_by_story as (
  select
    t.story_id,
    coalesce(st.is_public, false) as is_public,
    coalesce(ss.retained_chapters, 0) as retained_chapters,
    coalesce(ss.total_chars, 0)::bigint as total_chars,
    coalesce(sg.period_requests, 0) as period_requests,
    coalesce(sg.period_succeeded, 0) as period_succeeded,
    t.requests,
    t.measured,
    t.tokens,
    t.input,
    t.output,
    t.cached
  from token_by_story_base t
  left join public.stories st on st.id = t.story_id
  left join story_seg_stats ss on ss.story_id = t.story_id
  left join story_gen_stats sg on sg.story_id = t.story_id
),
token_daily_raw as (
  select
    day,
    count(*)::integer as requests,
    count(total)::integer as measured,
    coalesce(sum(total), 0)::bigint as tokens,
    coalesce(sum(input) filter (where total is not null), 0)::bigint as input,
    coalesce(sum(output) filter (where total is not null), 0)::bigint as output,
    coalesce(sum(cached) filter (where total is not null), 0)::bigint as cached
  from token_usage_rows
  group by day
),
token_daily as (
  select
    d.day as date,
    coalesce(t.requests, 0)::integer as requests,
    coalesce(t.measured, 0)::integer as measured,
    coalesce(t.tokens, 0)::bigint as tokens,
    coalesce(t.input, 0)::bigint as input,
    coalesce(t.output, 0)::bigint as output,
    coalesce(t.cached, 0)::bigint as cached
  from period_days d
  left join token_daily_raw t on t.day = d.day
),
draw_rounds as (
  select
    bch.id,
    bch.on_demand,
    count(*)::integer as attempts,
    case when count(*) = count(d.prompt_tokens::bigint + d.completion_tokens)
      then sum(d.prompt_tokens::bigint + d.completion_tokens) end as tokens
  from public.generation_batches bch
  join public.generation_requests r on r.batch_id = bch.id and r.started_at is not null
  left join public.generation_diagnostics d on d.request_id = r.id and d.event = 'model_end'
  cross join bounds b
  where bch.status = 'settled' and bch.created_at >= b.lo and bch.created_at < b.hi
  group by bch.id, bch.on_demand
),
draws_agg as (
  select
    on_demand,
    count(*)::integer as rounds,
    sum(attempts)::integer as attempts,
    count(tokens)::integer as measured,
    round(avg(tokens))::bigint as average_tokens,
    count(*) filter (where attempts = 1)::integer as one,
    count(*) filter (where attempts = 2)::integer as two,
    count(*) filter (where attempts = 3)::integer as three
  from draw_rounds
  group by on_demand
),
trial_sessions as (
  select
    story_id,
    session_id,
    bool_or(event_type = 'trial_open') as opened,
    bool_or(event_type = 'age_confirmed') as age_confirmed,
    bool_or(event_type = 'read_start') as started,
    min(created_at) filter (where event_type = 'first_segment_complete') as completed,
    max(created_at) filter (where event_type = 'continue_click') as clicked,
    bool_or(event_type = 'third_segment_reached') as reached,
    bool_or(event_type = 'read_end') as read_end,
    bool_or(event_type = 'write_click') as wrote
  from public.trial_read_events, bounds b
  where created_at >= b.lo and created_at < b.hi
  group by story_id, session_id
),
trial_funnel as (
  select
    count(*) filter (where opened)::integer as opens,
    count(*) filter (where opened and age_confirmed)::integer as "ageConfirmed",
    count(*) filter (where started and opened)::integer as "openedStarts",
    count(completed) filter (where opened)::integer as "openedCompletions",
    count(completed)::integer as completions,
    count(*) filter (where clicked > completed)::integer as continues,
    count(*) filter (where started)::integer as starts,
    count(*) filter (where started and reached)::integer as thirds,
    count(*) filter (where started and read_end)::integer as "readEnds",
    count(*) filter (where started and wrote)::integer as writes
  from trial_sessions
),
trial_daily_sessions as (
  select
    (created_at at time zone 'UTC')::date as day,
    story_id,
    session_id,
    bool_or(event_type = 'trial_open') as opened,
    bool_or(event_type = 'read_start') as started,
    bool_or(event_type = 'first_segment_complete') as completed,
    bool_or(event_type = 'write_click') as wrote
  from public.trial_read_events, bounds b
  where created_at >= b.lo and created_at < b.hi
  group by 1, story_id, session_id
),
trial_daily_raw as (
  select
    day,
    count(*) filter (where opened)::integer as opens,
    count(*) filter (where started)::integer as starts,
    count(*) filter (where completed)::integer as completions,
    count(*) filter (where wrote)::integer as writes
  from trial_daily_sessions
  group by day
),
trial_daily as (
  select
    d.day as date,
    coalesce(t.opens, 0)::integer as opens,
    coalesce(t.starts, 0)::integer as starts,
    coalesce(t.completions, 0)::integer as completions,
    coalesce(t.writes, 0)::integer as writes
  from period_days d
  left join trial_daily_raw t on t.day = d.day
),
trial_stories as (
  select
    ts.story_id,
    coalesce(st.is_public, false) as is_public,
    count(*) filter (where ts.opened)::integer as opens,
    count(*) filter (where ts.started)::integer as starts,
    count(ts.completed)::integer as completions,
    count(*) filter (where ts.started and ts.reached)::integer as thirds,
    count(*) filter (where ts.started and ts.read_end)::integer as read_ends,
    count(*) filter (where ts.started and ts.wrote)::integer as writes
  from trial_sessions ts
  left join public.stories st on st.id = ts.story_id
  group by ts.story_id, st.is_public
  order by opens desc, starts desc, ts.story_id
  limit 10
),
latency_classified as (
  select
    m.*,
    case
      when m.http_status >= 400 then 'failed'
      when m.operation = 'evaluate' and m.result_code in ('NEEDS_REVISION', 'REQUIREMENTS_CONFLICT', 'DETERMINISTIC_BLOCKED') then 'issues'
      when (m.operation = 'generate' and m.result_code = 'finish:stop')
        or (m.operation = 'evaluate' and m.result_code in ('COMPLETE', 'PARAGRAPH_COMPLETE'))
        or (m.operation = 'refine' and m.result_code = 'REFINE_OK') then 'ok'
      else 'failed'
    end as category
  from public.latency_metrics m, bounds b
  where m.created_at >= b.lo and m.created_at < b.hi
),
latency_agg as (
  select
    operation,
    count(*)::integer as samples,
    count(*) filter (where category = 'ok')::integer as ok,
    count(*) filter (where category = 'issues')::integer as issues,
    count(*) filter (where category = 'failed')::integer as failed,
    count(retried)::integer as "retrySamples",
    count(*) filter (where retried)::integer as retries,
    count(*) filter (where reused)::integer as reuses,
    round(percentile_cont(0.5) within group (order by total_ms))::integer as "p50Ms",
    round(percentile_cont(0.95) within group (order by total_ms))::integer as "p95Ms",
    round(percentile_cont(0.5) within group (order by first_text_ms))::integer as "p50FirstTextMs",
    round(percentile_cont(0.5) within group (order by model_ms))::integer as "p50ModelMs",
    round(percentile_cont(0.5) within group (order by context_ms))::integer as "p50ContextMs",
    round(percentile_cont(0.5) within group (order by total_ms * 1000.0 / nullif(characters, 0))
      filter (where operation = 'generate' and category = 'ok'))::integer as "p50PerKMs"
  from latency_classified
  group by operation
),
reg_30d as (
  select (u.created_at at time zone 'UTC')::date as day, count(*)::integer as registrations
  from auth.users u, bounds b
  where u.created_at >= ((b.today - 29)::timestamp at time zone 'UTC')
  group by 1
),
gen_30d as (
  select
    (r.reserved_at at time zone 'UTC')::date as day,
    count(distinct r.user_id)::integer as active_writers,
    count(*) filter (where r.status = 'succeeded')::integer as gen_succeeded,
    count(*) filter (where r.status = 'refunded')::integer as gen_refunded,
    count(*) filter (where r.status = 'failed')::integer as gen_failed
  from public.generation_requests r, bounds b
  where r.reserved_at >= ((b.today - 29)::timestamp at time zone 'UTC')
  group by 1
),
seg_30d as (
  select
    (seg.created_at at time zone 'UTC')::date as day,
    count(*)::integer as chapters_saved
  from public.story_segments seg, bounds b
  where seg.created_at >= ((b.today - 29)::timestamp at time zone 'UTC')
    and seg.withdrawn_at is null
  group by 1
),
cred_30d as (
  select
    (t.created_at at time zone 'UTC')::date as day,
    coalesce(-sum(t.amount) filter (where t.source in ('generation_reserve', 'generation_refund')), 0)::bigint as net_credits,
    coalesce(-sum(t.amount) filter (where t.source = 'generation_reserve'), 0)::bigint as gross_reserved,
    coalesce(sum(t.amount) filter (where t.source = 'generation_refund'), 0)::bigint as refunded_credits
  from public.credit_transactions t, bounds b
  where t.created_at >= ((b.today - 29)::timestamp at time zone 'UTC')
  group by 1
),
daily_trends_30d as (
  select
    d.day as date,
    coalesce(r.registrations, 0)::integer as registrations,
    coalesce(g.active_writers, 0)::integer as "activeWriters",
    coalesce(s.chapters_saved, 0)::integer as "chaptersSaved",
    coalesce(c.net_credits, 0)::bigint as "netCredits",
    coalesce(c.gross_reserved, 0)::bigint as "grossReserved",
    coalesce(c.refunded_credits, 0)::bigint as "refundedCredits",
    coalesce(g.gen_succeeded, 0)::integer as "genSucceeded",
    coalesce(g.gen_refunded, 0)::integer as "genRefunded",
    coalesce(g.gen_failed, 0)::integer as "genFailed"
  from trend_days_30 d
  left join reg_30d r on r.day = d.day
  left join gen_30d g on g.day = d.day
  left join seg_30d s on s.day = d.day
  left join cred_30d c on c.day = d.day
),
gen_period_daily as (
  select
    (reserved_at at time zone 'UTC')::date as day,
    count(*) filter (where status = 'succeeded')::integer as succeeded,
    count(*) filter (where status = 'refunded')::integer as refunded,
    count(*) filter (where status = 'failed')::integer as failed,
    count(*) filter (where cancel_requested_at is not null or error_code = 'GENERATION_CANCELLED')::integer as cancelled,
    count(distinct user_id)::integer as active_writers
  from gen_period
  group by 1
),
seg_period_daily as (
  select
    (seg.created_at at time zone 'UTC')::date as day,
    count(*)::integer as chapters_saved
  from public.story_segments seg, bounds b
  where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null
  group by 1
),
cred_period_daily as (
  select
    (created_at at time zone 'UTC')::date as day,
    coalesce(-sum(amount) filter (where source in ('generation_reserve', 'generation_refund')), 0)::bigint as net_credits
  from credits_period
  group by 1
),
daily_generation_period as (
  select
    d.day as date,
    coalesce(g.succeeded, 0)::integer as succeeded,
    coalesce(g.refunded, 0)::integer as refunded,
    coalesce(g.failed, 0)::integer as failed,
    coalesce(g.cancelled, 0)::integer as cancelled,
    coalesce(c.net_credits, 0)::bigint as "netCredits",
    coalesce(g.active_writers, 0)::integer as "activeWriters",
    coalesce(s.chapters_saved, 0)::integer as "chaptersSaved"
  from period_days d
  left join gen_period_daily g on g.day = d.day
  left join seg_period_daily s on s.day = d.day
  left join cred_period_daily c on c.day = d.day
),
top_users_gen as (
  select
    user_id,
    count(*)::integer as requests,
    count(*) filter (where status = 'succeeded')::integer as succeeded,
    count(*) filter (where status = 'refunded')::integer as refunded,
    count(*) filter (where cancel_requested_at is not null or error_code = 'GENERATION_CANCELLED')::integer as cancelled
  from gen_period
  group by user_id
),
top_users_seg as (
  select
    st.user_id,
    count(*)::integer as chapters_saved,
    coalesce(sum(char_length(seg.content)), 0)::bigint as chars_saved
  from public.story_segments seg
  join public.stories st on st.id = seg.story_id
  cross join bounds b
  where seg.created_at >= b.lo and seg.created_at < b.hi and seg.withdrawn_at is null
  group by st.user_id
),
top_users_cred as (
  select
    user_id,
    coalesce(-sum(amount) filter (where source in ('generation_reserve', 'generation_refund')), 0)::bigint as net_credits,
    coalesce(sum(amount) filter (where source = 'generation_refund'), 0)::bigint as refunded_credits
  from credits_period
  group by user_id
),
top_users_tokens as (
  select
    d.user_id,
    sum(d.prompt_tokens::bigint + d.completion_tokens)::bigint as tokens
  from public.generation_diagnostics d, bounds b
  where d.event = 'model_end'
    and d.recorded_at >= b.lo and d.recorded_at < b.hi
    and d.prompt_tokens is not null and d.completion_tokens is not null
  group by d.user_id
),
active_user_ids as (
  select user_id from top_users_gen
  union
  select user_id from top_users_seg
),
top_users as (
  select
    a.user_id,
    exists(select 1 from public.external_identities ei where ei.user_id = a.user_id) as forum_bound,
    coalesce(g.requests, 0)::integer as requests,
    coalesce(g.succeeded, 0)::integer as succeeded,
    coalesce(g.refunded, 0)::integer as refunded,
    coalesce(g.cancelled, 0)::integer as cancelled,
    coalesce(c.net_credits, 0)::bigint as net_credits,
    coalesce(c.refunded_credits, 0)::bigint as refunded_credits,
    coalesce(wb.credits, 0)::integer as balance,
    coalesce(s.chapters_saved, 0)::integer as chapters_saved,
    coalesce(s.chars_saved, 0)::bigint as chars_saved,
    coalesce(tk.tokens, 0)::bigint as tokens
  from active_user_ids a
  left join top_users_gen g on g.user_id = a.user_id
  left join top_users_seg s on s.user_id = a.user_id
  left join top_users_cred c on c.user_id = a.user_id
  left join public.user_balances wb on wb.user_id = a.user_id
  left join top_users_tokens tk on tk.user_id = a.user_id
  order by net_credits desc, requests desc, a.user_id
  limit 15
),
forum_agg as (
  select count(distinct f.user_id)::integer as unique_users
  from public.forum_point_conversions f, bounds b
  where f.status = 'completed' and f.created_at >= b.lo and f.created_at < b.hi
)
select jsonb_build_object(
  'period', jsonb_build_object('days', b.days, 'lo', b.lo, 'hi', b.hi),
  'users', jsonb_build_object(
    'total', (select total from users_agg),
    'newInPeriod', (select new_in_period from users_agg),
    'activated', (select wallet_count from wallets_agg),
    'forumBound', (select forum_bound from forum_bound_agg),
    'signedInToday', (select signed_in_today from users_agg),
    'signedIn7d', (select signed_in_7d from users_agg),
    'signedIn30d', (select signed_in_30d from users_agg),
    'activeWritersInPeriod', (select active_writers from gen_summary)
  ),
  'lifecycleFunnel', jsonb_build_object(
    'registered', (select total from users_agg),
    'forumBound', (select forum_bound from forum_bound_agg),
    'activated', (select wallet_count from wallets_agg),
    'createdStory', (select created_story_users from stories_lifecycle),
    'startedGeneration', (select started_generation_users from gen_users_all),
    'savedChapter', (select saved_chapter_users from saved_chapter_users),
    'publishedStory', (select published_story_users from stories_lifecycle)
  ),
  'credits', jsonb_build_object(
    'walletCount', (select wallet_count from wallets_agg),
    'totalBalance', (select total_balance from wallets_agg),
    'zeroBalanceUsers', (select zero_balance_users from wallets_agg),
    'lowBalanceUsers', (select low_balance_users from wallets_agg),
    'periodGranted', (select period_granted from credits_summary),
    'periodReserved', (select period_reserved from credits_summary),
    'periodRefunded', (select period_refunded from credits_summary),
    'periodNetGeneration', (select period_net_generation from credits_summary),
    'periodAdminDeducted', (select period_admin_deducted from credits_summary),
    'lifetimeNetGeneration', (select lifetime_net_generation from credits_lifetime),
    'bySource', coalesce((select jsonb_agg(to_jsonb(cs) order by abs(cs.amount) desc, cs.source) from credits_by_source cs), '[]'::jsonb)
  ),
  'generation', jsonb_build_object(
    'total', (select total from gen_summary),
    'succeeded', (select succeeded from gen_summary),
    'refunded', (select refunded from gen_summary),
    'failed', (select failed from gen_summary),
    'cancelled', (select cancelled from gen_summary),
    'inProgress', (select in_progress from gen_summary),
    'byKind', coalesce((select jsonb_agg(jsonb_build_object(
      'kind', k.kind,
      'total', k.total,
      'succeeded', k.succeeded,
      'refunded', k.refunded,
      'failed', k.failed,
      'cancelled', k.cancelled,
      'avgDurationMs', k.avg_duration_ms
    ) order by k.total desc, k.kind) from gen_by_kind k), '[]'::jsonb),
    'topErrors', coalesce((select jsonb_agg(to_jsonb(te)) from top_errors te), '[]'::jsonb)
  ),
  'content', jsonb_build_object(
    'totalStories', (select total_stories from stories_lifecycle),
    'publicStories', (select public_stories from stories_lifecycle),
    'newStoriesInPeriod', (select new_stories_in_period from stories_lifecycle),
    'activeStoriesInPeriod', (select active_stories_in_period from active_stories_agg),
    'totalRetainedChapters', (select total_retained_chapters from segments_agg),
    'savedChaptersInPeriod', (select saved_chapters_in_period from segments_agg),
    'withdrawnChaptersInPeriod', (select withdrawn_chapters_in_period from segments_agg),
    'charsSavedInPeriod', (select chars_saved_in_period from segments_agg),
    'avgCharsPerChapter', (select avg_chars_per_chapter from segments_agg),
    'reviewStatus', jsonb_build_object(
      'passed', (select review_passed from segments_agg),
      'skipped', (select review_skipped from segments_agg),
      'unverified', (select review_unverified from segments_agg)
    ),
    'memoryJobs', jsonb_build_object(
      'periodTotal', (select period_total from memory_jobs_agg),
      'periodSucceeded', (select period_succeeded from memory_jobs_agg),
      'currentPending', (select current_pending from memory_jobs_agg),
      'currentFailed', (select current_failed from memory_jobs_agg),
      'currentDeadLetter', (select current_dead_letter from memory_jobs_agg)
    ),
    'feedbacks', jsonb_build_object(
      'thumbsUp', (select thumbs_up from feedbacks_agg),
      'thumbsDown', (select thumbs_down from feedbacks_agg),
      'text', (select text_count from feedbacks_agg)
    )
  ),
  'tokens', jsonb_build_object(
    'summary', (select jsonb_build_object(
      'requests', requests,
      'measured', measured,
      'tokens', tokens,
      'input', input,
      'output', output,
      'cached', cached
    ) from token_summary_raw),
    'models', coalesce((select jsonb_agg(to_jsonb(m) order by m.tokens desc nulls last, m.model) from token_by_model m), '[]'::jsonb),
    'stories', coalesce((select jsonb_agg(to_jsonb(s) order by s.tokens desc, s.story_id) from token_by_story s), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(to_jsonb(td) order by td.date) from token_daily td), '[]'::jsonb)
  ),
  'draws', coalesce((select jsonb_agg(to_jsonb(dr) order by dr.on_demand desc) from draws_agg dr), '[]'::jsonb),
  'trial', jsonb_build_object(
    'funnel', (select to_jsonb(tf) from trial_funnel tf),
    'daily', coalesce((select jsonb_agg(to_jsonb(trd) order by trd.date) from trial_daily trd), '[]'::jsonb),
    'stories', coalesce((select jsonb_agg(to_jsonb(ts)) from trial_stories ts), '[]'::jsonb)
  ),
  'latency', coalesce((select jsonb_agg(to_jsonb(l) order by case l.operation when 'generate' then 1 when 'evaluate' then 2 else 3 end) from latency_agg l), '[]'::jsonb),
  'dailyTrends30d', coalesce((select jsonb_agg(to_jsonb(dt) order by dt.date) from daily_trends_30d dt), '[]'::jsonb),
  'dailyGenerationPeriod', coalesce((select jsonb_agg(to_jsonb(dgp) order by dgp.date) from daily_generation_period dgp), '[]'::jsonb),
  'topUsers', coalesce((select jsonb_agg(to_jsonb(tu)) from top_users tu), '[]'::jsonb),
  'forum', jsonb_build_object('uniqueUsers', (select unique_users from forum_agg))
)
from bounds b;
$$;

revoke all on function public.admin_detailed_analytics(integer) from public, anon, authenticated;
grant execute on function public.admin_detailed_analytics(integer) to service_role;

notify pgrst, 'reload schema';
