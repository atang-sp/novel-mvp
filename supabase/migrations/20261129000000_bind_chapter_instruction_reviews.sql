-- Version instruction metadata alongside existing chapter prose and prompt snapshots.
alter table public.generation_prompt_snapshots
  add column chapter_instruction text,
  add column scope_start integer check (scope_start between 0 and 50000),
  add column scope_end integer check (scope_end between scope_start and 50000),
  add column stage_offset integer check (stage_offset between 0 and 50000);
alter table public.story_drafts add column instruction_state jsonb not null default '{}' check (jsonb_typeof(instruction_state) = 'object');
alter table public.story_segments add column instruction_state jsonb not null default '{}' check (jsonb_typeof(instruction_state) = 'object'),
  add column review_status text not null default 'unverified' check (review_status in ('passed', 'skipped', 'unverified'));
alter table public.story_segment_versions add column instruction_state jsonb not null default '{}',
  add column review_status text not null default 'unverified';

-- The cache key hashes a single author source and the extraction contract version.
create table public.author_requirement_extractions (
  source_version text primary key check (source_version ~ '^[a-f0-9]{64}$'),
  requirements jsonb not null check (jsonb_typeof(requirements) = 'array')
);
alter table public.author_requirement_extractions enable row level security;
revoke all on public.author_requirement_extractions from public, anon, authenticated;
grant select, insert on public.author_requirement_extractions to service_role;

delete from public.story_review_receipts;
drop function public.issue_story_review_receipt(uuid,uuid,integer,text,integer,bigint);
alter table public.story_review_receipts drop constraint story_review_receipts_pkey,
  add column chapter_id uuid not null,
  add column context_version bigint not null,
  add column instruction_input jsonb not null,
  add column instruction_version text not null check (instruction_version ~ '^[a-f0-9]{64}$'),
  add column decision text not null check (decision in ('passed', 'skipped', 'adopted')),
  add column receipt_id bigint generated always as identity primary key;
create index story_review_receipts_chapter on public.story_review_receipts (story_id, chapter_id, sequence, content_hash, decision);

