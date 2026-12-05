create table public.story_draft_conflicts (
  id uuid primary key,
  story_id uuid not null references public.stories(id) on delete cascade,
  created_at timestamptz not null default now(),
  local_draft jsonb not null,
  cloud_draft jsonb not null,
  resolution text not null check (resolution in ('local', 'cloud', 'clear')),
  resolved_draft jsonb
);

create index story_draft_conflicts_story_created
  on public.story_draft_conflicts (story_id, created_at desc, id desc);

alter table public.story_draft_conflicts enable row level security;
revoke all on public.story_draft_conflicts from public, anon, authenticated;
grant select (id, story_id, created_at, local_draft, cloud_draft)
  on public.story_draft_conflicts to authenticated;
create policy draft_conflicts_owner_select on public.story_draft_conflicts
  for select to authenticated using (
    exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))
  );

create function public.resolve_story_draft_conflict(
  p_story_id uuid, p_expected_id uuid, p_expected_revision bigint, p_operation_id uuid,
  p_local jsonb, p_resolution text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_draft public.story_drafts%rowtype;
  prior_resolution public.story_draft_conflicts%rowtype;
  cloud_snapshot jsonb;
  resolved_snapshot jsonb;
  local_snapshot jsonb;
  local_id uuid := (p_local->>'id')::uuid;
  local_sequence integer := (p_local->>'sequence')::integer;
  local_requests uuid[];
begin
  perform 1 from public.stories s where s.id = p_story_id and s.user_id = auth.uid() for update;
  if not found then
    raise exception 'story not found' using errcode = '42501';
  end if;
  if p_operation_id is null or p_expected_id is null or p_expected_revision is null or p_expected_revision < 1
    or p_resolution is null or p_resolution not in ('local', 'cloud', 'clear')
    or local_id is null or local_sequence is null or local_sequence < 1
    or jsonb_typeof(p_local->'content') is distinct from 'string' or char_length(p_local->>'content') > 50000
    or jsonb_typeof(p_local->'prompt') is distinct from 'string' or char_length(p_local->>'prompt') > 4000
    or jsonb_typeof(p_local->'device_id') is distinct from 'string' or char_length(p_local->>'device_id') not between 1 and 200
    or jsonb_typeof(p_local->'instruction_state') is distinct from 'object'
    or jsonb_typeof(p_local->'prompt_request_ids') is distinct from 'array' then
    raise exception 'invalid draft resolution' using errcode = '22023';
  end if;
  local_requests := array(select value::uuid from jsonb_array_elements_text(p_local->'prompt_request_ids') as value);
  local_snapshot := jsonb_build_object(
    'id', local_id, 'sequence', local_sequence, 'prompt', p_local->>'prompt',
    'content', p_local->>'content', 'device_id', p_local->>'device_id',
    'prompt_request_ids', local_requests, 'instruction_state', p_local->'instruction_state',
    'revision', coalesce((p_local->>'revision')::bigint, 0)
  );

  select * into current_draft from public.story_drafts d where d.story_id = p_story_id for update;
  if found then
    cloud_snapshot := to_jsonb(current_draft) - 'story_id';
  end if;
  select * into prior_resolution from public.story_draft_conflicts c
    where c.story_id = p_story_id and c.id = p_operation_id;
  if found then
    if prior_resolution.resolution is distinct from p_resolution
      or prior_resolution.local_draft is distinct from local_snapshot
      or (prior_resolution.cloud_draft->>'id')::uuid is distinct from p_expected_id
      or (prior_resolution.cloud_draft->>'revision')::bigint is distinct from p_expected_revision then
      raise exception 'operation already used for another resolution' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'success', cloud_snapshot is not distinct from prior_resolution.resolved_draft, 'draft', cloud_snapshot
    );
  end if;
  if current_draft.id is distinct from p_expected_id or current_draft.revision is distinct from p_expected_revision then
    return jsonb_build_object('success', false, 'draft', cloud_snapshot);
  end if;

  if p_resolution = 'local' then
    select to_jsonb(d) - 'saved' - 'conflict' into resolved_snapshot
    from public.replace_conflicted_story_draft(
      p_story_id, p_expected_id, p_expected_revision, local_id, local_sequence,
      local_snapshot->>'prompt', local_snapshot->>'content', local_snapshot->>'device_id',
      local_requests, local_snapshot->'instruction_state'
    ) d;
  elsif p_resolution = 'clear' then
    delete from public.story_drafts where story_id = p_story_id;
  else
    resolved_snapshot := cloud_snapshot;
  end if;
  insert into public.story_draft_conflicts (id, story_id, local_draft, cloud_draft, resolution, resolved_draft)
    values (p_operation_id, p_story_id, local_snapshot, cloud_snapshot, p_resolution, resolved_snapshot);
  return jsonb_build_object('success', true, 'draft', resolved_snapshot);
end $$;

revoke all on function public.resolve_story_draft_conflict(uuid,uuid,bigint,uuid,jsonb,text) from public, anon;
grant execute on function public.resolve_story_draft_conflict(uuid,uuid,bigint,uuid,jsonb,text) to authenticated;
notify pgrst, 'reload schema';
