-- Owner-initiated, one-time upgrade for stories written before serialState existed.
create or replace function public.queue_legacy_serial_rebuild(p_story_id uuid, p_initial_state jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_count integer;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_story from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if v_story.settings ? 'serialState' then raise exception 'story already has serial state' using errcode = 'P0001'; end if;
  if p_initial_state->>'version' <> '1' or p_initial_state->>'lastReviewedChapter' <> '0'
     or jsonb_typeof(p_initial_state->'chapterPlans') <> 'array'
     or jsonb_array_length(p_initial_state->'chapterPlans') < 5
     or p_initial_state->>'pov' not in ('first', 'third')
     or p_initial_state->'localArc'->>'dueChapter' is distinct from '5'
     or p_initial_state->'localArc'->'resolvedBy' is not null then
    raise exception 'invalid initial serial state' using errcode = '22023';
  end if;
  if exists (select 1 from public.memory_jobs where story_id = p_story_id and status = 'running') then
    raise exception 'memory update in progress' using errcode = 'P0001';
  end if;
  update public.stories
    set settings = jsonb_set(settings, '{serialState}', p_initial_state, true),
        last_memory_sequence = 0,
        is_public = false,
        updated_at = now()
    where id = p_story_id;
  insert into public.memory_jobs(story_id, segment_id, sequence, status, attempts, next_attempt_at)
    select p_story_id, id, sequence, 'retry', 0, now()
    from public.story_segments where story_id = p_story_id
    on conflict (segment_id) do update set status='retry', attempts=0, locked_at=null,
      last_error=null, next_attempt_at=now(), updated_at=now();
  select count(*) into v_count from public.story_segments where story_id = p_story_id;
  return v_count;
end $$;

revoke all on function public.queue_legacy_serial_rebuild(uuid,jsonb) from public, anon;
grant execute on function public.queue_legacy_serial_rebuild(uuid,jsonb) to authenticated;
