create table public.story_refill_drafts (
  story_id uuid not null references public.stories(id) on delete cascade,
  segment_id uuid not null references public.story_segments(id) on delete cascade,
  visibility_version bigint not null check (visibility_version > 0),
  id uuid not null unique,
  sequence integer not null,
  prompt text not null,
  content text not null,
  revision bigint not null default 1,
  device_id text not null,
  updated_at timestamptz not null default now(),
  prompt_request_ids uuid[] not null,
  instruction_state jsonb not null,
  plan jsonb,
  plan_version uuid,
  plan_context_version bigint,
  primary key (story_id, segment_id, visibility_version)
);

create table public.story_refill_commits (
  story_id uuid not null references public.stories(id) on delete cascade,
  segment_id uuid not null references public.story_segments(id) on delete cascade,
  visibility_version bigint not null,
  draft_id uuid not null,
  draft_revision bigint not null,
  result jsonb not null,
  instruction_input jsonb not null,
  primary key (story_id, segment_id, visibility_version)
);

alter table public.story_draft_conflicts
  add column refill_segment_id uuid references public.story_segments(id) on delete cascade,
  add column refill_visibility_version bigint;
grant select (refill_segment_id, refill_visibility_version) on public.story_draft_conflicts to authenticated;

alter table public.story_refill_drafts enable row level security;
alter table public.story_refill_commits enable row level security;
revoke all on public.story_refill_drafts, public.story_refill_commits from public, anon, authenticated;
grant select on public.story_refill_drafts to authenticated, service_role;
create policy refill_drafts_owner_select on public.story_refill_drafts for select to authenticated
  using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));

create function public.get_story_refill_target(p_story_id uuid, p_segment_id uuid, p_visibility_version bigint)
returns table(sequence integer, active boolean)
language sql stable security definer set search_path = '' as $$
  select c.sequence, c.withdrawn_at is not null and c.visibility_version = p_visibility_version
  from public.story_segments c join public.stories s on s.id = c.story_id
  where s.id = p_story_id and s.user_id = auth.uid() and c.id = p_segment_id
    and p_visibility_version > 0 and p_visibility_version <= c.visibility_version;
$$;
revoke all on function public.get_story_refill_target(uuid,uuid,bigint) from public, anon;
grant execute on function public.get_story_refill_target(uuid,uuid,bigint) to authenticated;

