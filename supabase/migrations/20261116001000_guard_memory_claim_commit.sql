-- Fence stale workers with the exact claim timestamp and chapter bytes.
-- Lock the story before the job, matching chapter edits and force-skip.
alter table public.stories add column review_context_version bigint not null default 0;

create or replace function public.commit_claimed_memory_job(
  p_job_id uuid, p_story_id uuid, p_segment_id uuid, p_lore_cards jsonb,
  p_chapter_title text, p_updated_outline text, p_expected_sequence integer,
  p_claimed_at timestamptz, p_content_hash text, p_context_version bigint
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stories where id = p_story_id
    and review_context_version = p_context_version for update;
  if not found then raise exception 'memory context changed' using errcode = 'P0001'; end if;

  perform 1 from public.memory_jobs
    where id = p_job_id and story_id = p_story_id and segment_id = p_segment_id
      and sequence = p_expected_sequence and status = 'running'
      and locked_at = p_claimed_at
    for update;
  if not found then raise exception 'memory claim expired' using errcode = 'P0001'; end if;

  perform 1 from public.story_segments
    where id = p_segment_id and story_id = p_story_id and sequence = p_expected_sequence
      and encode(sha256(convert_to(content, 'UTF8')), 'hex') = p_content_hash
    for update;
  if not found then raise exception 'memory chapter changed' using errcode = 'P0001'; end if;

  perform public.commit_memory_job(p_job_id, p_story_id, p_segment_id, p_lore_cards,
    p_chapter_title, p_updated_outline, p_expected_sequence);
end $$;

-- Only the guarded entry point may be called by the worker.
revoke execute on function public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer) from service_role;
revoke all on function public.commit_claimed_memory_job(uuid,uuid,uuid,jsonb,text,text,integer,timestamptz,text,bigint) from public, anon, authenticated;
grant execute on function public.commit_claimed_memory_job(uuid,uuid,uuid,jsonb,text,text,integer,timestamptz,text,bigint) to service_role;
notify pgrst, 'reload schema';

-- Keep an explicit skip usable for continued writing and later chapter edits.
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
  v_job_id      uuid;
  v_state       jsonb;
begin
  -- 1. Lock story row
  select * into v_story
    from public.stories
    where id = p_story_id
    for update;

  if not found then
    raise exception 'story % not found', p_story_id using errcode = 'P0001';
  end if;

  -- 2. Resolve segment sequence
  select sequence into v_segment_seq
    from public.story_segments
    where id = p_segment_id and story_id = p_story_id;

  if not found then
    raise exception 'segment % not found', p_segment_id using errcode = 'P0001';
  end if;

  if v_segment_seq <> coalesce(v_story.last_memory_sequence, 0) + 1 then
    raise exception 'out-of-order skip: story last_memory_sequence=%, segment sequence=%',
      coalesce(v_story.last_memory_sequence, 0), v_segment_seq
      using errcode = 'P0001';
  end if;

  -- 3. Verify there is a failed job for this segment
  select id into v_job_id
    from public.memory_jobs
    where segment_id = p_segment_id and status = 'failed'
    for update;

  if not found then
    raise exception 'no failed memory job for segment %', p_segment_id using errcode = 'P0001';
  end if;

  -- Preserve the explicit user waiver in state and in the chapter snapshot.
  -- The chapter insert guard requires the state cursor to match memory progress.
  v_state := v_story.settings->'serialState';
  if v_state is null or v_state->>'version' is distinct from '1' then
    raise exception 'serial state unavailable' using errcode = 'P0001';
  end if;
  v_state := jsonb_set(v_state, '{lastReviewedChapter}', to_jsonb(v_segment_seq));
  v_state := jsonb_set(v_state, '{memorySkippedChapters}',
    coalesce(v_state->'memorySkippedChapters', '[]'::jsonb) || to_jsonb(v_segment_seq), true);

  -- 4. Store paragraph fingerprints (same as commit_memory_job)
  insert into public.story_paragraph_summaries(story_id, sequence, paragraph_hash)
    select p_story_id, v_segment_seq, hash.paragraph_hash
    from public.story_segments s, lateral public.story_paragraph_hashes(s.content) hash
    where s.id = p_segment_id
    on conflict do nothing;

  -- 5. Advance both cursors; the existing settings trigger captures the snapshot.
  update public.stories
    set last_memory_sequence = v_segment_seq,
        settings             = jsonb_set(settings, '{serialState}', v_state, true),
        updated_at           = now()
    where id = p_story_id
      and coalesce(last_memory_sequence, 0) = coalesce(v_story.last_memory_sequence, 0);

  if not found then
    raise exception 'concurrent update on story %', p_story_id using errcode = 'P0001';
  end if;

  -- 6. Mark job as succeeded so the worker moves on
  update public.memory_jobs
    set status     = 'succeeded',
        locked_at  = null,
        last_error = 'force-skipped by user',
        updated_at = now()
    where id = v_job_id;
end
$$;

revoke all on function public.force_skip_memory_job(uuid, uuid) from public, anon, authenticated;
grant execute on function public.force_skip_memory_job(uuid, uuid) to service_role;
notify pgrst, 'reload schema';
