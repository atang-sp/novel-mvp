-- Saved chapter numbers are permanent. The memory cursor tracks retained
-- prose, while the allocation cursor includes withdrawn chapters.
alter table public.story_segments
  add column withdrawn_at timestamptz,
  add column visibility_version bigint not null default 0;
alter table public.stories
  add column last_allocated_sequence integer not null default 0,
  add column chapter_visibility_revision bigint not null default 0,
  add column memory_rebuild_from integer,
  add column legacy_outline_backup text;
alter table public.generation_prompt_snapshots add column memory_revision bigint not null default 0;

update public.stories story set last_allocated_sequence = chapters.last_sequence
from (select story_id, max(sequence) as last_sequence from public.story_segments group by story_id) chapters
where story.id = chapters.story_id;

create index story_segments_retained on public.story_segments(story_id, sequence) where withdrawn_at is null;
create index story_segments_withdrawn on public.story_segments(story_id, sequence) where withdrawn_at is not null;

alter policy segments_owner_select on public.story_segments using (
  withdrawn_at is null and exists (
    select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())
  )
);

-- The service-role share reader must test current publication and chapter
-- visibility in the same query, including when the author changes either.
create view public.shared_story_segments with (security_invoker = true) as
  select segment.id, segment.story_id, segment.sequence, segment.title, segment.content
  from public.story_segments segment join public.stories story on story.id = segment.story_id
  where story.is_public and story.memory_rebuild_from is null and segment.withdrawn_at is null;
revoke all on public.shared_story_segments from public, anon, authenticated;
grant select on public.shared_story_segments to service_role;

create function public.next_retained_story_chapter(p_story_id uuid, p_after integer)
returns integer language sql stable set search_path = '' as $$
  select min(sequence) from public.story_segments
  where story_id = p_story_id and sequence > p_after and withdrawn_at is null;
$$;

create function public.previous_retained_story_chapter(p_story_id uuid, p_before integer)
returns integer language sql stable set search_path = '' as $$
  select coalesce(max(sequence), 0) from public.story_segments
  where story_id = p_story_id and sequence < p_before and withdrawn_at is null;
$$;
revoke execute on function public.next_retained_story_chapter(uuid,integer),
  public.previous_retained_story_chapter(uuid,integer) from public, anon, authenticated;

create or replace function public.queue_memory_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.stories set last_allocated_sequence = new.sequence
  where id = new.story_id and last_allocated_sequence < new.sequence;
  insert into public.memory_jobs(story_id, segment_id, sequence) values (new.story_id, new.id, new.sequence)
    on conflict (segment_id) do nothing;
  return new;
end $$;

create function public.tag_generation_snapshot_memory()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select chapter_visibility_revision into new.memory_revision from public.stories where id = new.story_id;
  return new;
end $$;
create trigger tag_generation_snapshot_memory before insert on public.generation_prompt_snapshots
for each row execute function public.tag_generation_snapshot_memory();
revoke execute on function public.tag_generation_snapshot_memory() from public, anon, authenticated;

create function public.list_withdrawn_chapters(p_story_id uuid, p_segment_id uuid default null, p_after integer default 0)
returns table(id uuid, sequence integer, title text, withdrawn_at timestamptz, visibility_version bigint, content text,
  prompt_used text, prompt_request_ids uuid[], instruction_state jsonb)
language sql stable security definer set search_path = '' as $$
  select s.id, s.sequence, s.title, s.withdrawn_at, s.visibility_version,
    case when p_segment_id is not null then s.content end,
    case when p_segment_id is not null then s.prompt_used end,
    case when p_segment_id is not null then s.prompt_request_ids end,
    case when p_segment_id is not null then s.instruction_state end
  from public.story_segments s join public.stories story on story.id = s.story_id
  where s.story_id = p_story_id and story.user_id = (select auth.uid()) and s.withdrawn_at is not null
    and (case when p_segment_id is not null then s.id = p_segment_id else s.sequence > p_after end)
  order by s.sequence limit 200;
$$;
revoke all on function public.list_withdrawn_chapters(uuid,uuid,integer) from public, anon;
grant execute on function public.list_withdrawn_chapters(uuid,uuid,integer) to authenticated;

