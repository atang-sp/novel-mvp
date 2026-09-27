-- Apply server-side creation controls and serialize chapter reservations per story.
create function public.guard_story_premise_size()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.premise is not null and pg_catalog.char_length(new.premise) > 40000 then
    raise exception 'stories_premise_size' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger guard_story_premise_size before insert or update of premise on public.stories
  for each row execute function public.guard_story_premise_size();
revoke execute on function public.guard_story_premise_size() from public, anon, authenticated;
drop policy stories_owner_insert on public.stories;
create policy stories_owner_insert on public.stories for insert to authenticated with check (
  user_id = (select auth.uid()) and exists (
    select 1 from public.adult_terms_acceptances terms
    where terms.user_id = (select auth.uid()) and terms.terms_version = '2026-09-21'
  )
);
create index generation_requests_active_story on public.generation_requests(story_id, reserved_at)
  where kind = 'chapter' and status in ('reserved', 'running', 'refund_pending');
create index generation_batches_active_story on public.generation_batches(story_id, created_at)
  where status in ('reserved', 'running');

create or replace function public.reserve_generation(p_request_id uuid, p_story_id uuid, p_kind text default 'chapter')
returns table(request_id uuid, request_status text, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing public.generation_requests%rowtype; balance integer;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_kind <> 'chapter' then raise exception 'invalid request kind'; end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = uid) then raise exception 'story not found' using errcode = '42501'; end if;
  perform 1 from public.stories where id = p_story_id for update;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then raise exception 'adult terms acceptance required' using errcode = '42501'; end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter' and status in ('reserved','running','refund_pending') and reserved_at > now() - interval '10 minutes' and id <> p_request_id) then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
  if exists(select 1 from public.generation_batches where story_id = p_story_id and status in ('reserved','running') and created_at > now() - interval '10 minutes') then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
  select credits into balance from public.user_balances where user_id = uid for update;
  if not found then raise exception 'account wallet is not initialized' using errcode = 'P0002'; end if;
  select * into existing from public.generation_requests where id = p_request_id;
  if found then
    if existing.user_id <> uid or existing.story_id <> p_story_id or existing.kind <> p_kind then raise exception 'request id conflict'; end if;
    return query select existing.id, existing.status, balance; return;
  end if;
  if balance < 1 then raise exception 'insufficient credits' using errcode = 'P0001'; end if;
  insert into public.generation_requests(id, user_id, story_id, kind) values (p_request_id, uid, p_story_id, p_kind);
  update public.user_balances set credits = credits - 1, total_consumed = total_consumed + 1, updated_at = now() where user_id = uid returning credits into balance;
  insert into public.credit_transactions(user_id, amount, source, request_id) values (uid, -1, 'generation_reserve', p_request_id);
  return query select p_request_id, 'reserved'::text, balance;
end $$;


create or replace function public.reserve_generation_batch(p_batch_id uuid, p_story_id uuid, p_psychology_id uuid, p_action_id uuid, p_plot_id uuid)
returns table(batch_id uuid, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); balance integer; existing public.generation_batches%rowtype;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = uid) then raise exception 'story not found' using errcode = '42501'; end if;
  if cardinality(array[p_psychology_id,p_action_id,p_plot_id]) <> cardinality(array(select distinct x from unnest(array[p_psychology_id,p_action_id,p_plot_id]) x)) then raise exception 'child request ids must be unique'; end if;
  perform 1 from public.stories where id = p_story_id for update;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then raise exception 'adult terms acceptance required' using errcode = '42501'; end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter' and status in ('reserved','running','refund_pending') and reserved_at > now() - interval '10 minutes') then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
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


-- Normalize CRLF/CR and ASCII indentation exactly as paragraphHashes() does.
create function public.story_paragraph_hashes(p_content text)
returns table(paragraph_hash text) language sql immutable set search_path = '' as $$
  select distinct pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(clean.paragraph, 'UTF8')), 'hex')
  from pg_catalog.regexp_split_to_table(
    pg_catalog.replace(pg_catalog.replace(p_content, E'\r\n', E'\n'), E'\r', E'\n'),
    E'\n[ \t]*\n'
  ) raw(paragraph)
  cross join lateral (select pg_catalog.btrim(raw.paragraph, E' \t\n') as paragraph) clean
  where pg_catalog.char_length(clean.paragraph) >= 45;
$$;
revoke all on function public.story_paragraph_hashes(text) from public, anon, authenticated;
grant execute on function public.story_paragraph_hashes(text) to service_role;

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
    select p_story_id, v_segment_seq, hash.paragraph_hash
    from public.story_segments s, lateral public.story_paragraph_hashes(s.content) hash
    where s.id = p_segment_id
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


-- Rebuild prior fingerprints so existing chapters use the same hash contract.
delete from public.story_paragraph_summaries;
insert into public.story_paragraph_summaries(story_id, sequence, paragraph_hash)
select segment.story_id, segment.sequence, hash.paragraph_hash
from public.story_segments segment
join public.stories story on story.id = segment.story_id and segment.sequence <= story.last_memory_sequence
cross join lateral public.story_paragraph_hashes(segment.content) hash
on conflict do nothing;
notify pgrst, 'reload schema';
