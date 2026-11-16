-- Allow users to force-skip a permanently failed memory job so they can
-- continue writing.  This advances last_memory_sequence and stores paragraph
-- fingerprints, but does NOT run AI extraction or update serialState / lore.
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

  -- 4. Store paragraph fingerprints (same as commit_memory_job)
  insert into public.story_paragraph_summaries(story_id, sequence, paragraph_hash)
    select p_story_id, v_segment_seq, hash.paragraph_hash
    from public.story_segments s, lateral public.story_paragraph_hashes(s.content) hash
    where s.id = p_segment_id
    on conflict do nothing;

  -- 5. Advance last_memory_sequence without touching serialState or lore
  update public.stories
    set last_memory_sequence = v_segment_seq,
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