-- Every draft mutation shares the story lock with restore, plan changes and commit.
create function public.mutate_story_refill_draft(
  p_story_id uuid, p_segment_id uuid, p_visibility_version bigint,
  p_action text, p_expected_id uuid, p_expected_revision bigint,
  p_local jsonb default null, p_operation_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_target public.story_segments%rowtype;
  v_cloud public.story_refill_drafts%rowtype;
  v_prior public.story_draft_conflicts%rowtype;
  v_local jsonb;
  v_before jsonb;
  v_after jsonb;
  v_id uuid := (p_local->>'id')::uuid;
  v_requests uuid[];
begin
  perform 1 from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not owned' using errcode = '42501'; end if;
  select * into v_target from public.story_segments where id = p_segment_id and story_id = p_story_id;
  if not found or v_target.withdrawn_at is null or v_target.visibility_version is distinct from p_visibility_version then
    raise exception 'refill target changed' using errcode = 'P0001';
  end if;
  if p_action is null or p_action not in ('save','replace','delete','local','cloud','clear')
    or p_expected_id is null or p_expected_revision is null or p_expected_revision < 0
    or (p_expected_revision = 0 and p_action <> 'save')
    or (p_action in ('local','cloud','clear') and p_operation_id is null) then
    raise exception 'invalid draft mutation' using errcode = '22023';
  end if;

  if p_action <> 'delete' then
    if v_id is null or (p_action = 'save' and v_id <> p_expected_id)
      or jsonb_typeof(p_local->'prompt') is distinct from 'string' or char_length(p_local->>'prompt') > 4000
      or jsonb_typeof(p_local->'content') is distinct from 'string' or char_length(p_local->>'content') > 50000
      or jsonb_typeof(p_local->'device_id') is distinct from 'string' or char_length(p_local->>'device_id') not between 1 and 200
      or jsonb_typeof(p_local->'instruction_state') is distinct from 'object'
      or jsonb_typeof(p_local->'prompt_request_ids') is distinct from 'array' then
      raise exception 'invalid refill draft' using errcode = '22023';
    end if;
    v_requests := array(select item::uuid from jsonb_array_elements_text(p_local->'prompt_request_ids') item);
    if cardinality(v_requests) <> (
      select count(distinct g.request_id) from public.generation_prompt_snapshots g where g.request_id = any(v_requests)
        and g.story_id = p_story_id and g.sequence = v_target.sequence and g.draft_id = v_id
    ) then raise exception 'invalid refill prompt history' using errcode = '22023'; end if;
    v_local := jsonb_build_object('id', v_id, 'sequence', v_target.sequence, 'prompt', p_local->>'prompt',
      'content', p_local->>'content', 'device_id', p_local->>'device_id', 'prompt_request_ids', v_requests,
      'instruction_state', p_local->'instruction_state', 'revision', coalesce((p_local->>'revision')::bigint, 0));
  end if;

  select * into v_cloud from public.story_refill_drafts
  where story_id = p_story_id and segment_id = p_segment_id and visibility_version = p_visibility_version;
  if v_cloud.id is not null then
    v_before := to_jsonb(v_cloud) - array['story_id','segment_id','visibility_version','plan','plan_version','plan_context_version'];
  end if;
  if p_operation_id is not null then
    select * into v_prior from public.story_draft_conflicts where id = p_operation_id and story_id = p_story_id;
    if found then
      if v_prior.refill_segment_id is distinct from p_segment_id or v_prior.refill_visibility_version is distinct from p_visibility_version
        or v_prior.resolution is distinct from p_action or v_prior.local_draft is distinct from v_local
        or (v_prior.cloud_draft->>'id')::uuid is distinct from p_expected_id
        or (v_prior.cloud_draft->>'revision')::bigint is distinct from p_expected_revision then
        raise exception 'operation already used for another resolution' using errcode = '22023';
      end if;
      return jsonb_build_object('success', v_before is not distinct from v_prior.resolved_draft, 'draft', v_before);
    end if;
  end if;

  if v_cloud.id is null and p_expected_revision = 0 then
    insert into public.story_refill_drafts(story_id, segment_id, visibility_version, id, sequence, prompt, content, device_id, prompt_request_ids, instruction_state)
      values(p_story_id, p_segment_id, p_visibility_version, v_id, v_target.sequence, v_local->>'prompt',
        v_local->>'content', v_local->>'device_id', v_requests, v_local->'instruction_state')
      returning * into v_cloud;
  elsif v_cloud.id is distinct from p_expected_id or v_cloud.revision is distinct from p_expected_revision then
    return jsonb_build_object('success', false, 'draft', v_before);
  elsif p_action in ('delete','clear') then
    delete from public.story_refill_drafts where story_id = p_story_id and segment_id = p_segment_id
      and visibility_version = p_visibility_version;
    v_cloud := null;
  elsif p_action <> 'cloud' then
    update public.story_refill_drafts d
    set id = v_id, prompt = v_local->>'prompt', content = v_local->>'content', device_id = v_local->>'device_id',
        prompt_request_ids = v_requests, instruction_state = v_local->'instruction_state',
        revision = d.revision + 1, updated_at = now(),
        plan = case when d.id = v_id then d.plan end,
        plan_version = case when d.id = v_id then d.plan_version end,
        plan_context_version = case when d.id = v_id then d.plan_context_version end
    where story_id = p_story_id and segment_id = p_segment_id and visibility_version = p_visibility_version
    returning * into v_cloud;
  end if;

  if v_cloud.id is not null then
    v_after := to_jsonb(v_cloud) - array['story_id','segment_id','visibility_version','plan','plan_version','plan_context_version'];
  end if;
  if p_action in ('local','cloud','clear') then
    insert into public.story_draft_conflicts(id,story_id,local_draft,cloud_draft,resolution,resolved_draft,
      refill_segment_id,refill_visibility_version)
      values(p_operation_id,p_story_id,v_local,v_before,p_action,v_after,p_segment_id,p_visibility_version);
  end if;
  return jsonb_build_object('success', true, 'draft', v_after);
end $$;
revoke all on function public.mutate_story_refill_draft(uuid,uuid,bigint,text,uuid,bigint,jsonb,uuid) from public, anon;
grant execute on function public.mutate_story_refill_draft(uuid,uuid,bigint,text,uuid,bigint,jsonb,uuid) to authenticated;

create function public.set_story_refill_plan(
  p_story_id uuid, p_segment_id uuid, p_visibility_version bigint, p_draft_id uuid,
  p_expected_plan uuid, p_context_version bigint, p_plan jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_story public.stories%rowtype; v_next uuid;
begin
  select * into v_story from public.stories where id = p_story_id for update;
  if not found or v_story.memory_rebuild_from is not null or v_story.review_context_version is distinct from p_context_version
    or public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) is not null then return null; end if;
  if not exists (select 1 from public.story_segments where story_id = p_story_id and id = p_segment_id
    and withdrawn_at is not null and visibility_version = p_visibility_version) then return null; end if;
  update public.story_refill_drafts d set plan = p_plan, plan_version = gen_random_uuid(), plan_context_version = p_context_version
  where d.story_id = p_story_id and d.segment_id = p_segment_id and d.visibility_version = p_visibility_version
    and d.id = p_draft_id and d.plan_version is not distinct from p_expected_plan
    and (p_plan is null or p_plan->>'chapter' = d.sequence::text)
  returning plan_version into v_next;
  return v_next;
end $$;
revoke all on function public.set_story_refill_plan(uuid,uuid,bigint,uuid,uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.set_story_refill_plan(uuid,uuid,bigint,uuid,uuid,bigint,jsonb) to service_role;

alter table public.story_segment_versions
  add column prompt_used text,
  add column prompt_request_ids uuid[] not null default '{}',
  add column prompt_draft_id uuid;
alter table public.story_segments add column prompt_draft_id uuid;

-- The previous trigger binds generation references to the draft UUID.
-- A refill changes that binding exactly once, as part of restoring the slot.
create or replace function public.validate_prompt_request_ids() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_draft_id uuid := new.id;
begin
  if tg_table_name = 'story_segments' then
    if tg_op = 'INSERT' and new.prompt_draft_id is not null then
      raise exception 'invalid prompt references' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' then
      if old.withdrawn_at is not null and new.withdrawn_at is null
        and new.visibility_version = old.visibility_version + 1
        and new.story_id = old.story_id and new.id = old.id and new.sequence = old.sequence
        and exists (select 1 from public.story_refill_drafts d where d.story_id = old.story_id
          and d.segment_id = old.id and d.visibility_version = old.visibility_version and d.id = new.prompt_draft_id
          and d.prompt_request_ids = new.prompt_request_ids) then
        v_draft_id := new.prompt_draft_id;
      elsif new.prompt_request_ids is distinct from old.prompt_request_ids
        or new.prompt_draft_id is distinct from old.prompt_draft_id
        or (cardinality(old.prompt_request_ids) > 0 and (
          new.story_id is distinct from old.story_id or new.id is distinct from old.id or new.sequence is distinct from old.sequence
        )) then
        raise exception 'chapter prompt references are immutable' using errcode = '23514';
      else
        return new;
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    if new.prompt_request_ids = old.prompt_request_ids and new.story_id = old.story_id and
       new.id = old.id and new.sequence = old.sequence then return new; end if;
  end if;

  if array_ndims(new.prompt_request_ids) > 1 or cardinality(new.prompt_request_ids) <> (
    select count(distinct s.request_id) from public.generation_prompt_snapshots s
    where s.request_id = any(new.prompt_request_ids) and s.story_id = new.story_id
      and s.draft_id = v_draft_id and s.sequence = new.sequence
  ) then raise exception 'invalid prompt references' using errcode = '23514'; end if;
  return new;
end $$;
drop trigger validate_segment_prompt_request_ids on public.story_segments;
create trigger validate_segment_prompt_request_ids
  before insert or update of prompt_request_ids, prompt_draft_id, id, story_id, sequence on public.story_segments
  for each row execute function public.validate_prompt_request_ids();

create or replace function public.archive_story_segment_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.content is distinct from new.content or old.instruction_state is distinct from new.instruction_state
    or (old.withdrawn_at is not null and new.withdrawn_at is null) then
    insert into public.story_segment_versions(story_id, segment_id, sequence, content, instruction_state, review_status,
      prompt_used, prompt_request_ids, prompt_draft_id)
    values (old.story_id, old.id, old.sequence, old.content, old.instruction_state, old.review_status,
      old.prompt_used, old.prompt_request_ids, coalesce(old.prompt_draft_id, old.id));
  end if;
  return new;
end $$;

create function public.commit_story_refill(
  p_story_id uuid, p_segment_id uuid, p_visibility_version bigint, p_draft_id uuid, p_draft_revision bigint,
  p_content text, p_prompt text, p_requests uuid[], p_state jsonb, p_review_status text, p_model text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_segment public.story_segments%rowtype;
  v_draft public.story_refill_drafts%rowtype;
  v_prior public.story_refill_commits%rowtype;
  v_input jsonb := public.chapter_instruction_input(p_prompt, p_requests, p_state);
  v_receipt_context jsonb;
  v_previous integer;
  v_result jsonb;
begin
  select * into v_story from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not owned' using errcode = '42501'; end if;
  select * into v_prior from public.story_refill_commits
    where story_id = p_story_id and segment_id = p_segment_id and visibility_version = p_visibility_version;
  if found then
    if v_prior.draft_id = p_draft_id and v_prior.draft_revision = p_draft_revision and v_prior.instruction_input = v_input
      and v_prior.result->>'content' = p_content and v_prior.result->>'review_status' = p_review_status then
      return v_prior.result;
    end if;
    raise exception 'refill target changed' using errcode = 'P0001';
  end if;
  select * into v_segment from public.story_segments where id = p_segment_id and story_id = p_story_id for update;
  if not found or v_segment.withdrawn_at is null or v_segment.visibility_version is distinct from p_visibility_version then
    raise exception 'refill target changed' using errcode = 'P0001';
  end if;
  if p_content is null or char_length(trim(p_content)) not between 10 and 50000
    or p_review_status is null or p_review_status not in ('passed','skipped') then
    raise exception 'invalid refill chapter' using errcode = '22023';
  end if;
  if v_story.memory_rebuild_from is not null or public.next_retained_story_chapter(p_story_id, v_story.last_memory_sequence) is not null then
    raise exception 'continuity context pending' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter'
      and status in ('reserved','running','refund_pending')
      and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null))
    or exists (select 1 from public.generation_batches where story_id = p_story_id
      and status in ('reserved','running') and created_at > now() - interval '10 minutes') then
    raise exception 'chapter generation already running' using errcode = 'P0001';
  end if;
  select * into v_draft from public.story_refill_drafts
    where story_id = p_story_id and segment_id = p_segment_id and visibility_version = p_visibility_version;
  if not found or v_draft.revision is distinct from p_draft_revision or v_draft.id is distinct from p_draft_id
    or btrim(v_draft.content, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') is distinct from p_content
    or v_draft.prompt is distinct from p_prompt or v_draft.prompt_request_ids is distinct from p_requests then
    raise exception 'cloud draft changed' using errcode = 'P0001';
  end if;
  v_previous := coalesce(public.previous_retained_story_chapter(p_story_id, v_segment.sequence), 0);
  if v_previous > 0 and not exists (select 1 from public.serial_state_snapshots
    where story_id = p_story_id and chapter = v_previous) then
    raise exception 'continuity context pending' using errcode = 'P0001';
  end if;
  if v_story.settings->>'creationMode' is distinct from 'advanced' and
    (v_draft.plan is null or v_draft.plan_context_version is distinct from v_story.review_context_version) then
    raise exception 'review receipt required' using errcode = 'P0001';
  end if;
  v_receipt_context := jsonb_build_object('segmentId', p_segment_id, 'visibilityVersion', p_visibility_version,
    'planVersion', v_draft.plan_version);
  if not exists (
    select 1 from public.story_review_receipts r where r.story_id = p_story_id and r.user_id = v_story.user_id
      and r.sequence = v_segment.sequence and r.chapter_id = p_draft_id and r.decision = p_review_status
      and r.content_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_content,'UTF8')), 'hex')
      and r.reviewed_memory_sequence = v_previous and r.context_version = v_story.review_context_version
      and r.created_at > now() - interval '1 hour'
      and r.instruction_input = v_input || jsonb_build_object('refill', v_receipt_context)
  ) then raise exception 'review receipt required' using errcode = 'P0001'; end if;

  update public.story_segments set content = p_content, prompt_used = p_prompt, prompt_request_ids = p_requests,
    prompt_draft_id = p_draft_id, instruction_state = p_state, model = p_model, review_status = p_review_status,
    withdrawn_at = null, visibility_version = visibility_version + 1
  where id = p_segment_id;
  update public.stories set chapter_visibility_revision = chapter_visibility_revision + 1 where id = p_story_id;
  perform public.rebuild_retained_story_memory(p_story_id, v_segment.sequence);
  delete from public.story_refill_drafts
    where story_id = p_story_id and segment_id = p_segment_id and visibility_version = p_visibility_version;
  v_result := jsonb_build_object('id', p_segment_id, 'sequence', v_segment.sequence, 'title', v_segment.title,
    'content', p_content, 'review_status', p_review_status);
  insert into public.story_refill_commits values
    (p_story_id, p_segment_id, p_visibility_version, p_draft_id, p_draft_revision, v_result, v_input);
  return v_result;
