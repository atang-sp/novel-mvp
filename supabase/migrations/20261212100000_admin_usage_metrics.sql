-- Net generation credits are counted on the UTC date of each reservation or refund.
create function public.admin_usage_metrics() returns jsonb
language sql stable security definer set search_path = '' as $$
  with days as (
    select (now() at time zone 'UTC')::date - n as day from generate_series(0, 29) n
  ), users_summary as (
    select count(*) as total,
      count(*) filter (where (last_sign_in_at at time zone 'UTC')::date = (select max(day) from days)) as today,
      count(*) filter (where (last_sign_in_at at time zone 'UTC')::date >= (select min(day) from days)) as month
    from auth.users
  ), registrations as (
    select (created_at at time zone 'UTC')::date as day, count(*) as count
    from auth.users where created_at >= ((select min(day) from days)::timestamp at time zone 'UTC')
    group by 1
  ), credits as (
    select (created_at at time zone 'UTC')::date as day, -sum(amount) as net
    from public.credit_transactions
    where source in ('generation_reserve', 'generation_refund')
    group by 1
  )
  select jsonb_build_object(
    'totalUsers', (select total from users_summary),
    'signedInToday', (select today from users_summary),
    'signedIn30d', (select month from users_summary),
    'lifetimeNetCredits', (select coalesce(sum(net), 0) from credits),
    'netCredits30d', coalesce(sum(c.net), 0),
    'registrationTrend', jsonb_agg(jsonb_build_object('date', d.day, 'count', coalesce(r.count, 0)) order by d.day),
    'consumptionTrend', jsonb_agg(jsonb_build_object('date', d.day, 'count', coalesce(c.net, 0)) order by d.day)
  ) from days d left join registrations r using (day) left join credits c using (day);
$$;

revoke all on function public.admin_usage_metrics() from public, anon, authenticated;
grant execute on function public.admin_usage_metrics() to service_role;
