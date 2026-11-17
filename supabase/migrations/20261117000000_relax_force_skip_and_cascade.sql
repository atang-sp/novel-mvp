-- Let authors unblock a story whose memory jobs are stuck, not only ones the
-- worker already marked failed. A pending job (queued/retry) whose backoff has
-- elapsed and that the worker never claimed blocks every later chapter, but the
-- UI previously offered no way out because force-skip required status='failed'.
--
-- Cascading: skipping chapter N also settles every queued/retry/failed job at
-- sequence >= N. Without this, authors had to skip each later chapter by hand
-- and claim_memory_job kept refusing them ("earlier job not succeeded").
create or replace function public.force_skip_memory_job(
  p_story_id   uuid,
  p_segment_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story       public.stories%rowtype;
  v_segment_seq integer;
  v_state       jsonb;
  v_skipped     integer := 0;
  v_last        integer;
  v_chapter     record;
begin
  -- 1. Lock the story row first so concurrent saves/edits cannot interleave.
  select * into v_story
    from public.stories
    where id = p_story_id
    for update;

  if not found then
    raise exception 'story % not found', p_story_id using errcode = 'P0001';
  end if;

  -- 2. Resolve the target chapter and require a job that can still be skipped.
  select sequence into v_segment_seq
    from public.story_segments
    where id = p_segment_id and story_id = p_story_id;

  if not found then
    raise exception 'segment % not found', p_segment_id using errcode = 'P0001';
  end if;

  -- Only the next unprocessed chapter may be skipped, so the serial state and
  -- paragraph fingerprints stay in step with last_memory_sequence.
  if v_segment_seq <> coalesce(v_story.last_memory_sequence, 0) + 1 then
    raise exception 'out-of-order skip: story last_memory_sequence=%, segment sequence=%',
      coalesce(v_story.last_memory_sequence, 0), v_segment_seq
      using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.memory_jobs
     where segment_id = p_segment_id and status in ('queued', 'retry', 'failed')
       for update
  ) then
    raise exception 'no skippable memory job for segment %', p_segment_id using errcode = 'P0001';
  end if;

  -- Preserve the explicit user waiver in serial state. The chapter insert guard
  -- requires serialState.lastReviewedChapter to match memory progress.
  v_state := v_story.settings->'serialState';
  if v_state is null or v_state->>'version' is distinct from '1' then
    raise exception 'serial state unavailable' using errcode = 'P0001';
  end if;

  -- Cascade over every still-unprocessed chapter from the target onward. Each
  -- one advances the waiver cursor and keeps its paragraph fingerprints so
  -- later chapters cannot silently repeat skipped prose.
  v_last := coalesce(v_story.last_memory_sequence, 0);
  for v_chapter in
    select s.id as segment_id, s.sequence as chapter_sequence
      from public.story_segments s
      left join public.memory_jobs j on j.segment_id = s.id
     where s.story_id = p_story_id
       and s.sequence >= v_segment_seq
       and (j.id is null or j.status in ('queued', 'retry', 'failed'))
     order by s.sequence
     for update of s
  loop
    v_state := jsonb_set(v_state, '{lastReviewedChapter}', to_jsonb(v_chapter.chapter_sequence));
    v_state := jsonb_set(v_state, '{memorySkippedChapters}',
      coalesce(v_state->'memorySkippedChapters', '[]'::jsonb) || to_jsonb(v_chapter.chapter_sequence), true);

    insert into public.story_paragraph_summaries(story_id, sequence, paragraph_hash)
      select p_story_id, v_chapter.chapter_sequence, hash.paragraph_hash
        from public.story_segments s, lateral public.story_paragraph_hashes(s.content) hash
       where s.id = v_chapter.segment_id
      on conflict do nothing;

    -- Jobs that were never enqueued (older chapters) still need a placeholder
    -- so claim_memory_job does not wait for a row that will never appear.
    insert into public.memory_jobs(story_id, segment_id, sequence, status, attempts, next_attempt_at, last_error)
      values (p_story_id, v_chapter.segment_id, v_chapter.chapter_sequence, 'succeeded', 0, now(), 'force-skipped by user')
      on conflict on constraint memory_jobs_segment_id_key do update
        set status = 'succeeded', locked_at = null, attempts = 0,
            next_attempt_at = now(), last_error = 'force-skipped by user', updated_at = now();

    v_skipped := v_skipped + 1;
    v_last := v_chapter.chapter_sequence;
  end loop;

  if v_skipped = 0 then
    raise exception 'no skippable memory job for story %', p_story_id using errcode = 'P0001';
  end if;

  update public.stories
     set last_memory_sequence = v_last,
         settings             = jsonb_set(settings, '{serialState}', v_state, true),
         updated_at           = now()
   where id = p_story_id;

end
$$;

revoke all on function public.force_skip_memory_job(uuid, uuid) from public, anon, authenticated;
grant execute on function public.force_skip_memory_job(uuid, uuid) to service_role;
notify pgrst, 'reload schema';