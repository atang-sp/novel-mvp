-- Keep the continuity and review gates effective for direct Data API requests.
-- Trusted service-role workers and security-definer maintenance RPCs retain access.
revoke insert, update on public.stories from authenticated;
grant insert (user_id, title, premise, settings) on public.stories to authenticated;
grant update (title, premise, public_summary, adults_confirmed, consent_confirmed, is_public, published_at, updated_at) on public.stories to authenticated;
revoke update, delete on public.story_segments from authenticated;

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
    select max(sequence) into v_last_chapter from public.story_segments where story_id = new.id;
    v_state := new.settings->'serialState';
    if v_last_chapter is null or new.last_memory_sequence is distinct from v_last_chapter
       or v_state is null or v_state->>'version' is distinct from '1'
       or v_state->>'lastReviewedChapter' is distinct from v_last_chapter::text then
      raise exception 'public sharing requires reviewed serial memory' using errcode = 'P0001';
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

create trigger guard_serial_story_publication_before_update
  before update of is_public on public.stories
  for each row execute function public.guard_serial_story_publication();
revoke execute on function public.guard_serial_story_publication() from public, anon, authenticated;

create or replace function public.guard_reviewed_segment_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_story public.stories%rowtype;
  v_hash text;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'authenticated' then return new; end if;
  select * into v_story from public.stories where id = new.story_id for update;
  if not found or v_story.user_id <> auth.uid() then
    raise exception 'story not owned' using errcode = '42501';
  end if;
  if new.content is null or char_length(new.content) < 10 or char_length(new.content) > 50000
     or new.sequence <> v_story.last_memory_sequence + 1
     or v_story.settings->'serialState'->>'lastReviewedChapter' is distinct from v_story.last_memory_sequence::text
     or v_story.settings->'serialState'->'localArc'->>'dueChapter' is distinct from '5'
     or (v_story.last_memory_sequence = 0 and v_story.settings->'serialState'->'localArc'->'resolvedBy' is not null)
     or jsonb_typeof(v_story.settings->'serialState'->'chapterPlans') is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(v_story.settings->'serialState'->'chapterPlans') plan where plan->>'chapter' = new.sequence::text) then
    raise exception 'chapter continuity context is not ready' using errcode = 'P0001';
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new.content, 'UTF8')), 'hex');
  if not exists (
    select 1 from public.story_review_receipts receipt
    where receipt.story_id = new.story_id and receipt.user_id = v_story.user_id
      and receipt.sequence = new.sequence and receipt.content_hash = v_hash
      and receipt.reviewed_memory_sequence = v_story.last_memory_sequence
      and receipt.created_at > now() - interval '1 hour'
  ) then
    raise exception 'chapter review receipt required' using errcode = 'P0001';
  end if;
  return new;
end
$$;

create trigger guard_reviewed_segment_before_insert
  before insert on public.story_segments
  for each row execute function public.guard_reviewed_segment_insert();
revoke execute on function public.guard_reviewed_segment_insert() from public, anon, authenticated;

create or replace function public.guard_continuity_lore_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(auth.jwt()->>'role', '') = 'authenticated' and pg_catalog.current_setting('app.serial_maintenance', true) is distinct from 'on'
       and old.normalized_name = lower('全书连续性档案') then
      raise exception 'continuity memory is worker-managed' using errcode = '42501';
    end if;
    return old;
  end if;
  if coalesce(auth.jwt()->>'role', '') = 'authenticated' then
    if lower(trim(new.name)) = lower('全书连续性档案') then
      raise exception 'continuity memory is worker-managed' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' then
      if old.normalized_name = lower('全书连续性档案') then
        raise exception 'continuity memory is worker-managed' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end
$$;

create trigger guard_continuity_lore_card_before_write
  before insert or update or delete on public.lore_cards
  for each row execute function public.guard_continuity_lore_card();
revoke execute on function public.guard_continuity_lore_card() from public, anon, authenticated;
