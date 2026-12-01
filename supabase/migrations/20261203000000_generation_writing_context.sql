-- Capture the plan and fact references actually used for this request.
alter table public.generation_prompt_snapshots
  add column writing_context jsonb check (writing_context is null or jsonb_typeof(writing_context) = 'object');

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
    is_default, supplemental_instruction, history_incomplete, system_prompt, system_version, generation_prompt, chapter_instruction, scope_start, stage_offset, writing_context
  ) values (
    snapshot.request_id, snapshot.story_id, snapshot.draft_id, snapshot.sequence, snapshot.mode, snapshot.stage,
    snapshot.variant, snapshot.model, snapshot.author_instruction, snapshot.is_default, snapshot.supplemental_instruction,
    snapshot.history_incomplete, snapshot.system_prompt, snapshot.system_version, snapshot.generation_prompt, snapshot.chapter_instruction, snapshot.scope_start, snapshot.stage_offset, snapshot.writing_context
  );
end $$;
