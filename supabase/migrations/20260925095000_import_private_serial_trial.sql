create or replace function public.import_private_serial_trial(
  p_user_id uuid,
  p_title text,
  p_premise text,
  p_state jsonb,
  p_chapters jsonb,
  p_snapshots jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story_id uuid;
  v_chapter text;
  v_sequence integer := 0;
  v_snapshot jsonb;
  v_snapshot_index integer := 0;
begin
  if not exists (select 1 from public.adult_terms_acceptances where user_id = p_user_id)
     or not exists (select 1 from public.user_balances where user_id = p_user_id) then
    raise exception 'owner account has not completed access requirements' using errcode = 'P0001';
  end if;
  if char_length(trim(p_title)) not between 1 and 200
     or p_state->>'version' <> '1'
     or p_state->>'lastReviewedChapter' <> '5'
     or p_state->'localArc'->'resolvedBy' is null
     or p_state->'localArc'->'resolvedBy' = 'null'::jsonb
     or jsonb_typeof(p_chapters) <> 'array'
     or jsonb_array_length(p_chapters) <> 5
     or jsonb_typeof(p_snapshots) <> 'array'
     or jsonb_array_length(p_snapshots) <> 6 then
    raise exception 'trial artifact is not approved for import' using errcode = 'P0001';
  end if;
  insert into public.stories(user_id, title, premise, settings, last_memory_sequence, is_public)
  values (p_user_id, p_title, p_premise, jsonb_build_object('language','zh','creationMode','trial-import','serialState',p_state), 5, false)
  returning id into v_story_id;
  for v_chapter in select value from jsonb_array_elements_text(p_chapters) loop
    v_sequence := v_sequence + 1;
    if char_length(trim(v_chapter)) < 100 or char_length(v_chapter) > 50000 then
      raise exception 'invalid chapter %', v_sequence using errcode = 'P0001';
    end if;
    insert into public.story_segments(story_id, sequence, content, model, prompt_used)
    values (v_story_id, v_sequence, v_chapter, 'trial-import', '[private reviewed trial import]');
  end loop;
  delete from public.memory_jobs where story_id = v_story_id;
  for v_snapshot in select value from jsonb_array_elements(p_snapshots) loop
    if v_snapshot->>'lastReviewedChapter' <> v_snapshot_index::text
       or v_snapshot->>'pov' <> p_state->>'pov'
       or v_snapshot->>'protagonist' <> p_state->>'protagonist'
       or (v_snapshot_index = 5 and v_snapshot <> p_state) then
      raise exception 'invalid chapter snapshot %', v_snapshot_index using errcode = 'P0001';
    end if;
    insert into public.serial_state_snapshots(story_id, chapter, state)
    values (v_story_id, v_snapshot_index, v_snapshot)
    on conflict (story_id, chapter) do update set state = excluded.state;
    v_snapshot_index := v_snapshot_index + 1;
  end loop;
  return v_story_id;
end
$$;

revoke execute on function public.import_private_serial_trial(uuid,text,text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.import_private_serial_trial(uuid,text,text,jsonb,jsonb,jsonb) to service_role;
