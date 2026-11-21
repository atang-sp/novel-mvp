create table public.generation_prompt_snapshots (
  request_id uuid primary key references public.generation_requests(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  draft_id uuid not null,
  sequence integer not null check (sequence > 0),
  created_at timestamptz not null default now(),
  mode text not null check (mode in ('chapter', 'continuation', 'stage', 'stage_continuation', 'candidate')),
  stage integer check (stage between 1 and 3),
  variant text check (variant in ('psychology', 'action', 'plot')),
  model text not null,
  author_instruction text not null,
  is_default boolean not null,
  supplemental_instruction text not null,
  history_incomplete boolean not null,
  system_prompt text not null,
  system_version text not null check (system_version ~ '^[a-f0-9]{64}$'),
  generation_prompt text not null,
  check ((stage is not null) = (mode in ('stage', 'stage_continuation'))),
  check ((variant is not null) = (mode = 'candidate'))
);
create index generation_prompt_snapshots_story on public.generation_prompt_snapshots(story_id);
alter table public.generation_prompt_snapshots enable row level security;
revoke all on public.generation_prompt_snapshots from public, anon, authenticated, service_role;
grant select on public.generation_prompt_snapshots to authenticated, service_role;
create policy prompt_snapshots_owner_select on public.generation_prompt_snapshots for select to authenticated
  using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));

create function public.record_generation_prompt_snapshot(p_snapshot jsonb, p_previous_request_id uuid)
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
    if snapshot.mode = 'continuation' then
      snapshot.author_instruction := previous.author_instruction;
      snapshot.is_default := previous.is_default;
    end if;
  end if;
  insert into public.generation_prompt_snapshots (
    request_id, story_id, draft_id, sequence, mode, stage, variant, model, author_instruction,
    is_default, supplemental_instruction, history_incomplete, system_prompt, system_version, generation_prompt
  ) values (
    snapshot.request_id, snapshot.story_id, snapshot.draft_id, snapshot.sequence, snapshot.mode, snapshot.stage,
    snapshot.variant, snapshot.model, snapshot.author_instruction, snapshot.is_default, snapshot.supplemental_instruction,
    snapshot.history_incomplete, snapshot.system_prompt, snapshot.system_version, snapshot.generation_prompt
  );
