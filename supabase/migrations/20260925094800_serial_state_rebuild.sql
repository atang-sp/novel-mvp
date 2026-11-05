create table public.serial_state_snapshots (
  story_id uuid not null references public.stories(id) on delete cascade,
  chapter integer not null check (chapter >= 0),
  state jsonb not null,
  created_at timestamptz not null default now(),
  primary key (story_id, chapter)
);
alter table public.serial_state_snapshots enable row level security;
revoke all on public.serial_state_snapshots from public, anon, authenticated;
grant select, insert, update, delete on public.serial_state_snapshots to service_role;

create or replace function public.capture_serial_state_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_state jsonb := new.settings->'serialState';
begin
  if v_state is not null and v_state->>'version' = '1' and v_state->>'lastReviewedChapter' ~ '^[0-9]+$' then
    insert into public.serial_state_snapshots(story_id, chapter, state)
    values(new.id, (v_state->>'lastReviewedChapter')::integer, v_state)
    on conflict (story_id, chapter) do update set state = excluded.state, created_at = now();
  end if;
  return new;
end $$;
create trigger capture_serial_state_after_story
  after insert or update of settings on public.stories
  for each row execute function public.capture_serial_state_snapshot();
revoke execute on function public.capture_serial_state_snapshot() from public, anon, authenticated;

create or replace function public.replace_story_segment(
  p_story_id uuid, p_segment_id uuid, p_expected_content text, p_new_content text
)
returns table(segment_id uuid, updated_content text, segment_sequence integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_story public.stories%rowtype;
  v_content text;
  v_sequence integer;
  v_snapshot jsonb;
  v_outline_cut integer;
  v_hash text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(trim(p_new_content), 'UTF8')), 'hex');
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_story from public.stories where id = p_story_id and user_id = auth.uid() for update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  if p_new_content is null or char_length(trim(p_new_content)) < 10 or char_length(trim(p_new_content)) > 50000
     or p_expected_content is null or char_length(p_expected_content) > 50000 then
    raise exception 'invalid chapter content' using errcode = '22023';
  end if;
  select s.content, s.sequence into v_content, v_sequence from public.story_segments s
    where s.id = p_segment_id and s.story_id = p_story_id for update;
  if not found then raise exception 'chapter not found' using errcode = 'P0002'; end if;
  if v_content <> p_expected_content then raise exception 'chapter changed' using errcode = 'P0001'; end if;
  select state into v_snapshot from public.serial_state_snapshots
    where story_id = p_story_id and chapter = v_sequence - 1;
  if v_snapshot is null then raise exception 'previous memory snapshot missing' using errcode = 'P0001'; end if;
  if not exists (
    select 1 from public.story_review_receipts
    where story_id = p_story_id and user_id = auth.uid() and sequence = v_sequence
      and content_hash = v_hash and reviewed_memory_sequence = v_sequence - 1
      and created_at > now() - interval '1 hour'
  ) then raise exception 'review required' using errcode = 'P0001'; end if;
  if exists (select 1 from public.memory_jobs where story_id = p_story_id and status = 'running') then
    raise exception 'memory update in progress' using errcode = 'P0001';
  end if;
  -- Keep summaries before the edited chapter; summaries from this chapter onward are stale.
  v_outline_cut := strpos(coalesce(v_story.long_term_outline, ''), E'\n第' || v_sequence::text || '章：');
  return query update public.story_segments s set content = trim(p_new_content)
    where s.id = p_segment_id and s.story_id = p_story_id
    returning s.id, s.content, s.sequence;
  delete from public.plot_suggestions suggestion where suggestion.segment_id = p_segment_id;
  perform pg_catalog.set_config('app.serial_maintenance', 'on', true);
  delete from public.lore_cards where story_id = p_story_id and entity_state->>'source' = 'memory-worker';
  delete from public.lore_cards where story_id = p_story_id and name = '全书连续性档案';
  perform pg_catalog.set_config('app.serial_maintenance', 'off', true);
  delete from public.serial_state_snapshots where story_id = p_story_id and chapter >= v_sequence;
  update public.stories set settings = jsonb_set(settings, '{serialState}', v_snapshot, true),
    last_memory_sequence = v_sequence - 1,
    long_term_outline = case when v_sequence > 1 and v_outline_cut > 1 then left(v_story.long_term_outline, v_outline_cut - 1) else null end,
    is_public = false, updated_at = now()
    where id = p_story_id;
  insert into public.memory_jobs(story_id, segment_id, sequence, status, attempts, next_attempt_at)
    select p_story_id, id, sequence, 'retry', 0, now()
    from public.story_segments where story_id = p_story_id and sequence >= v_sequence
    on conflict on constraint memory_jobs_segment_id_key do update set status='retry', attempts=0, locked_at=null,
      last_error=null, next_attempt_at=now(), updated_at=now();
end $$;
revoke all on function public.replace_story_segment(uuid,uuid,text,text) from public, anon;
grant execute on function public.replace_story_segment(uuid,uuid,text,text) to authenticated;
