-- Preserve complete chapter outlines and older summaries during an edit.
create or replace function public.commit_memory_job(
  p_job_id          uuid,
  p_story_id        uuid,
  p_segment_id      uuid,
  p_lore_cards      jsonb,
  p_chapter_title   text,
  p_updated_outline text,
  p_expected_sequence integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story       public.stories%rowtype;
  v_segment_seq integer;
  v_card        jsonb;
  v_serial_state jsonb;
begin
  -- 1. Verify job is still running
  if not exists (
    select 1 from public.memory_jobs
    where id = p_job_id and story_id = p_story_id and status = 'running'
  ) then
    raise exception 'memory job % is not running', p_job_id using errcode = 'P0001';
  end if;

  -- 2. Lock story row and verify sequence ordering
  select * into v_story
    from public.stories
    where id = p_story_id
    for update;

  if not found then
    raise exception 'story % not found', p_story_id using errcode = 'P0001';
  end if;

  select sequence into v_segment_seq
    from public.story_segments
    where id = p_segment_id and story_id = p_story_id;

  if not found then
    raise exception 'segment % not found', p_segment_id using errcode = 'P0001';
  end if;

  if v_segment_seq <> p_expected_sequence then
    raise exception 'segment sequence mismatch: expected %, got %', p_expected_sequence, v_segment_seq using errcode = 'P0001';
  end if;

  if v_segment_seq <> coalesce(v_story.last_memory_sequence, 0) + 1 then
    raise exception 'out-of-order memory job: story last_memory_sequence=%, segment sequence=%',
      coalesce(v_story.last_memory_sequence, 0), v_segment_seq
      using errcode = 'P0001';
  end if;

  -- 3. Upsert lore cards
  select card->'entity_state' into v_serial_state
    from jsonb_array_elements(p_lore_cards) card where card->>'name' = '全书连续性档案' limit 1;
  if v_serial_state is not null and v_serial_state->>'version' <> '1' then
    raise exception 'invalid serial state version' using errcode = 'P0001';
  end if;
  for v_card in select * from jsonb_array_elements(p_lore_cards)
  loop
    insert into public.lore_cards(
      story_id, name, aliases, category, content, entity_state, updated_at
    ) values (
      p_story_id,
      v_card->>'name',
      coalesce((select array_agg(x.value::text) from jsonb_array_elements_text(v_card->'aliases') x), '{}'),
      (v_card->>'category'),
      v_card->>'content',
      case when v_card->'entity_state' is not null and v_card->'entity_state' <> 'null'::jsonb
           then v_card->'entity_state' else '{}'::jsonb end,
      now()
    )
    on conflict (story_id, normalized_name) do update
      set aliases      = excluded.aliases,
          category     = excluded.category,
          content      = excluded.content,
          entity_state = excluded.entity_state,
          updated_at   = excluded.updated_at
      where public.lore_cards.entity_state->>'source' = 'memory-worker';
  end loop;

  -- 4. Store paragraph fingerprints in the same transaction as memory progress.
  insert into public.story_paragraph_summaries(story_id, sequence, paragraph_hash)
    select p_story_id, v_segment_seq, hash.paragraph_hash
    from public.story_segments s, lateral public.story_paragraph_hashes(s.content) hash
    where s.id = p_segment_id
    on conflict do nothing;

  -- 5. Update chapter title
  update public.story_segments
    set title = nullif(trim(p_chapter_title), '')
    where id = p_segment_id;

  -- 5. Update story outline and sequence atomically
  update public.stories
    set long_term_outline    = p_updated_outline,
        settings             = case when v_serial_state is not null then jsonb_set(settings, '{serialState}', v_serial_state, true) else settings end,
        last_memory_sequence = v_segment_seq,
        updated_at           = now()
    where id = p_story_id
      and coalesce(last_memory_sequence, 0) = coalesce(v_story.last_memory_sequence, 0);

  if not found then
    raise exception 'concurrent outline update on story %', p_story_id using errcode = 'P0001';
  end if;

  -- 6. Mark job succeeded
  update public.memory_jobs
    set status     = 'succeeded',
        locked_at  = null,
        last_error = null,
        updated_at = now()
    where id = p_job_id
      and status = 'running';

  if not found then
    raise exception 'memory job % was stolen or already completed', p_job_id using errcode = 'P0001';
  end if;
end
$$;

create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text
)
returns table(segment_id uuid, updated_content text, segment_sequence integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_content text;
  v_sequence integer;
  v_snapshot jsonb;
  v_outline_cut integer;
  v_hash text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(trim(p_new_content), 'UTF8')), 'hex');
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_story from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if p_new_content is null or char_length(trim(p_new_content)) < 10 or char_length(trim(p_new_content)) > 50000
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
  if not exists (
    select 1 from public.story_review_receipts
    where story_id = p_story_id and user_id = auth.uid() and sequence = v_sequence
      and content_hash = v_hash and reviewed_memory_sequence = v_sequence - 1
      and created_at > now() - interval '1 hour'
  ) then raise exception 'review required' using errcode = 'P0001'; end if;
  if exists (select 1 from public.memory_jobs where story_id = p_story_id and status = 'running') then
    raise exception 'memory update in progress' using errcode = 'P0001';
  end if;
  -- Keep summaries before the edited chapter; summaries from this chapter onward are stale.
  v_outline_cut := strpos(coalesce(v_story.long_term_outline, ''), E'\n第' || v_sequence::text || '章：');
  return query update public.story_segments s set content = trim(p_new_content)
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
revoke all on function public.replace_story_segment(uuid,uuid,text,text) from public, anon;
grant execute on function public.replace_story_segment(uuid,uuid,text,text) to authenticated;
notify pgrst, 'reload schema';