end $$;
revoke all on function public.record_generation_prompt_snapshot(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.record_generation_prompt_snapshot(jsonb, uuid) to service_role;

alter table public.story_drafts add column prompt_request_ids uuid[] not null default '{}';
alter table public.story_segments add column prompt_request_ids uuid[] not null default '{}';

create function public.validate_prompt_request_ids() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if tg_table_name = 'story_segments' and (
      new.prompt_request_ids is distinct from old.prompt_request_ids or
      (cardinality(old.prompt_request_ids) > 0 and (
        new.story_id is distinct from old.story_id or new.id is distinct from old.id or
        new.sequence is distinct from old.sequence
      ))
    ) then
      raise exception 'chapter prompt references are immutable' using errcode = '23514';
    end if;
    if new.prompt_request_ids = old.prompt_request_ids and new.story_id = old.story_id and
       new.id = old.id and new.sequence = old.sequence then
      return new;
    end if;
  end if;
  if array_ndims(new.prompt_request_ids) > 1 or cardinality(new.prompt_request_ids) <> (
    select count(distinct s.request_id)
      from public.generation_prompt_snapshots s
      where s.request_id = any(new.prompt_request_ids)
        and s.story_id = new.story_id and s.draft_id = new.id and s.sequence = new.sequence
  ) then
    raise exception 'invalid prompt references' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.validate_prompt_request_ids() from public, anon, authenticated;
create trigger validate_segment_prompt_request_ids
  before insert or update of prompt_request_ids, id, story_id, sequence on public.story_segments
  for each row execute function public.validate_prompt_request_ids();
create trigger validate_draft_prompt_request_ids
  before insert or update of prompt_request_ids, id, story_id, sequence on public.story_drafts
  for each row execute function public.validate_prompt_request_ids();

create function public.save_story_draft(
  p_story_id uuid, p_id uuid, p_sequence integer, p_prompt text, p_content text,
  p_device_id text, p_expected_revision bigint, p_prompt_request_ids uuid[]
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz, prompt_request_ids uuid[])
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current public.story_drafts%rowtype;
begin
  if uid is null or not exists(select 1 from public.stories s where s.id = p_story_id and s.user_id = uid) then
    raise exception 'story not found' using errcode = '42501';
  end if;
  select * into current from public.story_drafts d where d.story_id = p_story_id for update;
  if not found and p_expected_revision = 0 then
    insert into public.story_drafts(id, story_id, sequence, prompt, content, device_id, prompt_request_ids)
      values (p_id, p_story_id, p_sequence, left(p_prompt,4000), left(p_content,50000), p_device_id, coalesce(p_prompt_request_ids, '{}'))
      on conflict (story_id) do nothing returning * into current;
    if found then
      return query select true, false, current.id, current.sequence, current.prompt, current.content,
        current.revision, current.device_id, current.updated_at, current.prompt_request_ids;
      return;
    end if;
    select * into current from public.story_drafts d where d.story_id = p_story_id for update;
  end if;
  if not found or current.revision <> p_expected_revision or current.id <> p_id then
    return query select false, true, current.id, current.sequence, current.prompt, current.content,
      current.revision, current.device_id, current.updated_at, current.prompt_request_ids;
    return;
  end if;
  update public.story_drafts d set sequence = p_sequence, prompt = left(p_prompt,4000), content = left(p_content,50000),
    device_id = p_device_id, revision = d.revision + 1, updated_at = now(),
    prompt_request_ids = coalesce(p_prompt_request_ids, case when d.sequence = p_sequence then d.prompt_request_ids else '{}' end)
    where d.story_id = p_story_id returning * into current;
  return query select true, false, current.id, current.sequence, current.prompt, current.content,
    current.revision, current.device_id, current.updated_at, current.prompt_request_ids;
end $$;

create function public.replace_conflicted_story_draft(
  p_story_id uuid, p_expected_cloud_id uuid, p_expected_revision bigint,
  p_id uuid, p_sequence integer, p_prompt text, p_content text, p_device_id text, p_prompt_request_ids uuid[]
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz, prompt_request_ids uuid[])
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); current public.story_drafts%rowtype;
begin
  if uid is null or not exists(select 1 from public.stories s where s.id = p_story_id and s.user_id = uid) then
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
      current.revision, current.device_id, current.updated_at, current.prompt_request_ids;
    return;
  end if;
  update public.story_drafts d set id = p_id, sequence = p_sequence, prompt = p_prompt, content = p_content,
    device_id = p_device_id, revision = d.revision + 1, updated_at = now(),
    prompt_request_ids = coalesce(p_prompt_request_ids, case when d.id = p_id and d.sequence = p_sequence then d.prompt_request_ids else '{}' end)
    where d.story_id = p_story_id returning * into current;
  return query select true, false, current.id, current.sequence, current.prompt, current.content,
    current.revision, current.device_id, current.updated_at, current.prompt_request_ids;
end $$;

revoke all on function public.save_story_draft(uuid,uuid,integer,text,text,text,bigint,uuid[]) from public, anon;
revoke all on function public.replace_conflicted_story_draft(uuid,uuid,bigint,uuid,integer,text,text,text,uuid[]) from public, anon;
grant execute on function public.save_story_draft(uuid,uuid,integer,text,text,text,bigint,uuid[]) to authenticated;
grant execute on function public.replace_conflicted_story_draft(uuid,uuid,bigint,uuid,integer,text,text,text,uuid[]) to authenticated;

-- Keep the original signatures during the application rollout.
create or replace function public.save_story_draft(
  p_story_id uuid, p_id uuid, p_sequence integer, p_prompt text, p_content text, p_device_id text, p_expected_revision bigint
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz)
language sql set search_path = '' as $$
  select d.saved, d.conflict, d.id, d.sequence, d.prompt, d.content, d.revision, d.device_id, d.updated_at
    from public.save_story_draft(p_story_id, p_id, p_sequence, p_prompt, p_content, p_device_id, p_expected_revision, null) d
$$;

create or replace function public.replace_conflicted_story_draft(
  p_story_id uuid, p_expected_cloud_id uuid, p_expected_revision bigint,
  p_id uuid, p_sequence integer, p_prompt text, p_content text, p_device_id text
)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz)
language sql set search_path = '' as $$
  select d.saved, d.conflict, d.id, d.sequence, d.prompt, d.content, d.revision, d.device_id, d.updated_at
    from public.replace_conflicted_story_draft(p_story_id, p_expected_cloud_id, p_expected_revision, p_id,
      p_sequence, p_prompt, p_content, p_device_id, null) d
$$;
notify pgrst, 'reload schema';
