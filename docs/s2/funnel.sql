-- Each session contributes once per story. Only a click following completion qualifies.
with sessions as (
  select story_id, session_id,
    bool_or(event_type = 'trial_open') as opened,
    bool_or(event_type = 'read_start') as started,
    min(created_at) filter (where event_type = 'first_segment_complete') as completed,
    max(created_at) filter (where event_type = 'continue_click') as clicked,
    bool_or(event_type = 'third_segment_reached') as reached,
    bool_or(event_type = 'write_click') as wrote
  from public.trial_read_events
  group by story_id, session_id
), totals as (
  select story_id,
    count(*) filter (where opened) as opens,
    count(*) filter (where opened and started) as open_starts,
    count(*) filter (where opened and completed is not null) as open_completions,
    count(completed) as completions,
    count(*) filter (where clicked > completed) as continues,
    count(*) filter (where started) as starts,
    count(*) filter (where started and reached) as thirds,
    count(*) filter (where started and wrote) as writes
  from sessions group by story_id
)
select story_id, metric, numerator, denominator,
  round(100.0 * numerator / nullif(denominator, 0), 2) as percent
from totals cross join lateral (values
  ('阅读启动率', open_starts, opens),
  ('首段读完率', open_completions, opens),
  ('继续阅读率', continues, completions),
  ('三段到达率', thirds, starts),
  ('创作点击率', writes, starts)
) as metrics(metric, numerator, denominator);