-- The caller holds the story lock. Start from the latest reviewed prefix
-- with a retained source. A skip marker makes that checkpoint ineligible.
create function public.rebuild_retained_story_memory(p_story_id uuid, p_affected integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_state jsonb;
  v_checkpoint integer;
  v_start integer;
  v_recaps text;
  v_author_outline text;
  v_outline_backup text;
  v_saved_through integer;
begin
  select * into strict v_story from public.stories where id = p_story_id for update;
  select snapshot.chapter, snapshot.state into v_checkpoint, v_state
  from public.serial_state_snapshots snapshot
  where snapshot.story_id = p_story_id and snapshot.chapter < p_affected
    and snapshot.chapter <= v_story.last_memory_sequence
    and snapshot.state->>'version' = '1'
    and snapshot.state->>'lastReviewedChapter' = snapshot.chapter::text
    and snapshot.state->>'pov' in ('first', 'third')
    and nullif(snapshot.state->>'protagonist', '') is not null
    and jsonb_typeof(snapshot.state->'localArc') = 'object'
    and not exists (
      select 1 from unnest(array['characters','facts','timeline','promises','unresolved','chapterPlans']) field
      where jsonb_typeof(snapshot.state->field) is distinct from 'array'
    )
    and coalesce(snapshot.state->'memorySkippedChapters', '[]'::jsonb) = '[]'::jsonb
    and not exists (
      select 1 from jsonb_path_query(snapshot.state - 'chapterPlans', '$.**.chapter') evidence
      where jsonb_typeof(evidence) = 'number' and (
        (evidence #>> '{}')::numeric > snapshot.chapter or not exists (
          select 1 from public.story_segments where story_id = p_story_id
            and sequence = (evidence #>> '{}')::numeric and withdrawn_at is null
        )
      )
    )
    and (snapshot.chapter = 0 or exists (
      select 1 from public.story_segments
      where story_id = p_story_id and sequence = snapshot.chapter and withdrawn_at is null
    ))
  order by snapshot.chapter desc limit 1;

  v_checkpoint := coalesce(v_checkpoint, 0);
  v_start := public.next_retained_story_chapter(p_story_id, v_checkpoint);
  if v_state is null then
    -- Use the author's initial settings when there is no reviewed checkpoint.
    v_state := jsonb_build_object('version', 1, 'lastReviewedChapter', 0,
      'pov', case when coalesce(v_story.settings->>'opening','') ~ '我|\\m(I|me|my)\\M' then 'first' else 'third' end,
      'protagonist', coalesce(substring(v_story.premise from '(?:主角|主人公|姓名)[：:][[:space:]]*([^[:space:]，。]{2,16})'), '主角'),
      'characters', '[]'::jsonb, 'facts', '[]'::jsonb, 'timeline', '[]'::jsonb,
      'promises', '[]'::jsonb, 'unresolved', '[]'::jsonb, 'chapterPlans', '[]'::jsonb,
      'localArc', jsonb_build_object('goal', '解决开篇的主要冲突，给出可核查的阶段结果', 'dueChapter', 5));
  end if;
  if v_state is not null then
    -- A snapshot may include speculative plans for later chapters.
    v_state := jsonb_set(v_state, '{chapterPlans}', coalesce((
      select jsonb_agg(plan order by ord) from jsonb_array_elements(v_state->'chapterPlans')
        with ordinality as plans(plan, ord)
      where case when plan->>'chapter' ~ '^[1-9][0-9]{0,8}$' then (plan->>'chapter')::integer <= v_checkpoint else false end
    ), '[]'::jsonb));
  end if;

  -- Derive prefix recaps from reviewed evidence, without copying legacy
  -- prose whose author/worker ownership cannot be established.
  select string_agg('第' || recap.chapter || '章：' || recap.facts, E'\n' order by recap.chapter)
  into v_recaps from (
    select (fact->'evidence'->>'chapter')::integer as chapter,
      string_agg(fact->>'value', '；' order by ord) as facts
    from jsonb_array_elements(v_state->'facts') with ordinality as entries(fact, ord)
    group by 1
  ) recap;

  perform pg_catalog.set_config('app.serial_maintenance', 'on', true);
  delete from public.lore_cards
  where story_id = p_story_id and (entity_state->>'source' = 'memory-worker'
    or (name = '全书连续性档案' and entity_state->>'version' = '1'));
  insert into public.lore_cards(story_id, name, aliases, category, content, entity_state)
    select p_story_id, left(c->>'name', 100),
      array(select jsonb_array_elements_text(case when jsonb_typeof(c->'aliases') = 'array' then c->'aliases' else '[]'::jsonb end)),
      'character', c->>'role',
      (c - 'id' - 'name' - 'aliases' - 'role') || jsonb_build_object('source','memory-worker','identityId',c->>'id')
    from jsonb_array_elements(v_state->'characters') c
    where nullif(c->>'name', '') is not null and nullif(c->>'role', '') is not null
    on conflict (story_id, normalized_name) do nothing;
  perform pg_catalog.set_config('app.serial_maintenance', 'off', true);

  delete from public.serial_state_snapshots where story_id = p_story_id and chapter > v_checkpoint;
  delete from public.story_paragraph_summaries where story_id = p_story_id and sequence > v_checkpoint;
  delete from public.plot_suggestions suggestion using public.story_segments segment
    where suggestion.segment_id = segment.id and segment.story_id = p_story_id;
  delete from public.story_review_receipts where story_id = p_story_id;

  -- A withdrawn job has no queue entry. Reset all active claims, including
  -- a running claim from a prior rebuild overtaken by another visibility edit.
  delete from public.memory_jobs job using public.story_segments segment
    where job.segment_id = segment.id and job.story_id = p_story_id and segment.withdrawn_at is not null;
  insert into public.memory_jobs(story_id, segment_id, sequence, status, attempts, next_attempt_at)
    select p_story_id, id, sequence, 'retry', 0, now()
    from public.story_segments where story_id = p_story_id and withdrawn_at is null and sequence > v_checkpoint
    on conflict on constraint memory_jobs_segment_id_key do update set status = 'retry', attempts = 0,
      locked_at = null, last_error = null, next_attempt_at = now(), updated_at = now();

  v_author_outline := coalesce(v_story.settings->>'authorOutline', '');
  v_saved_through := case when v_story.settings->>'authorOutlineSavedThrough' ~ '^[0-9]{1,9}$'
    then (v_story.settings->>'authorOutlineSavedThrough')::integer else 0 end;
  if jsonb_typeof(v_story.settings->'authorOutline') is distinct from 'string' then
    v_outline_backup := v_story.long_term_outline;
  elsif v_saved_through > 0 then
    -- Older editors used the mixed outline as their initial text. Keep the
    -- complete source and omit lines that may have come from that old field.
    v_outline_backup := concat_ws(E'\n\n', nullif(v_author_outline, ''), nullif(v_story.long_term_outline, ''));
    select coalesce(string_agg(line, E'\n' order by ord), '') into v_author_outline
    from regexp_split_to_table(v_author_outline, E'\n') with ordinality lines(line, ord)
    where not exists (
      select 1 from regexp_split_to_table(coalesce(v_story.long_term_outline, ''), E'\n') legacy
      where trim(legacy) <> '' and trim(legacy) = trim(lines.line)
    )
    and case when trim(line) ~ '^第[1-9][0-9]{0,8}章：'
      then substring(trim(line) from '^第([0-9]+)章：')::integer > v_saved_through else true end;
  end if;

  update public.stories set
    legacy_outline_backup = coalesce(legacy_outline_backup, nullif(v_outline_backup,'')),
    settings = (coalesce(settings, '{}'::jsonb) - 'serialState') ||
      jsonb_build_object('authorOutline', v_author_outline, 'authorOutlineSavedThrough', 0) ||
      case when v_state is null then '{}'::jsonb else jsonb_build_object('serialState', v_state) end,
    long_term_outline = v_recaps, last_memory_sequence = v_checkpoint,
    memory_rebuild_from = v_start, review_context_version = review_context_version + 1,
    is_public = false, updated_at = now()
  where id = p_story_id;
end $$;
revoke execute on function public.rebuild_retained_story_memory(uuid,integer) from public, anon, authenticated;

create function public.set_chapter_withdrawn(
  p_story_id uuid, p_segment_id uuid, p_withdrawn boolean, p_expected_version bigint, p_expected_content text
)
returns table(memory_revision bigint, latest_sequence integer, rebuild_from integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_segment public.story_segments%rowtype;
begin
  select * into v_story from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not owned' using errcode = '42501'; end if;
  select * into v_segment from public.story_segments where story_id = p_story_id and id = p_segment_id for update;
  if not found then raise exception 'chapter not found' using errcode = 'P0002'; end if;
  if p_withdrawn is null or p_expected_version is null or p_expected_version < 0
    or p_expected_content is distinct from v_segment.content then
    raise exception 'chapter changed' using errcode = 'P0001';
  end if;

  if v_segment.visibility_version = p_expected_version and (v_segment.withdrawn_at is not null) <> p_withdrawn then
    if exists (select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter'
        and status in ('reserved','running','refund_pending')
        and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null))
      or exists (select 1 from public.generation_batches where story_id = p_story_id
        and status in ('reserved','running') and created_at > now() - interval '10 minutes') then
      raise exception 'chapter generation already running' using errcode = 'P0001';
    end if;
    update public.story_segments set withdrawn_at = case when p_withdrawn then now() end,
      visibility_version = visibility_version + 1 where id = p_segment_id;
    update public.stories set chapter_visibility_revision = chapter_visibility_revision + 1 where id = p_story_id;
    perform public.rebuild_retained_story_memory(p_story_id, v_segment.sequence);
  elsif v_segment.visibility_version <> p_expected_version + 1 or (v_segment.withdrawn_at is not null) <> p_withdrawn then
    raise exception 'chapter changed' using errcode = 'P0001';
  end if;

  return query select s.chapter_visibility_revision,
    public.previous_retained_story_chapter(p_story_id, s.last_allocated_sequence + 1),
    s.memory_rebuild_from from public.stories s where s.id = p_story_id;
end $$;
revoke all on function public.set_chapter_withdrawn(uuid,uuid,boolean,bigint,text) from public, anon;
grant execute on function public.set_chapter_withdrawn(uuid,uuid,boolean,bigint,text) to authenticated;


-- Advance by retained chapter numbers so gaps have neither jobs nor snapshots.

create or replace function public.claim_memory_job()
returns setof public.memory_jobs language plpgsql security definer set search_path = '' as $$
declare picked uuid;
begin
  update public.memory_jobs
    set status=case when attempts>=5 then 'failed' else 'retry' end,
        locked_at=null,
        next_attempt_at=case when attempts>=5 then next_attempt_at else now() end,
        last_error=case when attempts>=5 then 'Memory update timed out after five attempts' else 'Memory update timed out' end,
        updated_at=now()
    where status='running' and locked_at < now()-interval '150 seconds';
  select j.id into picked from public.memory_jobs j
    where j.status in ('queued','retry') and j.next_attempt_at<=now() and j.attempts<5
      and j.sequence = (select public.next_retained_story_chapter(s.id, s.last_memory_sequence) from public.stories s where s.id=j.story_id)
      and not exists(select 1 from public.memory_jobs earlier where earlier.story_id=j.story_id and earlier.sequence<j.sequence and earlier.status<>'succeeded')
    order by j.created_at for update skip locked limit 1;
  if picked is null then return; end if;
  return query update public.memory_jobs set status='running',attempts=attempts+1,locked_at=now(),updated_at=now() where id=picked returning *;
end $$;

create or replace function public.wake_memory_worker_if_runnable()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.memory_jobs j
      join public.stories s on s.id = j.story_id
     where j.status in ('queued', 'retry')
       and j.next_attempt_at <= now()
       and j.attempts < 5
       and j.sequence = public.next_retained_story_chapter(s.id, s.last_memory_sequence)
       and not exists (
         select 1 from public.memory_jobs earlier
          where earlier.story_id = j.story_id
            and earlier.sequence < j.sequence
            and earlier.status <> 'succeeded'
       )
  ) then
    return public.invoke_memory_worker();
  end if;
  return null;
end $$;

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
    where id = p_segment_id and v_story.memory_rebuild_from is null;

  -- 5. Update story outline and sequence atomically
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

  if v_story.memory_rebuild_from is not null then
    raise exception 'chapter visibility memory rebuild pending' using errcode = 'P0001';
  end if;

  -- 2. Resolve the target chapter and require a job that can still be skipped.
  select sequence into v_segment_seq
    from public.story_segments
    where id = p_segment_id and story_id = p_story_id and withdrawn_at is null;

  if not found then
    raise exception 'segment % not found', p_segment_id using errcode = 'P0001';
  end if;

  -- Only the next unprocessed chapter may be skipped, so the serial state and
  -- paragraph fingerprints stay in step with last_memory_sequence.
  if v_segment_seq is distinct from public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) then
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
       and s.sequence >= v_segment_seq and s.withdrawn_at is null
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

