-- Allow refreshing/clearing uncommitted chapter plans and updating story premise/outline safely.
create or replace function public.replace_story_chapter_plan(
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
  v_filtered jsonb;
  v_next jsonb;
begin
  if p_chapter is null or p_chapter < 1 or p_expected_state is null or p_plan is null then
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
  if v_story.last_memory_sequence <> p_chapter - 1 then
    return query select 'memory_pending'::text, v_state;
    return;
  end if;
  if v_state <> p_expected_state then
    return query select 'stale'::text, v_state;
    return;
  end if;

  select coalesce(jsonb_agg(plan order by ord), '[]'::jsonb)
    into v_filtered
    from jsonb_array_elements(v_plans) with ordinality as rows(plan, ord)
   where plan->>'chapter' is distinct from p_chapter::text;

  v_next := v_state || jsonb_build_object('chapterPlans', v_filtered || jsonb_build_array(jsonb_build_object(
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

create or replace function public.clear_story_chapter_plan(
  p_story_id uuid,
  p_chapter integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_story public.stories%rowtype;
  v_state jsonb;
  v_plans jsonb;
  v_filtered jsonb;
  v_next jsonb;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_story_id is null or p_chapter is null or p_chapter < 1 then
    raise exception 'invalid chapter plan request' using errcode = '22023';
  end if;

  select * into v_story from public.stories where id = p_story_id and user_id = v_uid for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if v_story.last_memory_sequence <> p_chapter - 1 then
    raise exception 'cannot clear committed chapter plan' using errcode = 'P0001';
  end if;

  v_state := v_story.settings->'serialState';
  if v_state is null or jsonb_typeof(v_state) <> 'object' then
    return v_state;
  end if;
  v_plans := v_state->'chapterPlans';
  if jsonb_typeof(v_plans) <> 'array' then
    return v_state;
  end if;

  select coalesce(jsonb_agg(plan order by ord), '[]'::jsonb)
    into v_filtered
    from jsonb_array_elements(v_plans) with ordinality as rows(plan, ord)
   where plan->>'chapter' is distinct from p_chapter::text;

  if v_filtered = v_plans then
    return v_state;
  end if;

  v_next := v_state || jsonb_build_object('chapterPlans', v_filtered);
  update public.stories
     set settings = jsonb_set(v_story.settings, '{serialState}', v_next, true), updated_at = now()
   where id = p_story_id;
  return v_next;
end $$;

create or replace function public.update_story_premise_and_outline(
  p_story_id uuid,
  p_premise text,
  p_outline text
)
returns table(premise text, long_term_outline text, review_context_version bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_story public.stories%rowtype;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_story_id is null then raise exception 'invalid story request' using errcode = '22023'; end if;
  if (p_premise is not null and pg_catalog.char_length(p_premise) > 40000)
     or (p_outline is not null and pg_catalog.char_length(p_outline) > 50000) then
    raise exception 'story settings exceed size limit' using errcode = '22023';
  end if;

  select * into v_story from public.stories where id = p_story_id and user_id = v_uid for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;

  return query
    update public.stories as s
       set premise = coalesce(p_premise, s.premise),
           long_term_outline = coalesce(p_outline, s.long_term_outline),
           updated_at = now()
     where s.id = p_story_id
     returning s.premise, s.long_term_outline, s.review_context_version;
end $$;

revoke all on function public.replace_story_chapter_plan(uuid,uuid,integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.replace_story_chapter_plan(uuid,uuid,integer,jsonb,jsonb) to service_role;

revoke all on function public.clear_story_chapter_plan(uuid,integer) from public, anon;
grant execute on function public.clear_story_chapter_plan(uuid,integer) to authenticated;

revoke all on function public.update_story_premise_and_outline(uuid,text,text) from public, anon;
grant execute on function public.update_story_premise_and_outline(uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
