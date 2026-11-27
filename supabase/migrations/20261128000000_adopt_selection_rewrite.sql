create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text,
  p_selection_prefix text, p_selection_suffix text
)
returns table(segment_id uuid, updated_content text, segment_sequence integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_content text;
  v_sequence integer;
  v_snapshot jsonb;
  v_outline_cut integer;
  v_local_patch boolean := p_selection_prefix is not null or p_selection_suffix is not null;
  v_new_content text := case when v_local_patch then p_new_content else trim(p_new_content) end;
  v_unchanged_length integer;
  v_selected_text text;
  v_replacement text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_story from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if v_new_content is null or char_length(trim(v_new_content)) < 10 or char_length(v_new_content) > 50000
     or p_expected_content is null or char_length(p_expected_content) > 50000 then
    raise exception 'invalid chapter content' using errcode = '22023';
  end if;
  select s.content, s.sequence into v_content, v_sequence from public.story_segments s
    where s.id = p_segment_id and s.story_id = p_story_id for update;
  if not found then raise exception 'chapter not found' using errcode = 'P0002'; end if;
  if v_content <> p_expected_content then raise exception 'chapter changed' using errcode = 'P0001'; end if;
  select state into v_snapshot from public.serial_state_snapshots
    where story_id = p_story_id and chapter = v_sequence - 1;
  if v_snapshot is null then raise exception 'previous memory snapshot missing' using errcode = 'P0001'; end if;
  if v_local_patch then
    v_unchanged_length := char_length(p_selection_prefix) + char_length(p_selection_suffix);
    if p_selection_prefix is null or p_selection_suffix is null
      or v_unchanged_length >= least(char_length(v_content), char_length(v_new_content))
      or not starts_with(v_content, p_selection_prefix) or not starts_with(v_new_content, p_selection_prefix)
      or right(v_content, char_length(p_selection_suffix)) <> p_selection_suffix
      or right(v_new_content, char_length(p_selection_suffix)) <> p_selection_suffix then
      raise exception 'invalid selection patch' using errcode = '22023';
    end if;
    v_selected_text := substr(v_content, char_length(p_selection_prefix) + 1, char_length(v_content) - v_unchanged_length);
    v_replacement := substr(v_new_content, char_length(p_selection_prefix) + 1, char_length(v_new_content) - v_unchanged_length);
    if char_length(trim(regexp_replace(v_selected_text, '[[:space:]]+', ' ', 'g'))) not between 2 and 2000
      or char_length(v_replacement) > 4000 or v_replacement !~ '[^[:space:]]'
      or v_replacement = v_selected_text then
      raise exception 'invalid selection patch' using errcode = '22023';
    end if;
  elsif not exists (
    select 1 from public.story_review_receipts
    where story_id = p_story_id and user_id = auth.uid() and sequence = v_sequence
      and content_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_new_content, 'UTF8')), 'hex')
      and reviewed_memory_sequence = v_sequence - 1
      and created_at > now() - interval '1 hour'
  ) then raise exception 'review required' using errcode = 'P0001'; end if;
  -- Only earlier chapters can supply the snapshot we are restoring. Jobs
  -- for this chapter and later are reset by the upsert below. Both this
  -- transaction and the guarded worker commit lock the story first, and
  -- the reset clears the claim timestamp required by the worker commit.
  if exists (select 1 from public.memory_jobs
    where story_id = p_story_id and sequence < v_sequence and status = 'running'
  ) then
    raise exception 'memory update in progress' using errcode = 'P0001';
  end if;
  -- Keep summaries before the edited chapter; summaries from this chapter onward are stale.
  v_outline_cut := strpos(coalesce(v_story.long_term_outline, ''), E'\n第' || v_sequence::text || '章：');
  return query update public.story_segments s set content = v_new_content
    where s.id = p_segment_id and s.story_id = p_story_id
    returning s.id, s.content, s.sequence;
  delete from public.plot_suggestions suggestion where suggestion.segment_id = p_segment_id;
  perform pg_catalog.set_config('app.serial_maintenance', 'on', true);
  delete from public.lore_cards where story_id = p_story_id and entity_state->>'source' = 'memory-worker';
  delete from public.lore_cards where story_id = p_story_id and name = '全书连续性档案';
  -- The snapshot is the reviewed state immediately before this chapter. Restore
  -- its materialized cards; user-created cards win any name collision.
  insert into public.lore_cards(story_id,name,aliases,category,content,entity_state)
    select p_story_id, left(c->>'name',100),
      coalesce(array(select jsonb_array_elements_text(coalesce(c->'aliases','[]'::jsonb))), '{}'::text[]),
      'character', c->>'role',
      jsonb_build_object('source','memory-worker','identityId',c->>'id',
        'physicalState',c->>'physicalState','mentalState',c->>'mentalState','evidence',c->'evidence')
    from jsonb_array_elements(coalesce(v_snapshot->'characters','[]'::jsonb)) c
    on conflict (story_id, normalized_name) do nothing;
  insert into public.lore_cards(story_id,name,aliases,category,content,entity_state)
    select p_story_id, left('事实:' || (f->>'key'),100), '{}'::text[],
      'rule', f->>'value', jsonb_build_object('source','memory-worker','evidence',f->'evidence')
    from jsonb_array_elements(coalesce(v_snapshot->'facts','[]'::jsonb)) f
    on conflict (story_id, normalized_name) do nothing;
  perform pg_catalog.set_config('app.serial_maintenance', 'off', true);
  delete from public.serial_state_snapshots where story_id = p_story_id and chapter >= v_sequence;
  update public.stories set settings = jsonb_set(settings, '{serialState}', v_snapshot, true),
    last_memory_sequence = v_sequence - 1,
    long_term_outline = case
      when v_sequence = 1 then null
      when v_outline_cut > 1 then left(v_story.long_term_outline, v_outline_cut - 1)
      else v_story.long_term_outline
    end,
    is_public = false, updated_at = now()
    where id = p_story_id;
  insert into public.memory_jobs(story_id, segment_id, sequence, status, attempts, next_attempt_at)
    select p_story_id, id, sequence, 'retry', 0, now()
    from public.story_segments where story_id = p_story_id and sequence >= v_sequence
    on conflict on constraint memory_jobs_segment_id_key do update set status='retry', attempts=0, locked_at=null,
      last_error=null, next_attempt_at=now(), updated_at=now();
end $$;
revoke all on function public.replace_story_segment(uuid,uuid,text,text,text,text) from public, anon;
grant execute on function public.replace_story_segment(uuid,uuid,text,text,text,text) to authenticated;

create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text
)
returns table(segment_id uuid, updated_content text, segment_sequence integer)
language sql security definer set search_path = '' as $$
  select * from public.replace_story_segment(p_story_id, p_segment_id, p_expected_content, p_new_content, null, null);
$$;

notify pgrst, 'reload schema';