-- New chapters use the allocation cursor. All retained chapters must have
-- finished memory processing before a write or a new plan can be committed.

create or replace function public.guard_reviewed_segment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_hash text;
  v_advanced boolean;
begin
  if new.withdrawn_at is not null or new.visibility_version <> 0 then
    raise exception 'invalid chapter visibility' using errcode = '22023';
  end if;
  if coalesce(auth.jwt()->>'role', '') <> 'authenticated' then return new; end if;
  select * into v_story from public.stories where id = new.story_id for update;
  if not found or v_story.user_id <> auth.uid() then
    raise exception 'story not owned' using errcode = '42501';
  end if;
  v_advanced := coalesce(v_story.settings->>'creationMode' = 'advanced', false);
  if new.content is null or char_length(new.content) < 10 or char_length(new.content) > 50000
     or new.sequence <> v_story.last_allocated_sequence + 1
     or v_story.memory_rebuild_from is not null
     or public.next_retained_story_chapter(new.story_id, v_story.last_memory_sequence) is not null
     or v_story.settings->'serialState'->>'lastReviewedChapter' is distinct from v_story.last_memory_sequence::text
     or jsonb_typeof(v_story.settings->'serialState'->'chapterPlans') is distinct from 'array' then
    raise exception 'chapter continuity context is not ready' using errcode = 'P0001';
  end if;
  if not v_advanced and (
     v_story.settings->'serialState'->'localArc'->>'dueChapter' is distinct from '5'
     or (v_story.last_memory_sequence = 0 and v_story.settings->'serialState'->'localArc'->'resolvedBy' is not null)
     or not exists (select 1 from jsonb_array_elements(v_story.settings->'serialState'->'chapterPlans') plan where plan->>'chapter' = new.sequence::text)) then
    raise exception 'chapter continuity context is not ready' using errcode = 'P0001';
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new.content, 'UTF8')), 'hex');
  if new.review_status not in ('passed', 'skipped') or not exists (
    select 1 from public.story_review_receipts receipt
    where receipt.story_id = new.story_id and receipt.user_id = v_story.user_id
      and receipt.sequence = new.sequence and receipt.content_hash = v_hash
      and receipt.chapter_id = new.id and receipt.decision = new.review_status
      and receipt.instruction_input = public.chapter_instruction_input(new.prompt_used, new.prompt_request_ids, new.instruction_state)
      and receipt.reviewed_memory_sequence = v_story.last_memory_sequence
      and receipt.context_version = v_story.review_context_version
      and receipt.created_at > now() - interval '1 hour'
  ) then
    raise exception 'chapter review receipt required' using errcode = 'P0001';
  end if;
  return new;
