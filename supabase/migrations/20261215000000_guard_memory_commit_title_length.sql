-- Normalize and clamp chapter titles and lore card fields inside commit_memory_job
-- so long chapter plan objectives never violate story_segments_title_check or lore_cards checks.
-- Also re-queue any memory_jobs that failed on story_segments_title_check.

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
  v_story         public.stories%rowtype;
  v_segment_seq   integer;
  v_card          jsonb;
  v_serial_state  jsonb;
  v_chapter_title text;
  v_card_name     text;
  v_card_content  text;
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
    where id = p_segment_id and story_id = p_story_id and withdrawn_at is null;

  if not found then
    raise exception 'segment % not found', p_segment_id using errcode = 'P0001';
  end if;

  if v_segment_seq <> p_expected_sequence then
    raise exception 'segment sequence mismatch: expected %, got %', p_expected_sequence, v_segment_seq using errcode = 'P0001';
  end if;

  if v_segment_seq is distinct from public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) then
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
    v_card_name := coalesce(nullif(left(trim(regexp_replace(coalesce(v_card->>'name', ''), '\s+', ' ', 'g')), 100), ''), '未命名条目');
    v_card_content := coalesce(nullif(left(trim(coalesce(v_card->>'content', '')), 10000), ''), v_card_name);

    insert into public.lore_cards(
      story_id, name, aliases, category, content, entity_state, updated_at
    ) values (
      p_story_id,
      v_card_name,
      coalesce((select array_agg(x.value::text) from jsonb_array_elements_text(v_card->'aliases') x), '{}'),
      (v_card->>'category'),
      v_card_content,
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

  -- 5. Update chapter title (normalized and clamped to story_segments_title_check)
  v_chapter_title := nullif(trim(regexp_replace(coalesce(p_chapter_title, ''), '\s+', ' ', 'g')), '');
  if char_length(v_chapter_title) > 100 then
    v_chapter_title := rtrim(left(v_chapter_title, 99)) || '…';
  end if;

  update public.story_segments
    set title = v_chapter_title
    where id = p_segment_id and v_story.memory_rebuild_from is null;

  -- 6. Update story outline and sequence atomically
  update public.stories
    set long_term_outline    = p_updated_outline,
        settings             = case when v_serial_state is not null then jsonb_set(settings, '{serialState}', v_serial_state, true) else settings end,
        last_memory_sequence = v_segment_seq,
        memory_rebuild_from  = case when public.next_retained_story_chapter(p_story_id, v_segment_seq) is not null
          then v_story.memory_rebuild_from end,
        updated_at           = now()
    where id = p_story_id
      and coalesce(last_memory_sequence, 0) = coalesce(v_story.last_memory_sequence, 0);

  if not found then
    raise exception 'concurrent outline update on story %', p_story_id using errcode = 'P0001';
  end if;

  -- 7. Mark job succeeded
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

revoke all on function public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer) from public, anon, authenticated, service_role;

update public.memory_jobs
  set status          = 'retry',
      attempts        = 0,
      locked_at       = null,
      next_attempt_at = now(),
      last_error      = 'auto_retry: story_segments_title_check fixed',
      updated_at      = now()
  where status = 'failed'
    and last_error like '%story_segments_title_check%';

notify pgrst, 'reload schema';
