create function public.admin_forum_credit_metrics(p_days integer default 7)
returns jsonb language sql stable security definer set search_path = '' as $$
  with scoped as (
    select * from public.forum_point_conversions
    where created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)))
  ), daily as (
    select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as date,
      count(*) filter (where status = 'completed')::integer as conversions,
      coalesce(sum(points) filter (where status = 'completed'), 0)::bigint as points,
      coalesce(sum(credits) filter (where status = 'completed'), 0)::bigint as credits
    from scoped group by 1
  )
  select jsonb_build_object(
    'completed', (select count(*) from scoped where status = 'completed'),
    'points', (select coalesce(sum(points), 0) from scoped where status = 'completed'),
    'credits', (select coalesce(sum(credits), 0) from scoped where status = 'completed'),
    'failed', (select count(*) from scoped where status = 'failed'),
    'pending', (select count(*) from scoped where status = 'pending'),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object(
      'date', date, 'conversions', conversions, 'points', points, 'credits', credits
    ) order by date), '[]'::jsonb) from daily),
    'recent', (select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb) from (
      select id, user_id, points, credits, status, discourse_event_id, error, created_at
      from scoped order by created_at desc limit 20
    ) r)
  );
$$;
revoke all on function public.admin_forum_credit_metrics(integer) from public, anon, authenticated;
grant execute on function public.admin_forum_credit_metrics(integer) to service_role;

notify pgrst, 'reload schema';
