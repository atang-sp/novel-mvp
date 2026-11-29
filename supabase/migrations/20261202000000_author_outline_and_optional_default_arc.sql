-- Keep author directions independent from the recaps written by the memory job.
create or replace function public.update_story_author_outline(
  p_story_id uuid,
  p_premise text,
  p_outline text
)
returns table(premise text, author_outline text, review_context_version bigint)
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
           settings = case when p_outline is null then s.settings
             else coalesce(s.settings, '{}'::jsonb) || jsonb_build_object(
               'authorOutline', p_outline,
               'authorOutlineSavedThrough', coalesce(s.settings->'authorOutlineSavedThrough', to_jsonb(s.last_memory_sequence))
             ) end,
           updated_at = now()
     where s.id = p_story_id
     returning s.premise, s.settings->>'authorOutline', s.review_context_version;
end $$;

revoke all on function public.update_story_author_outline(uuid,text,text) from public, anon;
grant execute on function public.update_story_author_outline(uuid,text,text) to authenticated;

-- The generic template arc is a pacing suggestion. Explicit arc deadlines still apply.
create or replace function public.guard_serial_story_publication()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last_chapter integer;
  v_state jsonb;
  v_due integer;
begin
  if new.is_public then
    select max(sequence) into v_last_chapter from public.story_segments where story_id = new.id;
    v_state := new.settings->'serialState';
    if v_last_chapter is null or new.last_memory_sequence is distinct from v_last_chapter
       or v_state is null or v_state->>'version' is distinct from '1'
       or v_state->>'lastReviewedChapter' is distinct from v_last_chapter::text then
      raise exception 'public sharing requires reviewed serial memory' using errcode = 'P0001';
    end if;
    if new.settings->>'creationMode' = 'advanced'
       or v_state->'localArc'->>'goal' in ('解决开篇的主要冲突，给出可核查的阶段结果', '未指定') then
      return new;
    end if;
    if v_state->'localArc'->>'dueChapter' is distinct from '5' then
      raise exception 'public sharing requires a local arc' using errcode = 'P0001';
    end if;
    v_due := (v_state->'localArc'->>'dueChapter')::integer;
    if v_last_chapter >= v_due and (v_state->'localArc'->'resolvedBy' is null or v_state->'localArc'->'resolvedBy' = 'null'::jsonb) then
      raise exception 'public sharing requires local arc closure' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;
