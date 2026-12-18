-- Private recovery provenance. No second copy of the author's prose.
alter table public.generation_prompt_snapshots add column recovery jsonb;
create index generation_history_page on public.generation_requests(story_id, reserved_at desc, id desc) where kind='chapter';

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
    is_default, supplemental_instruction, history_incomplete, system_prompt, system_version, generation_prompt, chapter_instruction, scope_start, stage_offset, writing_context, recovery
  ) values (
    snapshot.request_id, snapshot.story_id, snapshot.draft_id, snapshot.sequence, snapshot.mode, snapshot.stage,
    snapshot.variant, snapshot.model, snapshot.author_instruction, snapshot.is_default, snapshot.supplemental_instruction,
    snapshot.history_incomplete, snapshot.system_prompt, snapshot.system_version, snapshot.generation_prompt, snapshot.chapter_instruction, snapshot.scope_start, snapshot.stage_offset, snapshot.writing_context, snapshot.recovery
  );
end $$;

create function public.story_generation_history(p_story_id uuid, p_time timestamptz default null,
  p_id uuid default null, p_limit integer default 15)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_agg(jsonb_build_object(
    'id', r.id, 'time', r.reserved_at, 'status', r.status, 'cancelled', r.cancel_requested_at is not null,
    'ms', round(extract(epoch from r.settled_at-r.reserved_at)*1000),
    'credits', (select -sum(t.amount) from public.credit_transactions t where t.request_id=r.id),
    'sequence', g.sequence, 'stage', g.stage, 'mode', g.mode, 'refill', g.recovery->'refill' is not null,
    'instruction', left(coalesce(nullif(g.supplemental_instruction,''),nullif(g.chapter_instruction,''),
      case when not g.is_default and g.stage is null then nullif(g.author_instruction,'') end),240),
    'supplement', nullif(g.supplemental_instruction,'') is not null,
    'chars', char_length(o.content), 'complete', o.complete,
    'draft', exists(select from public.story_drafts d where d.story_id=s.id and r.id=any(d.prompt_request_ids))
      or exists(select from public.story_refill_drafts d where d.story_id=s.id and r.id=any(d.prompt_request_ids)),
    'chapters', coalesce((select jsonb_agg(c.sequence order by c.sequence) from public.story_segments c
      where c.story_id=s.id and c.withdrawn_at is null and r.id=any(c.prompt_request_ids)), '[]')
  ) order by r.reserved_at desc,r.id desc)
  from (
    select a.* from public.generation_requests a where a.story_id=s.id and a.user_id=s.user_id and a.kind='chapter'
      and (a.reserved_at > now()-interval '7 days' or exists(select from public.generation_outputs b
        where b.story_id=s.id and b.request_id=a.id and b.updated_at>now()-interval '7 days'))
      and (p_time is null or (a.reserved_at,a.id)<(p_time,p_id))
    order by a.reserved_at desc,a.id desc limit least(greatest(p_limit,1),31)
  ) r
  left join public.generation_prompt_snapshots g on g.request_id=r.id and g.story_id=s.id
  left join public.generation_outputs o on o.request_id=r.id and o.story_id=s.id and o.updated_at>now()-interval '7 days'
    and r.status in ('running','succeeded')), '[]')
  from public.stories s where s.id=p_story_id and s.user_id=auth.uid();
$$;