end
$$;

create or replace function public.persist_story_chapter_plan(
  p_story_id uuid,
  p_user_id uuid,
  p_chapter integer,
  p_expected_state jsonb,
  p_plan jsonb
)
returns table(status text, serial_state jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_state jsonb;
  v_plans jsonb;
  v_next jsonb;
begin
  if p_chapter < 1 or p_expected_state is null or p_plan is null then
    raise exception 'invalid chapter plan request' using errcode = '22023';
  end if;
  if p_plan->>'chapter' is distinct from p_chapter::text
     or jsonb_typeof(p_plan->'objective') is distinct from 'string'
     or char_length(trim(p_plan->>'objective')) not between 5 and 300 then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if jsonb_typeof(p_plan->'beats') is distinct from 'array'
     or jsonb_typeof(p_plan->'requiredPayoffs') is distinct from 'array' then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if jsonb_array_length(p_plan->'beats') not between 2 and 5
     or jsonb_array_length(p_plan->'requiredPayoffs') > 6 then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_plan->'beats') beat
     where jsonb_typeof(beat) <> 'string' or char_length(trim(beat #>> '{}')) not between 3 and 200
  ) or exists (
    select 1 from jsonb_array_elements(p_plan->'requiredPayoffs') payoff
     where jsonb_typeof(payoff) <> 'string' or char_length(trim(payoff #>> '{}')) not between 2 and 200
  ) then
    raise exception 'invalid chapter plan entries' using errcode = '22023';
  end if;

  select * into v_story from public.stories where id = p_story_id and user_id = p_user_id for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if v_story.memory_rebuild_from is not null or v_story.last_allocated_sequence <> p_chapter - 1
     or public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) is not null then
    return query select 'memory_pending'::text, v_story.settings->'serialState';
    return;
  end if;
  v_state := v_story.settings->'serialState';
  if v_state is null or jsonb_typeof(v_state) <> 'object' then
    return query select 'missing_state'::text, null::jsonb;
    return;
  end if;
  v_plans := v_state->'chapterPlans';
  if jsonb_typeof(v_plans) <> 'array' then
    return query select 'missing_state'::text, v_state;
    return;
  end if;
  if exists (select 1 from jsonb_array_elements(v_plans) plan where plan->>'chapter' = p_chapter::text) then
    return query select 'exists'::text, v_state;
    return;
  end if;
  if v_state <> p_expected_state then
    return query select 'stale'::text, v_state;
    return;
  end if;

  v_next := v_state || jsonb_build_object('chapterPlans', v_plans || jsonb_build_array(jsonb_build_object(
    'chapter', p_chapter,
    'objective', trim(p_plan->>'objective'),
    'beats', p_plan->'beats',
    'requiredPayoffs', p_plan->'requiredPayoffs'
  )));
  update public.stories
     set settings = jsonb_set(v_story.settings, '{serialState}', v_next, true), updated_at = now()
   where id = p_story_id;
  return query select 'stored'::text, v_next;
end $$;

create or replace function public.replace_story_chapter_plan(
  p_story_id uuid,
  p_user_id uuid,
  p_chapter integer,
  p_expected_state jsonb,
  p_plan jsonb
)
returns table(status text, serial_state jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_state jsonb;
  v_plans jsonb;
  v_filtered jsonb;
  v_next jsonb;
begin
  if p_chapter is null or p_chapter < 1 or p_expected_state is null or p_plan is null then
    raise exception 'invalid chapter plan request' using errcode = '22023';
  end if;
  if p_plan->>'chapter' is distinct from p_chapter::text
     or jsonb_typeof(p_plan->'objective') is distinct from 'string'
     or char_length(trim(p_plan->>'objective')) not between 5 and 300 then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if jsonb_typeof(p_plan->'beats') is distinct from 'array'
     or jsonb_typeof(p_plan->'requiredPayoffs') is distinct from 'array' then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if jsonb_array_length(p_plan->'beats') not between 2 and 5
     or jsonb_array_length(p_plan->'requiredPayoffs') > 6 then
    raise exception 'invalid chapter plan shape' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_plan->'beats') beat
     where jsonb_typeof(beat) <> 'string' or char_length(trim(beat #>> '{}')) not between 3 and 200
  ) or exists (
    select 1 from jsonb_array_elements(p_plan->'requiredPayoffs') payoff
     where jsonb_typeof(payoff) <> 'string' or char_length(trim(payoff #>> '{}')) not between 2 and 200
  ) then
    raise exception 'invalid chapter plan entries' using errcode = '22023';
  end if;

  select * into v_story from public.stories where id = p_story_id and user_id = p_user_id for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if v_story.memory_rebuild_from is not null or v_story.last_allocated_sequence <> p_chapter - 1
     or public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) is not null then
    return query select 'memory_pending'::text, v_story.settings->'serialState';
    return;
  end if;
  v_state := v_story.settings->'serialState';
  if v_state is null or jsonb_typeof(v_state) <> 'object' then
    return query select 'missing_state'::text, null::jsonb;
    return;
  end if;
  v_plans := v_state->'chapterPlans';
  if jsonb_typeof(v_plans) <> 'array' then
    return query select 'missing_state'::text, v_state;
    return;
  end if;

  if v_state <> p_expected_state then
    return query select 'stale'::text, v_state;
    return;
  end if;

  select coalesce(jsonb_agg(plan order by ord), '[]'::jsonb)
    into v_filtered
    from jsonb_array_elements(v_plans) with ordinality as rows(plan, ord)
   where plan->>'chapter' is distinct from p_chapter::text;

  v_next := v_state || jsonb_build_object('chapterPlans', v_filtered || jsonb_build_array(jsonb_build_object(
    'chapter', p_chapter,
    'objective', trim(p_plan->>'objective'),
    'beats', p_plan->'beats',
    'requiredPayoffs', p_plan->'requiredPayoffs'
  )));
  update public.stories
     set settings = jsonb_set(v_story.settings, '{serialState}', v_next, true), updated_at = now()
   where id = p_story_id;
  return query select 'stored'::text, v_next;
end $$;

create or replace function public.clear_story_chapter_plan(
  p_story_id uuid,
  p_chapter integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_story public.stories%rowtype;
  v_state jsonb;
  v_plans jsonb;
  v_filtered jsonb;
  v_next jsonb;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_story_id is null or p_chapter is null or p_chapter < 1 then
    raise exception 'invalid chapter plan request' using errcode = '22023';
  end if;

  select * into v_story from public.stories where id = p_story_id and user_id = v_uid for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if v_story.memory_rebuild_from is not null or v_story.last_allocated_sequence <> p_chapter - 1
     or public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) is not null then
    raise exception 'cannot clear committed chapter plan' using errcode = 'P0001';
  end if;

  v_state := v_story.settings->'serialState';
  if v_state is null or jsonb_typeof(v_state) <> 'object' then
    return v_state;
  end if;
  v_plans := v_state->'chapterPlans';
  if jsonb_typeof(v_plans) <> 'array' then
    return v_state;
  end if;

  select coalesce(jsonb_agg(plan order by ord), '[]'::jsonb)
    into v_filtered
    from jsonb_array_elements(v_plans) with ordinality as rows(plan, ord)
   where plan->>'chapter' is distinct from p_chapter::text;

  if v_filtered = v_plans then
    return v_state;
  end if;

  v_next := v_state || jsonb_build_object('chapterPlans', v_filtered);
  update public.stories
     set settings = jsonb_set(v_story.settings, '{serialState}', v_next, true), updated_at = now()
   where id = p_story_id;
  return v_next;
end $$;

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
    select max(sequence) into v_last_chapter from public.story_segments where story_id = new.id and withdrawn_at is null;
    v_state := new.settings->'serialState';
    if new.memory_rebuild_from is not null or v_last_chapter is null or new.last_memory_sequence is distinct from v_last_chapter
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

create or replace function public.reserve_chapter_generation(p_request_id uuid, p_story_id uuid, uid uuid, p_max_duration integer)
returns table(request_id uuid, request_status text, remaining_credits integer)
language plpgsql set search_path = '' as $$
declare existing public.generation_requests%rowtype; balance integer;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  perform 1 from public.stories where id = p_story_id and user_id = uid for no key update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  if exists (select 1 from public.generation_pre_reservation_cancellations c where c.request_id = p_request_id
      and c.story_id = p_story_id and c.user_id = uid and c.requested_at > now() - interval '14 days') then
    raise exception 'generation cancelled' using errcode = 'P0001';
  end if;
  if exists(select 1 from public.stories where id = p_story_id and memory_rebuild_from is not null) then
    raise exception 'chapter visibility memory rebuild pending' using errcode = 'P0001';
  end if;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then
    raise exception 'adult terms acceptance required' using errcode = '42501';
  end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter'
      and status in ('reserved','running','refund_pending') and id <> p_request_id
      and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null))
    or exists(select 1 from public.generation_batches where story_id = p_story_id and status in ('reserved','running')
      and created_at > now() - interval '10 minutes') then
    raise exception 'chapter generation already running' using errcode = 'P0001';
  end if;

  select * into existing from public.generation_requests where id = p_request_id;
  if found and (existing.user_id is distinct from uid or existing.story_id is distinct from p_story_id or existing.kind <> 'chapter') then
    raise exception 'request id conflict';
  end if;
  select credits into balance from public.user_balances where user_id = uid for update;
  if not found then raise exception 'account wallet is not initialized' using errcode = 'P0002'; end if;
  if existing.id is not null then
    return query select existing.id, existing.status, balance;
    return;
  end if;
  if balance < 1 then raise exception 'insufficient credits' using errcode = 'P0001'; end if;
  insert into public.generation_requests(id, user_id, story_id, kind, status, started_at, cancel_after_seconds)
    values (p_request_id, uid, p_story_id, 'chapter',
      case when p_max_duration is null then 'reserved' else 'running' end,
      case when p_max_duration is not null then clock_timestamp() end, p_max_duration);
  update public.user_balances set credits = credits - 1, total_consumed = total_consumed + 1, updated_at = now()
    where user_id = uid returning credits into balance;
  insert into public.credit_transactions(user_id, amount, source, request_id) values (uid, -1, 'generation_reserve', p_request_id);
  return query select p_request_id, case when p_max_duration is null then 'reserved' else 'claimed' end, balance;
end $$;

create or replace function public.reserve_generation_batch(p_batch_id uuid, p_story_id uuid, p_psychology_id uuid, p_action_id uuid, p_plot_id uuid)
returns table(batch_id uuid, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); balance integer; existing public.generation_batches%rowtype;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = uid) then raise exception 'story not found' using errcode = '42501'; end if;
  if cardinality(array[p_psychology_id,p_action_id,p_plot_id]) <> cardinality(array(select distinct x from unnest(array[p_psychology_id,p_action_id,p_plot_id]) x)) then raise exception 'child request ids must be unique'; end if;
  perform 1 from public.stories where id = p_story_id and memory_rebuild_from is null for no key update;
  if not found then raise exception 'chapter visibility memory rebuild pending' using errcode = 'P0001'; end if;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then raise exception 'adult terms acceptance required' using errcode = '42501'; end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter' and status in ('reserved','running','refund_pending') and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null)) then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
  if exists(select 1 from public.generation_batches where story_id = p_story_id and status in ('reserved','running') and created_at > now() - interval '10 minutes' and id <> p_batch_id) then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
  select credits into balance from public.user_balances where user_id = uid for update;
  if not found then raise exception 'account wallet is not initialized' using errcode = 'P0002'; end if;
  select * into existing from public.generation_batches where id = p_batch_id;
  if found then
    if existing.user_id <> uid or existing.story_id <> p_story_id
      or not exists(select 1 from public.generation_requests child where child.id=p_psychology_id and child.batch_id=p_batch_id and child.kind='psychology')
      or not exists(select 1 from public.generation_requests child where child.id=p_action_id and child.batch_id=p_batch_id and child.kind='action')
      or not exists(select 1 from public.generation_requests child where child.id=p_plot_id and child.batch_id=p_batch_id and child.kind='plot')
      then raise exception 'batch id conflict'; end if;
    return query select existing.id, balance; return;
  end if;
  if balance < 3 then raise exception 'insufficient credits' using errcode = 'P0001'; end if;
  insert into public.generation_batches(id,user_id,story_id) values (p_batch_id,uid,p_story_id);
  insert into public.generation_requests(id,user_id,story_id,batch_id,kind) values
    (p_psychology_id,uid,p_story_id,p_batch_id,'psychology'),(p_action_id,uid,p_story_id,p_batch_id,'action'),(p_plot_id,uid,p_story_id,p_batch_id,'plot');
  update public.user_balances set credits=credits-3,total_consumed=total_consumed+3,updated_at=now() where user_id=uid returning credits into balance;
  insert into public.credit_transactions(user_id,amount,source,request_id) values
    (uid,-1,'generation_reserve',p_psychology_id),(uid,-1,'generation_reserve',p_action_id),(uid,-1,'generation_reserve',p_plot_id);
  return query select p_batch_id,balance;
end $$;

create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text,
  p_selection_prefix text, p_selection_suffix text, p_expected_instruction_state jsonb, p_instruction_state jsonb
)
returns table(segment_id uuid, updated_content text, segment_sequence integer, review_status text)
language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_content text;
  v_sequence integer;
  v_previous_sequence integer;
  v_prompt text;
  v_requests uuid[];
  v_state jsonb;
  v_next_state jsonb;
  v_review_status text := 'unverified';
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
  select s.content, s.sequence, s.prompt_used, s.prompt_request_ids, s.instruction_state into v_content, v_sequence, v_prompt, v_requests, v_state from public.story_segments s
    where s.id = p_segment_id and s.story_id = p_story_id and s.withdrawn_at is null for update;
  if not found then raise exception 'chapter not found' using errcode = 'P0002'; end if;
  if v_content <> p_expected_content then raise exception 'chapter changed' using errcode = 'P0001'; end if;
  if p_expected_instruction_state is not null and p_expected_instruction_state <> v_state then
    raise exception 'chapter changed' using errcode = 'P0001';
  end if;
  v_next_state := coalesce(p_instruction_state, v_state);
  -- Older callers have no offset mapping when they replace text.
  if p_instruction_state is null and v_content <> v_new_content then
    v_next_state := public.unlocated_chapter_instruction_ranges(v_state);
  end if;
  v_previous_sequence := public.previous_retained_story_chapter(p_story_id, v_sequence);
  select state into v_snapshot from public.serial_state_snapshots
    where story_id = p_story_id and chapter = v_previous_sequence;
  if v_snapshot is null and not (v_story.chapter_visibility_revision > 0 and v_previous_sequence = 0) then raise exception 'previous memory snapshot missing' using errcode = 'P0001'; end if;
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
  else
    select case receipt.decision when 'passed' then 'passed' else 'unverified' end into v_review_status
    from public.story_review_receipts receipt
    where story_id = p_story_id and user_id = auth.uid() and sequence = v_sequence
      and content_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_new_content, 'UTF8')), 'hex')
      and reviewed_memory_sequence = v_previous_sequence
      and receipt.context_version = v_story.review_context_version
      and chapter_id = p_segment_id and decision in ('passed', 'adopted')
      and instruction_input = public.chapter_instruction_input(v_prompt, v_requests, v_next_state)
      and created_at > now() - interval '1 hour'
      order by (receipt.decision = 'passed') desc limit 1;
    if not found then raise exception 'review required' using errcode = 'P0001'; end if;
  end if;
  -- Only earlier chapters can supply the snapshot we are restoring. Jobs
  -- for this chapter and later are reset by the upsert below. Both this
  -- transaction and the guarded worker commit lock the story first, and
  -- the reset clears the claim timestamp required by the worker commit.
  if v_story.chapter_visibility_revision = 0 and exists (select 1 from public.memory_jobs
    where story_id = p_story_id and sequence < v_sequence and status = 'running'
  ) then
    raise exception 'memory update in progress' using errcode = 'P0001';
  end if;
  -- Keep summaries before the edited chapter; summaries from this chapter onward are stale.
  v_outline_cut := strpos(coalesce(v_story.long_term_outline, ''), E'\n第' || v_sequence::text || '章：');
  return query update public.story_segments s set content = v_new_content, instruction_state = v_next_state, review_status = v_review_status
    where s.id = p_segment_id and s.story_id = p_story_id
    returning s.id, s.content, s.sequence, s.review_status;
  if v_story.chapter_visibility_revision > 0 then
    perform public.rebuild_retained_story_memory(p_story_id, v_sequence);
    return;
  end if;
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
    last_memory_sequence = v_previous_sequence,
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