end $$;
revoke all on function public.commit_story_refill(uuid,uuid,bigint,uuid,bigint,text,text,uuid[],jsonb,text,text) from public, anon;
grant execute on function public.commit_story_refill(uuid,uuid,bigint,uuid,bigint,text,text,uuid[],jsonb,text,text) to authenticated;

create or replace function public.set_chapter_withdrawn(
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
  elsif v_segment.visibility_version <> p_expected_version + 1 or (v_segment.withdrawn_at is not null) <> p_withdrawn
    or exists (select 1 from public.story_refill_commits where story_id = p_story_id
      and segment_id = p_segment_id and visibility_version = p_expected_version) then
    raise exception 'chapter changed' using errcode = 'P0001';
  end if;

  return query select s.chapter_visibility_revision,
    public.previous_retained_story_chapter(p_story_id, s.last_allocated_sequence + 1),
    s.memory_rebuild_from from public.stories s where s.id = p_story_id;
end $$;

drop function public.list_withdrawn_chapters(uuid,uuid,integer);
create function public.list_withdrawn_chapters(p_story_id uuid, p_segment_id uuid default null, p_after integer default 0)
returns table(id uuid, sequence integer, title text, withdrawn_at timestamptz, visibility_version bigint, content text,
  prompt_used text, prompt_request_ids uuid[], instruction_state jsonb, prompt_draft_id uuid)
language sql stable security definer set search_path = '' as $$
  select s.id, s.sequence, s.title, s.withdrawn_at, s.visibility_version,
    case when p_segment_id is not null then s.content end,
    case when p_segment_id is not null then s.prompt_used end,
    case when p_segment_id is not null then s.prompt_request_ids end,
    case when p_segment_id is not null then s.instruction_state end,
    case when p_segment_id is not null then coalesce(s.prompt_draft_id, s.id) end
  from public.story_segments s join public.stories story on story.id = s.story_id
  where s.story_id = p_story_id and story.user_id = (select auth.uid()) and s.withdrawn_at is not null
    and (case when p_segment_id is not null then s.id = p_segment_id else s.sequence > p_after end)
  order by s.sequence limit 200;
$$;
revoke all on function public.list_withdrawn_chapters(uuid,uuid,integer) from public, anon;
grant execute on function public.list_withdrawn_chapters(uuid,uuid,integer) to authenticated;

notify pgrst, 'reload schema';
