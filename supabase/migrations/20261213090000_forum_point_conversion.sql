-- Forum (Discourse Gamification) points convert into novel credits. The app
-- deducts a negative score event through the Discourse admin API, records the
-- conversion, and grants credits only after the forum call succeeds.
alter table public.credit_transactions drop constraint credit_transactions_source_check;
alter table public.credit_transactions add constraint credit_transactions_source_check
  check (source in ('invite', 'generation_reserve', 'generation_refund', 'admin_grant', 'sso_grant', 'admin_deduct', 'forum_grant'));

create table public.forum_point_conversions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  external_id text not null,
  points integer not null check (points > 0),
  credits integer not null check (credits > 0),
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed')),
  discourse_event_id bigint,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index forum_point_conversions_user_time on public.forum_point_conversions(user_id, created_at desc);
alter table public.forum_point_conversions enable row level security;
revoke all on public.forum_point_conversions from public, anon, authenticated;
grant select on public.forum_point_conversions to service_role;

create function public.begin_forum_conversion(
  p_user_id uuid, p_external_id text, p_points integer, p_credits integer, p_cooldown_seconds integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare conversion_id uuid; last_conversion timestamptz;
begin
  if p_user_id is null or p_external_id is null or p_points <= 0 or p_credits <= 0 then
    raise exception 'invalid forum conversion' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  if exists (select 1 from public.forum_point_conversions c where c.user_id = p_user_id and c.status = 'pending') then
    raise exception 'forum conversion already pending' using errcode = 'P0001';
  end if;
  select max(c.created_at) into last_conversion from public.forum_point_conversions c
    where c.user_id = p_user_id and c.status = 'completed';
  if last_conversion is not null and last_conversion > now() - make_interval(secs => greatest(0, p_cooldown_seconds)) then
    raise exception 'forum conversion cooldown' using errcode = 'P0001';
  end if;
  insert into public.forum_point_conversions(user_id, external_id, points, credits)
    values (p_user_id, p_external_id, p_points, p_credits)
    returning id into conversion_id;
  return conversion_id;
end $$;
revoke all on function public.begin_forum_conversion(uuid, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.begin_forum_conversion(uuid, text, integer, integer, integer) to service_role;

create function public.complete_forum_conversion(p_id uuid, p_discourse_event_id bigint)
returns integer language plpgsql security definer set search_path = '' as $$
declare conversion public.forum_point_conversions%rowtype; granted integer;
begin
  select * into conversion from public.forum_point_conversions where id = p_id for update;
  if not found then raise exception 'forum conversion not found' using errcode = 'P0002'; end if;
  if conversion.status = 'completed' then return conversion.credits; end if;
  if conversion.status <> 'pending' then raise exception 'forum conversion is not pending' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.user_balances b where b.user_id = conversion.user_id) then
    raise exception 'account wallet is not initialized' using errcode = 'P0002';
  end if;
  insert into public.credit_transactions(user_id, amount, source, reference_key)
    values (conversion.user_id, conversion.credits, 'forum_grant', 'forum:' || conversion.id::text)
    on conflict (user_id, source, reference_key) do nothing;
  if found then
    update public.user_balances set credits = credits + conversion.credits, updated_at = now()
      where user_id = conversion.user_id;
  end if;
  update public.forum_point_conversions
    set status = 'completed', discourse_event_id = p_discourse_event_id, error = null, updated_at = now()
    where id = p_id;
  granted := conversion.credits;
  return granted;
end $$;
revoke all on function public.complete_forum_conversion(uuid, bigint) from public, anon, authenticated;
grant execute on function public.complete_forum_conversion(uuid, bigint) to service_role;

create function public.fail_forum_conversion(p_id uuid, p_error text)
returns void language sql security definer set search_path = '' as $$
  update public.forum_point_conversions
    set status = 'failed', error = left(coalesce(p_error, 'forum conversion failed'), 500), updated_at = now()
    where id = p_id and status = 'pending';
$$;
revoke all on function public.fail_forum_conversion(uuid, text) from public, anon, authenticated;
grant execute on function public.fail_forum_conversion(uuid, text) to service_role;

notify pgrst, 'reload schema';
