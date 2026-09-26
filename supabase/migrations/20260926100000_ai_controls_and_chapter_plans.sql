create table public.ai_request_leases (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null check (endpoint in ('evaluate', 'refine')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index ai_request_leases_user_expiry_idx on public.ai_request_leases(user_id, expires_at);
alter table public.ai_request_leases enable row level security;
revoke all on public.ai_request_leases from public, anon, authenticated;
grant select, insert, update, delete on public.ai_request_leases to service_role;

create or replace function public.reap_ai_request_leases()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_deleted integer;
begin
  delete from public.ai_request_leases where expires_at <= now();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;

create or replace function public.acquire_ai_request_lease(
  p_lease_id uuid,
  p_user_id uuid,
  p_endpoint text,
  p_ttl_seconds integer default 180
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_active integer;
begin
  if p_endpoint not in ('evaluate', 'refine') or p_ttl_seconds not between 30 and 300 then
    raise exception 'invalid AI request lease' using errcode = '22023';
  end if;

  -- Serialize acquisitions by user so separate application instances cannot exceed the cap.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  perform public.reap_ai_request_leases();
  select count(*) into v_active
    from public.ai_request_leases
   where user_id = p_user_id and expires_at > now();
  if v_active >= 2 then return false; end if;

  insert into public.ai_request_leases(id, user_id, endpoint, expires_at)
  values (p_lease_id, p_user_id, p_endpoint, now() + make_interval(secs => p_ttl_seconds));
  return true;
end $$;

create or replace function public.release_ai_request_lease(p_lease_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.ai_request_leases where id = p_lease_id;
  return found;
end $$;

create or replace function public.persist_story_chapter_plan(
  p_story_id uuid,
  p_user_id uuid,
  p_chapter integer,
  p_expected_state jsonb,
  p_plan jsonb
)
returns table(status text, serial_state jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_state jsonb;
  v_plans jsonb;
  v_next jsonb;
begin
  if p_chapter < 1 or p_expected_state is null or p_plan is null then
    raise exception 'invalid chapter plan request' using errcode = '22023';
  end if;
  if p_plan->>'chapter' is distinct from p_chapter::text
     or jsonb_typeof(p_plan->'objective') is distinct from 'string'
     or char_length(trim(p_plan->>'objective')) not between 5 and 300 then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if jsonb_typeof(p_plan->'beats') is distinct from 'array'
     or jsonb_typeof(p_plan->'requiredPayoffs') is distinct from 'array' then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if jsonb_array_length(p_plan->'beats') not between 2 and 5
     or jsonb_array_length(p_plan->'requiredPayoffs') > 6 then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_plan->'beats') beat
     where jsonb_typeof(beat) <> 'string' or char_length(trim(beat #>> '{}')) not between 3 and 200
  ) or exists (
    select 1 from jsonb_array_elements(p_plan->'requiredPayoffs') payoff
     where jsonb_typeof(payoff) <> 'string' or char_length(trim(payoff #>> '{}')) not between 2 and 200
  ) then
    raise exception 'invalid chapter plan entries' using errcode = '22023';
  end if;

  select * into v_story from public.stories where id = p_story_id and user_id = p_user_id for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  v_state := v_story.settings->'serialState';
  if v_state is null or jsonb_typeof(v_state) <> 'object' then
    return query select 'missing_state'::text, null::jsonb;
    return;
  end if;
  v_plans := v_state->'chapterPlans';
  if jsonb_typeof(v_plans) <> 'array' then
    return query select 'missing_state'::text, v_state;
    return;
  end if;
  if exists (select 1 from jsonb_array_elements(v_plans) plan where plan->>'chapter' = p_chapter::text) then
    return query select 'exists'::text, v_state;
    return;
  end if;
  if v_state <> p_expected_state then
    return query select 'stale'::text, v_state;
    return;
  end if;
  if v_story.last_memory_sequence <> p_chapter - 1 then
    return query select 'memory_pending'::text, v_state;
    return;
  end if;

  v_next := v_state || jsonb_build_object('chapterPlans', v_plans || jsonb_build_array(jsonb_build_object(
    'chapter', p_chapter,
    'objective', trim(p_plan->>'objective'),
    'beats', p_plan->'beats',
    'requiredPayoffs', p_plan->'requiredPayoffs'
  )));
  update public.stories
     set settings = jsonb_set(v_story.settings, '{serialState}', v_next, true), updated_at = now()
   where id = p_story_id;
  return query select 'stored'::text, v_next;
end $$;

create or replace function public.wake_memory_worker_if_runnable()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.memory_jobs j
      join public.stories s on s.id = j.story_id
     where j.status in ('queued', 'retry')
       and j.next_attempt_at <= now()
       and j.attempts < 5
       and j.sequence = s.last_memory_sequence + 1
       and not exists (
         select 1 from public.memory_jobs earlier
          where earlier.story_id = j.story_id
            and earlier.sequence < j.sequence
            and earlier.status <> 'succeeded'
       )
  ) then
    return public.invoke_memory_worker();
  end if;
  return null;
end $$;

revoke execute on function public.reap_ai_request_leases() from public, anon, authenticated;
revoke execute on function public.acquire_ai_request_lease(uuid,uuid,text,integer) from public, anon, authenticated;
revoke execute on function public.release_ai_request_lease(uuid) from public, anon, authenticated;
revoke execute on function public.persist_story_chapter_plan(uuid,uuid,integer,jsonb,jsonb) from public, anon, authenticated;
revoke execute on function public.wake_memory_worker_if_runnable() from public, anon, authenticated;
grant execute on function public.reap_ai_request_leases() to service_role;
grant execute on function public.acquire_ai_request_lease(uuid,uuid,text,integer), public.release_ai_request_lease(uuid), public.persist_story_chapter_plan(uuid,uuid,integer,jsonb,jsonb), public.wake_memory_worker_if_runnable() to service_role;

notify pgrst, 'reload schema';
