-- Install the summary table and atomic writer before deploying the paged memory worker.
create table public.story_paragraph_summaries (
  story_id uuid not null references public.stories(id) on delete cascade,
  sequence integer not null check (sequence > 0),
  paragraph_hash text not null check (paragraph_hash ~ '^[0-9a-f]{64}$'),
  primary key (story_id, sequence, paragraph_hash)
);
create index story_paragraph_hash_lookup on public.story_paragraph_summaries(story_id, paragraph_hash);
alter table public.story_paragraph_summaries enable row level security;
revoke all on public.story_paragraph_summaries from public, anon, authenticated;
grant select, insert, delete on public.story_paragraph_summaries to service_role;

create function public.clear_story_paragraph_summaries()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.story_paragraph_summaries where story_id = new.story_id and sequence >= new.sequence;
  return new;
end $$;
create trigger clear_story_paragraphs_after_edit after update of content on public.story_segments
  for each row when (old.content is distinct from new.content) execute function public.clear_story_paragraph_summaries();
revoke execute on function public.clear_story_paragraph_summaries() from public, anon, authenticated;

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
    select p_story_id, v_segment_seq, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(trim(paragraph), 'UTF8')), 'hex')
    from public.story_segments s, lateral regexp_split_to_table(s.content, chr(10) || '[[:space:]]*' || chr(10)) paragraph
    where s.id = p_segment_id and char_length(trim(paragraph)) >= 45
    on conflict do nothing;

  -- 5. Update chapter title
  update public.story_segments
    set title = nullif(trim(p_chapter_title), '')
    where id = p_segment_id;

  -- 5. Update story outline and sequence atomically
  update public.stories
    set long_term_outline    = left(p_updated_outline, 4000),
        settings             = case when v_serial_state is not null then jsonb_set(settings, '{serialState}', v_serial_state, true) else settings end,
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


revoke execute on function public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer) from public, anon, authenticated;
grant execute on function public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer) to service_role;
notify pgrst, 'reload schema';