-- Recheck provenance inside the story lock on apply, including the retention boundary.
create function public.generation_recovery_base(p_story_id uuid,p_request_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select g.recovery || jsonb_build_object('id',g.draft_id,'sequence',g.sequence,'offset',g.scope_start,
    'stage',g.stage,'stageOffset',g.stage_offset,'mode',g.mode)
  from public.stories s join public.generation_requests r on r.story_id=s.id and r.user_id=s.user_id
  join public.generation_prompt_snapshots g on g.story_id=s.id and g.request_id=r.id
  join public.generation_outputs o on o.story_id=s.id and o.request_id=r.id
  where s.id=p_story_id and s.user_id=auth.uid() and r.id=p_request_id and r.kind='chapter'
    and r.status='succeeded' and o.updated_at>clock_timestamp()-interval '7 days' and g.variant is null
    and not exists(select from public.story_segments c where c.story_id=s.id and r.id=any(c.prompt_request_ids))
    and (case when g.recovery ? 'refill' then exists(select from public.story_segments c
       where c.story_id=s.id and c.sequence=g.sequence and c.withdrawn_at is not null
       and c.id=(g.recovery#>>'{refill,segmentId}')::uuid and c.visibility_version=(g.recovery#>>'{refill,visibilityVersion}')::bigint)
      else g.sequence=s.last_allocated_sequence+1 end);
$$;

create function public.restore_generation_draft(p_story_id uuid,p_request_id uuid,p_revision bigint,p_local jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b jsonb;
  result jsonb;
  ids uuid[];
  prior text;
  o_content text;
  tail text;
  body text;
  has_prior boolean;
begin
  perform 1 from public.stories where id=p_story_id and user_id=auth.uid() for update;
  if not found or exists(select from public.generation_batches where story_id=p_story_id
      and status in ('reserved','running') and created_at>now()-interval '10 minutes')
      or exists(select from public.generation_requests where story_id=p_story_id
      and status in ('reserved','running','refund_pending') and (reserved_at>now()-interval '10 minutes' or cancel_requested_at is not null))
    then return null; end if;
  b := public.generation_recovery_base(p_story_id,p_request_id);
  if b is null or p_local is null or p_local->>'content' is null or p_local->>'device_id' is null
    or b->>'id' is distinct from p_local->>'id' or b->'sequence' is distinct from p_local->'sequence'
    or p_local->>'prompt' is distinct from b->>'prompt'
    or p_revision is null or p_revision < 0 or p_revision < (b->>'revision')::bigint
    or p_local->'prompt_request_ids' is distinct from ((b->'ids') || to_jsonb(p_request_id))
    or length(p_local->>'content')>50000 then return null; end if;
  select content into o_content from public.generation_outputs
    where story_id=p_story_id and request_id=p_request_id and updated_at>clock_timestamp()-interval '7 days';
  if o_content is null or length(o_content)=0 then return null; end if;
  if b ? 'refill' then
    select content into prior from public.story_refill_drafts where story_id=p_story_id and segment_id=(b#>>'{refill,segmentId}')::uuid;
  else
    select content into prior from public.story_drafts where story_id=p_story_id;
  end if;
  has_prior := prior is not null;
  if not has_prior and p_revision <> 0 then return null; end if;
  if p_local->>'content' = coalesce(prior,'') then return null; end if;
  if has_prior and not starts_with(p_local->>'content',prior) then return null; end if;
  if not has_prior and (b->>'offset' <> '0' or b ? 'refill' or b->>'mode' not in ('chapter','stage')
      or coalesce((b->>'stage')::int,1) <> 1) then return null; end if;
  tail := substr(p_local->>'content', length(coalesce(prior,'')) + 1);
  if tail = '' then return null; end if;
  body := case when (b ? 'next') and right(tail, 2) = E'\n\n' then left(tail, length(tail) - 2) else tail end;
  if not (
    (length(tail) <= length(o_content) and tail = right(o_content, length(tail)))
    or (has_prior and starts_with(tail, E'\n\n') and length(tail) > 2 and length(tail) - 2 <= length(o_content)
        and substr(tail, 3) = right(o_content, length(tail) - 2))
    or ((b ? 'next') and right(tail, 2) = E'\n\n' and (
      (body = '' and has_prior and length(prior) >= length(o_content) and right(prior, length(o_content)) = o_content)
      or (length(body) > 0 and length(body) <= length(o_content) and body = right(o_content, length(body)))
      or (has_prior and starts_with(body, E'\n\n') and length(body) > 2 and length(body) - 2 <= length(o_content)
          and substr(body, 3) = right(o_content, length(body) - 2))
    ))
  ) then return null; end if;
  if b ? 'refill' then
    result := public.mutate_story_refill_draft(p_story_id,(b#>>'{refill,segmentId}')::uuid,
      (b#>>'{refill,visibilityVersion}')::bigint,'save',(b->>'id')::uuid,p_revision,p_local);
    if (result->>'success')::boolean then return result->'draft'; end if;
    return null;
  end if;
  ids := array(select value::uuid from jsonb_array_elements_text(p_local->'prompt_request_ids'));
  select to_jsonb(d) into result from public.save_story_draft(p_story_id,(b->>'id')::uuid,(b->>'sequence')::integer,
    p_local->>'prompt',p_local->>'content',p_local->>'device_id',p_revision,ids,p_local->'instruction_state') d where d.saved;
  return result;
end $$;

revoke all on function public.story_generation_history(uuid,timestamptz,uuid,integer),
 public.generation_recovery_base(uuid,uuid),public.restore_generation_draft(uuid,uuid,bigint,jsonb) from public,anon;
grant execute on function public.story_generation_history(uuid,timestamptz,uuid,integer),
 public.generation_recovery_base(uuid,uuid),public.restore_generation_draft(uuid,uuid,bigint,jsonb) to authenticated;
notify pgrst,'reload schema';
