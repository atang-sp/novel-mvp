-- Atomic memory job commit: upsert lore cards, update chapter title, update outline+sequence,
-- and mark job succeeded — all in one transaction.
-- This replaces the previous multi-step non-atomic writes in the memory worker.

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
          updated_at   = excluded.updated_at;
  end loop;

  -- 4. Update chapter title
  update public.story_segments
    set title = nullif(trim(p_chapter_title), '')
    where id = p_segment_id;

  -- 5. Update story outline and sequence atomically
  update public.stories
    set long_term_outline    = left(p_updated_outline, 4000),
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

-- Only service_role may call this function — no user-facing access
revoke execute on function public.commit_memory_job(uuid, uuid, uuid, jsonb, text, text, integer) from public, anon, authenticated;
grant  execute on function public.commit_memory_job(uuid, uuid, uuid, jsonb, text, text, integer) to service_role;

-- Cleanup expired SSO nonces and binding intents (called by daily cron job)
create or replace function public.cleanup_expired_sso()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Delete nonces that are both consumed and expired, OR very old unconsumed nonces
  delete from public.sso_nonces
    where (consumed_at is not null and expires_at < now())
       or expires_at < now() - interval '24 hours';

  -- Delete binding intents that have fully expired
  delete from public.identity_binding_intents
    where expires_at < now() - interval '24 hours';
end
$$;

revoke execute on function public.cleanup_expired_sso() from public, anon, authenticated;
grant  execute on function public.cleanup_expired_sso() to service_role;

-- Schedule daily SSO cleanup via pg_cron (pg_cron is already enabled)
do $$
declare
  existing_job_id bigint;
begin
  select jobid
    into existing_job_id
    from cron.job
   where jobname = 'cleanup-expired-sso-daily'
   limit 1;

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'cleanup-expired-sso-daily',
    '0 3 * * *',
    'select public.cleanup_expired_sso();'
  );
end;
$$;