create function public.issue_story_review_receipt(
  p_story_id uuid, p_user_id uuid, p_sequence integer, p_content_hash text,
  p_reviewed_memory_sequence integer, p_context_version bigint,
  p_chapter_id uuid, p_instruction_input jsonb, p_instruction_version text, p_decision text
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.stories where id = p_story_id and user_id = p_user_id
    and review_context_version = p_context_version for update;
  if not found then return false; end if;
  delete from public.story_review_receipts where story_id = p_story_id and created_at <= now() - interval '1 hour';
  insert into public.story_review_receipts(story_id, user_id, sequence, content_hash, reviewed_memory_sequence,
    chapter_id, context_version, instruction_input, instruction_version, decision)
    values(p_story_id, p_user_id, p_sequence, p_content_hash, p_reviewed_memory_sequence,
      p_chapter_id, p_context_version, p_instruction_input, p_instruction_version, p_decision);
  return true;
end $$;
revoke all on function public.issue_story_review_receipt(uuid,uuid,integer,text,integer,bigint,uuid,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.issue_story_review_receipt(uuid,uuid,integer,text,integer,bigint,uuid,jsonb,text,text) to service_role;

create function public.chapter_instruction_input(p_prompt text, p_request_ids uuid[], p_state jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('prompt', coalesce(p_prompt, ''), 'requestIds', to_jsonb(p_request_ids), 'state', p_state)
$$;

create or replace function public.record_generation_prompt_snapshot(p_snapshot jsonb, p_previous_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  snapshot public.generation_prompt_snapshots%rowtype;
  previous public.generation_prompt_snapshots%rowtype;
begin
  snapshot := jsonb_populate_record(null::public.generation_prompt_snapshots, p_snapshot);
  if not exists (
    select 1 from public.generation_requests r where r.id = snapshot.request_id
      and r.story_id = snapshot.story_id and r.status = 'running'
      and r.kind = coalesce(snapshot.variant, 'chapter')
  ) then
    raise exception 'invalid generation request' using errcode = '23514';
  end if;
  if p_previous_request_id is not null then
    select * into strict previous from public.generation_prompt_snapshots s where s.request_id = p_previous_request_id
      and s.story_id = snapshot.story_id and s.draft_id = snapshot.draft_id and s.sequence = snapshot.sequence;
    if snapshot.mode in ('stage', 'stage_continuation') and previous.chapter_instruction is not null
       and snapshot.chapter_instruction is distinct from previous.chapter_instruction then
      raise exception 'stage chapter instruction changed' using errcode = '23514';
    end if;
    if snapshot.mode = 'continuation' then
      snapshot.author_instruction := previous.author_instruction;
      snapshot.is_default := previous.is_default;
    end if;
  end if;
  insert into public.generation_prompt_snapshots (
    request_id, story_id, draft_id, sequence, mode, stage, variant, model, author_instruction,
    is_default, supplemental_instruction, history_incomplete, system_prompt, system_version, generation_prompt, chapter_instruction, scope_start, stage_offset
  ) values (
    snapshot.request_id, snapshot.story_id, snapshot.draft_id, snapshot.sequence, snapshot.mode, snapshot.stage,
    snapshot.variant, snapshot.model, snapshot.author_instruction, snapshot.is_default, snapshot.supplemental_instruction,
    snapshot.history_incomplete, snapshot.system_prompt, snapshot.system_version, snapshot.generation_prompt, snapshot.chapter_instruction, snapshot.scope_start, snapshot.stage_offset
  );
end $$;

-- Only the generation service can close the original UTF-16 extent of a stream.
create function public.finalize_generation_prompt_scope(p_request_id uuid, p_scope_end integer)
returns void language sql security definer set search_path = '' as $$
  update public.generation_prompt_snapshots
  set scope_end = p_scope_end
  where request_id = p_request_id and scope_end is null and scope_start < p_scope_end
    and p_scope_end <= 50000
$$;
revoke all on function public.finalize_generation_prompt_scope(uuid,integer) from public, anon, authenticated;
grant execute on function public.finalize_generation_prompt_scope(uuid,integer) to service_role;

create function public.unlocated_chapter_instruction_ranges(p_state jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_state jsonb := p_state - 'stage';
begin
  if jsonb_typeof(p_state->'ranges') = 'object' then
    v_state := jsonb_set(v_state, '{ranges}', coalesce((
      select jsonb_object_agg(key, 'null'::jsonb) from jsonb_object_keys(p_state->'ranges') key
    ), '{}'::jsonb));
  end if;
  if jsonb_typeof(p_state->'revisions') = 'array' then
    v_state := jsonb_set(v_state, '{revisions}', coalesce((
      select jsonb_agg(case when item->>'range' = 'chapter' then item else jsonb_set(item, '{range}', 'null') end order by ord)
      from jsonb_array_elements(p_state->'revisions') with ordinality as rows(item, ord)
    ), '[]'::jsonb));
  end if;
  return v_state;
end $$;

create function public.save_story_draft(
  p_story_id uuid, p_id uuid, p_sequence integer, p_prompt text, p_content text,
  p_device_id text, p_expected_revision bigint, p_prompt_request_ids uuid[], p_instruction_state jsonb
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz, prompt_request_ids uuid[], instruction_state jsonb)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current public.story_drafts%rowtype;
begin
  perform 1 from public.stories s where s.id = p_story_id and s.user_id = uid for update;
  if not found then
    raise exception 'story not found' using errcode = '42501';
  end if;
  select * into current from public.story_drafts d where d.story_id = p_story_id for update;
  if not found and p_expected_revision = 0 then
    insert into public.story_drafts(id, story_id, sequence, prompt, content, device_id, prompt_request_ids, instruction_state)
      values (p_id, p_story_id, p_sequence, left(p_prompt,4000), left(p_content,50000), p_device_id, coalesce(p_prompt_request_ids, '{}'), coalesce(p_instruction_state, '{}'))
      on conflict (story_id) do nothing returning * into current;
    if found then
      return query select true, false, current.id, current.sequence, current.prompt, current.content,
        current.revision, current.device_id, current.updated_at, current.prompt_request_ids, current.instruction_state;
      return;
    end if;
    select * into current from public.story_drafts d where d.story_id = p_story_id for update;
  end if;
  if not found or current.revision <> p_expected_revision or current.id <> p_id then
    return query select false, true, current.id, current.sequence, current.prompt, current.content,
      current.revision, current.device_id, current.updated_at, current.prompt_request_ids, current.instruction_state;
    return;
  end if;
  update public.story_drafts d set sequence = p_sequence, prompt = left(p_prompt,4000), content = left(p_content,50000),
    device_id = p_device_id, revision = d.revision + 1, updated_at = now(),
    instruction_state = coalesce(p_instruction_state, case when d.id = p_id and d.sequence = p_sequence then
      case when d.content = p_content then d.instruction_state
        else public.unlocated_chapter_instruction_ranges(d.instruction_state) end
      else '{}'::jsonb end),
    prompt_request_ids = coalesce(p_prompt_request_ids, case when d.sequence = p_sequence then d.prompt_request_ids else '{}' end)
    where d.story_id = p_story_id returning * into current;
  return query select true, false, current.id, current.sequence, current.prompt, current.content,
    current.revision, current.device_id, current.updated_at, current.prompt_request_ids, current.instruction_state;
end $$;

create function public.replace_conflicted_story_draft(
  p_story_id uuid, p_expected_cloud_id uuid, p_expected_revision bigint,
  p_id uuid, p_sequence integer, p_prompt text, p_content text, p_device_id text, p_prompt_request_ids uuid[], p_instruction_state jsonb
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz, prompt_request_ids uuid[], instruction_state jsonb)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current public.story_drafts%rowtype;
begin
  perform 1 from public.stories s where s.id = p_story_id and s.user_id = uid for update;
  if not found then
    raise exception 'story not found' using errcode = '42501';
  end if;
  if p_expected_cloud_id is null or p_expected_revision < 1 or p_id is null or p_sequence < 1 or
     p_prompt is null or char_length(p_prompt) > 4000 or p_content is null or char_length(p_content) > 50000 or
     p_device_id is null or char_length(p_device_id) not between 1 and 200 then
    raise exception 'invalid draft' using errcode = '22023';
  end if;
  select * into current from public.story_drafts d where d.story_id = p_story_id for update;
  if not found or current.id <> p_expected_cloud_id or current.revision <> p_expected_revision then
    return query select false, true, current.id, current.sequence, current.prompt, current.content,
      current.revision, current.device_id, current.updated_at, current.prompt_request_ids, current.instruction_state;
    return;
  end if;
  update public.story_drafts d set id = p_id, sequence = p_sequence, prompt = p_prompt, content = p_content,
    device_id = p_device_id, revision = d.revision + 1, updated_at = now(),
    instruction_state = coalesce(p_instruction_state, case when d.id = p_id and d.sequence = p_sequence then
      case when d.content = p_content then d.instruction_state
        else public.unlocated_chapter_instruction_ranges(d.instruction_state) end
      else '{}'::jsonb end),
    prompt_request_ids = coalesce(p_prompt_request_ids, case when d.id = p_id and d.sequence = p_sequence then d.prompt_request_ids else '{}' end)
    where d.story_id = p_story_id returning * into current;
  return query select true, false, current.id, current.sequence, current.prompt, current.content,
    current.revision, current.device_id, current.updated_at, current.prompt_request_ids, current.instruction_state;
end $$;

revoke all on function public.save_story_draft(uuid,uuid,integer,text,text,text,bigint,uuid[],jsonb) from public, anon;
revoke all on function public.replace_conflicted_story_draft(uuid,uuid,bigint,uuid,integer,text,text,text,uuid[],jsonb) from public, anon;
grant execute on function public.save_story_draft(uuid,uuid,integer,text,text,text,bigint,uuid[],jsonb) to authenticated;
grant execute on function public.replace_conflicted_story_draft(uuid,uuid,bigint,uuid,integer,text,text,text,uuid[],jsonb) to authenticated;


create or replace function public.save_story_draft(
  p_story_id uuid, p_id uuid, p_sequence integer, p_prompt text, p_content text,
  p_device_id text, p_expected_revision bigint, p_prompt_request_ids uuid[]
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz, prompt_request_ids uuid[])
language sql set search_path = '' as $$
  select d.saved, d.conflict, d.id, d.sequence, d.prompt, d.content, d.revision, d.device_id, d.updated_at, d.prompt_request_ids
  from public.save_story_draft(p_story_id, p_id, p_sequence, p_prompt, p_content, p_device_id, p_expected_revision, p_prompt_request_ids, null) d
$$;

create or replace function public.replace_conflicted_story_draft(
  p_story_id uuid, p_expected_cloud_id uuid, p_expected_revision bigint,
  p_id uuid, p_sequence integer, p_prompt text, p_content text, p_device_id text, p_prompt_request_ids uuid[]
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz, prompt_request_ids uuid[])
language sql set search_path = '' as $$
  select d.saved, d.conflict, d.id, d.sequence, d.prompt, d.content, d.revision, d.device_id, d.updated_at, d.prompt_request_ids
  from public.replace_conflicted_story_draft(p_story_id, p_expected_cloud_id, p_expected_revision, p_id, p_sequence, p_prompt, p_content, p_device_id, p_prompt_request_ids, null) d
$$;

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
  if coalesce(auth.jwt()->>'role', '') <> 'authenticated' then return new; end if;
  select * into v_story from public.stories where id = new.story_id for update;
  if not found or v_story.user_id <> auth.uid() then
    raise exception 'story not owned' using errcode = '42501';
  end if;
  v_advanced := coalesce(v_story.settings->>'creationMode' = 'advanced', false);
  if new.content is null or char_length(new.content) < 10 or char_length(new.content) > 50000
     or new.sequence <> v_story.last_memory_sequence + 1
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
    where s.id = p_segment_id and s.story_id = p_story_id for update;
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
  else
    select case receipt.decision when 'passed' then 'passed' else 'unverified' end into v_review_status
    from public.story_review_receipts receipt
    where story_id = p_story_id and user_id = auth.uid() and sequence = v_sequence
      and content_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_new_content, 'UTF8')), 'hex')
      and reviewed_memory_sequence = v_sequence - 1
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
  if exists (select 1 from public.memory_jobs
    where story_id = p_story_id and sequence < v_sequence and status = 'running'
  ) then
    raise exception 'memory update in progress' using errcode = 'P0001';
  end if;
  -- Keep summaries before the edited chapter; summaries from this chapter onward are stale.
  v_outline_cut := strpos(coalesce(v_story.long_term_outline, ''), E'\n第' || v_sequence::text || '章：');
  return query update public.story_segments s set content = v_new_content, instruction_state = v_next_state, review_status = v_review_status
    where s.id = p_segment_id and s.story_id = p_story_id
    returning s.id, s.content, s.sequence, s.review_status;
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
revoke all on function public.replace_story_segment(uuid,uuid,text,text,text,text,jsonb,jsonb) from public, anon;
grant execute on function public.replace_story_segment(uuid,uuid,text,text,text,text,jsonb,jsonb) to authenticated;

create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text,
  p_selection_prefix text, p_selection_suffix text
)
returns table(segment_id uuid, updated_content text, segment_sequence integer)
language sql security definer set search_path = '' as $$
  select r.segment_id, r.updated_content, r.segment_sequence from public.replace_story_segment(p_story_id, p_segment_id, p_expected_content, p_new_content,
    p_selection_prefix, p_selection_suffix, null, null) r
$$;

-- The draft revision check and the same authenticated insert guards run in
-- one transaction. Both cloud draft writes acquire the story lock first.
create function public.commit_reviewed_story_segment(
  p_story_id uuid, p_id uuid, p_sequence integer, p_content text, p_prompt text,
  p_request_ids uuid[], p_instruction_state jsonb, p_review_status text, p_model text, p_cloud_revision bigint
)
returns table(id uuid, sequence integer, content text, review_status text)
language plpgsql security definer set search_path = '' as $$
declare v_draft public.story_drafts%rowtype;
begin
  perform 1 from public.stories as story where story.id = p_story_id and story.user_id = auth.uid() for update;
  if not found then raise exception 'story not owned' using errcode = '42501'; end if;
  select * into v_draft from public.story_drafts draft where draft.story_id = p_story_id for update;
  if (found and (v_draft.id <> p_id or v_draft.sequence <> p_sequence or v_draft.revision is distinct from p_cloud_revision))
    or (not found and p_cloud_revision is distinct from 0) then
    raise exception 'cloud draft changed' using errcode = 'P0001';
  end if;
  return query insert into public.story_segments as segment
    (story_id, id, sequence, content, prompt_used, prompt_request_ids, instruction_state, review_status, model)
    values(p_story_id, p_id, p_sequence, p_content, p_prompt, p_request_ids, p_instruction_state, p_review_status, p_model)
    returning segment.id, segment.sequence, segment.content, segment.review_status;
end $$;
revoke all on function public.commit_reviewed_story_segment(uuid,uuid,integer,text,text,uuid[],jsonb,text,text,bigint) from public, anon;
grant execute on function public.commit_reviewed_story_segment(uuid,uuid,integer,text,text,uuid[],jsonb,text,text,bigint) to authenticated;

create or replace function public.archive_story_segment_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.content is distinct from new.content or old.instruction_state is distinct from new.instruction_state then
    insert into public.story_segment_versions(story_id, segment_id, sequence, content, instruction_state, review_status)
      values (old.story_id, old.id, old.sequence, old.content, old.instruction_state, old.review_status);
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