create or replace function public.claim_plot_suggestion(p_segment_id uuid,p_user_id uuid,p_retry_failed boolean default false)
returns table(state text, token uuid, suggestions jsonb)
language plpgsql security definer set search_path = '' as $$
declare current public.plot_suggestions%rowtype; v_token uuid;
begin
  perform 1 from public.stories story
    where story.user_id = p_user_id and story.memory_rebuild_from is null
      and story.id = (select segment.story_id from public.story_segments segment where segment.id = p_segment_id)
    for update;
  if not found or not exists (
    select 1 from public.story_segments where id = p_segment_id and withdrawn_at is null
  ) then raise exception 'segment unavailable' using errcode = '42501'; end if;
  v_token := gen_random_uuid();
  insert into public.plot_suggestions(segment_id,user_id,suggestions,status,claimed_at,claim_token)
    values(p_segment_id,p_user_id,'[]'::jsonb,'generating',now(),v_token)
    on conflict (segment_id) do nothing;
  if found then return query select 'claimed'::text,v_token,'[]'::jsonb; return; end if;
  select * into current from public.plot_suggestions where segment_id=p_segment_id for update;
  if current.user_id<>p_user_id then raise exception 'suggestion owner mismatch' using errcode='42501'; end if;
  if current.status='complete' then return query select 'complete'::text,null::uuid,current.suggestions; return; end if;
  if current.status='failed' and not p_retry_failed then return query select 'failed'::text,null::uuid,'[]'::jsonb; return; end if;
  if current.status='failed' or current.claimed_at is null or current.claimed_at < now()-interval '75 seconds' then
    update public.plot_suggestions set status='generating',suggestions='[]'::jsonb,claimed_at=now(),claim_token=v_token
      where segment_id=p_segment_id;
    return query select 'claimed'::text,v_token,'[]'::jsonb; return;
  end if;
  return query select 'generating'::text,null::uuid,'[]'::jsonb;
end $$;

notify pgrst, 'reload schema';
