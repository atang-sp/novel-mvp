-- Trusted empty-database baseline. This project intentionally has no legacy-data path.
begin;

create extension if not exists pgcrypto;

create table public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  premise text,
  settings jsonb not null default '{}'::jsonb,
  long_term_outline text,
  last_memory_sequence integer not null default 0 check (last_memory_sequence >= 0),
  is_public boolean not null default false,
  public_summary text check (public_summary is null or char_length(public_summary) between 1 and 1000),
  adults_confirmed boolean not null default false,
  consent_confirmed boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_public or (adults_confirmed and consent_confirmed and public_summary is not null))
);

create table public.story_segments (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  sequence integer not null check (sequence > 0),
  title text check (title is null or char_length(title) <= 100),
  prompt_used text,
  content text not null check (char_length(content) > 0),
  model text not null,
  created_at timestamptz not null default now(),
  unique (story_id, sequence)
);

create table public.story_drafts (
  id uuid primary key,
  story_id uuid not null unique references public.stories(id) on delete cascade,
  sequence integer not null check (sequence > 0),
  prompt text not null default '',
  content text not null default '',
  revision bigint not null default 1 check (revision > 0),
  device_id text not null check (char_length(device_id) between 1 and 200),
  updated_at timestamptz not null default now()
);

create table public.lore_cards (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  normalized_name text generated always as (lower(trim(name))) stored,
  aliases text[] not null default '{}',
  category text not null check (category in ('character', 'item', 'location', 'rule')),
  content text not null check (char_length(content) between 1 and 10000),
  entity_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (story_id, normalized_name)
);

create table public.invitation_codes (
  code text primary key check (char_length(code) >= 22),
  max_uses integer not null default 1 check (max_uses > 0),
  used_count integer not null default 0 check (used_count between 0 and max_uses),
  initial_credits integer not null default 20 check (initial_credits between 0 and 100000),
  expires_at timestamptz,
  disabled_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.invite_redemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  code text not null references public.invitation_codes(code),
  credits integer not null check (credits >= 0),
  redeemed_at timestamptz not null default now()
);

create table public.user_balances (
  user_id uuid primary key references auth.users(id) on delete cascade,
  credits integer not null default 0 check (credits >= 0),
  total_consumed integer not null default 0 check (total_consumed >= 0),
  updated_at timestamptz not null default now()
);

create table public.generation_batches (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  status text not null default 'reserved' check (status in ('reserved', 'running', 'settled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.generation_requests (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  batch_id uuid references public.generation_batches(id) on delete set null,
  kind text not null check (kind in ('chapter', 'psychology', 'action', 'plot')),
  cost integer not null default 1 check (cost > 0),
  status text not null default 'reserved' check (status in ('reserved', 'running', 'succeeded', 'failed', 'refunded', 'refund_pending')),
  output_started boolean not null default false,
  error_code text,
  reserved_at timestamptz not null default now(),
  started_at timestamptz,
  settled_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount integer not null check (amount <> 0),
  source text not null check (source in ('invite', 'generation_reserve', 'generation_refund', 'admin_grant', 'sso_grant')),
  request_id uuid references public.generation_requests(id),
  reference_key text,
  created_at timestamptz not null default now(),
  unique (request_id, source),
  unique (user_id, source, reference_key)
);

create table public.memory_jobs (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  segment_id uuid not null unique references public.story_segments(id) on delete cascade,
  sequence integer not null check (sequence > 0),
  status text not null default 'queued' check (status in ('queued', 'running', 'retry', 'succeeded', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index memory_jobs_claim_idx on public.memory_jobs(status, next_attempt_at, created_at);

create table public.plot_suggestions (
  segment_id uuid primary key references public.story_segments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  suggestions jsonb not null check (jsonb_typeof(suggestions) = 'array'),
  created_at timestamptz not null default now()
);

create table public.user_feedbacks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  feedback_type text not null check (feedback_type in ('thumbs_up', 'thumbs_down', 'text')),
  content text not null default '' check (char_length(content) <= 1000),
  created_at timestamptz not null default now()
);

create table public.external_identities (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  external_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  username text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, external_id),
  unique (provider, user_id)
);

create table public.sso_nonces (
  nonce_hash text primary key check (nonce_hash ~ '^[a-f0-9]{64}$'),
  provider text not null check (provider = 'discourse'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.identity_binding_intents (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  external_id text not null,
  email text not null,
  username text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, external_id)
);

create table public.public_story_reports (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  reason text not null check (reason in ('underage', 'nonconsensual', 'illegal', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  ip_hash text not null,
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  created_at timestamptz not null default now()
);

create table public.system_configs (
  key text primary key check (key in ('ACTIVE_AI_PROVIDER')),
  value text not null check (value in ('opencode', 'google')),
  updated_at timestamptz not null default now()
);

create table public.rate_limits (
  scope text not null,
  subject_hash text not null,
  window_start timestamptz not null,
  hits integer not null default 1 check (hits > 0),
  primary key (scope, subject_hash, window_start)
);

create table public.adult_terms_acceptances (
  user_id uuid primary key references auth.users(id) on delete cascade,
  terms_version text not null,
  accepted_at timestamptz not null default now()
);

-- Every table is closed by default. Owner policies are deliberately explicit.
alter table public.stories enable row level security;
alter table public.story_segments enable row level security;
alter table public.story_drafts enable row level security;
alter table public.lore_cards enable row level security;
alter table public.invitation_codes enable row level security;
alter table public.invite_redemptions enable row level security;
alter table public.user_balances enable row level security;
alter table public.generation_batches enable row level security;
alter table public.generation_requests enable row level security;
alter table public.credit_transactions enable row level security;
alter table public.memory_jobs enable row level security;
alter table public.plot_suggestions enable row level security;
alter table public.user_feedbacks enable row level security;
alter table public.external_identities enable row level security;
alter table public.sso_nonces enable row level security;
alter table public.identity_binding_intents enable row level security;
alter table public.public_story_reports enable row level security;
alter table public.system_configs enable row level security;
alter table public.rate_limits enable row level security;
alter table public.adult_terms_acceptances enable row level security;

create policy stories_owner_select on public.stories for select to authenticated using (user_id = (select auth.uid()));
create policy stories_owner_insert on public.stories for insert to authenticated with check (user_id = (select auth.uid()));
create policy stories_owner_update on public.stories for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy stories_owner_delete on public.stories for delete to authenticated using (user_id = (select auth.uid()));

create policy segments_owner_select on public.story_segments for select to authenticated using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));
create policy segments_owner_insert on public.story_segments for insert to authenticated with check (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));
create policy segments_owner_update on public.story_segments for update to authenticated using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))) with check (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));
create policy segments_owner_delete on public.story_segments for delete to authenticated using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));

create policy drafts_owner_select on public.story_drafts for select to authenticated using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));
create policy lore_owner_all on public.lore_cards for all to authenticated using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))) with check (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));
create policy balance_owner_select on public.user_balances for select to authenticated using (user_id = (select auth.uid()));
create policy requests_owner_select on public.generation_requests for select to authenticated using (user_id = (select auth.uid()));
create policy batches_owner_select on public.generation_batches for select to authenticated using (user_id = (select auth.uid()));
create policy transactions_owner_select on public.credit_transactions for select to authenticated using (user_id = (select auth.uid()));
create policy memory_owner_select on public.memory_jobs for select to authenticated using (exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid())));
create policy suggestions_owner_select on public.plot_suggestions for select to authenticated using (user_id = (select auth.uid()));
create policy feedback_owner_insert on public.user_feedbacks for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.stories s where s.id = story_id and (s.user_id = (select auth.uid()) or s.is_public)));
create policy identities_owner_select on public.external_identities for select to authenticated using (user_id = (select auth.uid()));
create policy terms_owner_all on public.adult_terms_acceptances for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Supabase grants broad table privileges to API roles by default. Remove those
-- defaults before granting only the operations backed by the policies above.
revoke all privileges on table
  public.stories,
  public.story_segments,
  public.story_drafts,
  public.lore_cards,
  public.invitation_codes,
  public.invite_redemptions,
  public.user_balances,
  public.generation_batches,
  public.generation_requests,
  public.credit_transactions,
  public.memory_jobs,
  public.plot_suggestions,
  public.user_feedbacks,
  public.external_identities,
  public.sso_nonces,
  public.identity_binding_intents,
  public.public_story_reports,
  public.system_configs,
  public.rate_limits,
  public.adult_terms_acceptances
from anon, authenticated;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.stories, public.story_segments, public.lore_cards to authenticated;
grant select on public.story_drafts to authenticated;
grant select on public.user_balances, public.generation_requests, public.generation_batches, public.credit_transactions, public.memory_jobs, public.plot_suggestions, public.external_identities to authenticated;
grant insert on public.user_feedbacks to authenticated;
grant select, insert, update on public.adult_terms_acceptances to authenticated;

create or replace function public.reject_ledger_mutation() returns trigger
language plpgsql set search_path = '' as $$ begin raise exception 'credit ledger is immutable'; end $$;
create trigger credit_transactions_immutable before update or delete on public.credit_transactions for each row execute function public.reject_ledger_mutation();

create or replace function public.initialize_registered_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  invite_code text := upper(trim(new.raw_user_meta_data ->> 'invite_code'));
  invite public.invitation_codes%rowtype;
begin
  if invite_code is null or invite_code = '' then raise exception 'a valid invitation code is required'; end if;
  select * into invite from public.invitation_codes where code = invite_code for update;
  if not found or invite.disabled_at is not null or (invite.expires_at is not null and invite.expires_at <= now()) or invite.used_count >= invite.max_uses then
    raise exception 'invitation code is invalid, expired, disabled, or exhausted';
  end if;
  update public.invitation_codes set used_count = used_count + 1 where code = invite.code;
  insert into public.user_balances(user_id, credits) values (new.id, invite.initial_credits);
  insert into public.invite_redemptions(user_id, code, credits) values (new.id, invite.code, invite.initial_credits);
  if invite.initial_credits > 0 then
    insert into public.credit_transactions(user_id, amount, source, reference_key) values (new.id, invite.initial_credits, 'invite', invite.code);
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.initialize_registered_user();

create or replace function public.queue_memory_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.memory_jobs(story_id, segment_id, sequence) values (new.story_id, new.id, new.sequence) on conflict (segment_id) do nothing;
  return new;
end $$;
create trigger on_segment_created after insert on public.story_segments for each row execute function public.queue_memory_job();

create or replace function public.reserve_generation(p_request_id uuid, p_story_id uuid, p_kind text default 'chapter')
returns table(request_id uuid, request_status text, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); existing public.generation_requests%rowtype; balance integer;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_kind <> 'chapter' then raise exception 'invalid request kind'; end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = uid) then raise exception 'story not found' using errcode = '42501'; end if;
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
  select credits into balance from public.user_balances where user_id = uid for update;
  if not found then raise exception 'account wallet is not initialized' using errcode = 'P0002'; end if;
  select * into existing from public.generation_batches where id = p_batch_id;
  if found then
    if existing.user_id <> uid or existing.story_id <> p_story_id then raise exception 'batch id conflict'; end if;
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

create or replace function public.consume_reserved_generation(p_request_id uuid, p_batch_id uuid, p_story_id uuid, p_kind text)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); req public.generation_requests%rowtype;
begin
  select * into req from public.generation_requests where id=p_request_id for update;
  if not found or uid is null or req.user_id<>uid or req.story_id<>p_story_id or req.batch_id<>p_batch_id or req.kind<>p_kind then raise exception 'invalid reservation' using errcode='42501'; end if;
  return req.status;
end $$;

create or replace function public.mark_generation_running(p_request_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare state text;
begin
  update public.generation_requests set status='running',started_at=coalesce(started_at,now()),updated_at=now() where id=p_request_id and status='reserved' returning status into state;
  if state is not null then
    update public.generation_batches set status='running',updated_at=now() where id=(select batch_id from public.generation_requests where id=p_request_id) and status='reserved';
    return 'claimed';
  end if;
  select status into state from public.generation_requests where id=p_request_id;
  if state is null then raise exception 'generation request not found'; end if;
  return state;
end $$;

create or replace function public.settle_generation(p_request_id uuid, p_had_output boolean, p_error_code text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare req public.generation_requests%rowtype;
begin
  select * into req from public.generation_requests where id=p_request_id for update;
  if not found then raise exception 'generation request not found'; end if;
  if req.status in ('succeeded','failed','refunded') then return req.status; end if;
  if p_had_output then
    update public.generation_requests set status='succeeded',output_started=true,error_code=p_error_code,settled_at=now(),updated_at=now() where id=p_request_id;
    update public.generation_batches b set status='settled',updated_at=now() where b.id=req.batch_id and not exists(select 1 from public.generation_requests r where r.batch_id=b.id and r.status not in ('succeeded','failed','refunded'));
    return 'succeeded';
  end if;
  update public.user_balances set credits=credits+req.cost,total_consumed=greatest(0,total_consumed-req.cost),updated_at=now() where user_id=req.user_id;
  insert into public.credit_transactions(user_id,amount,source,request_id) values(req.user_id,req.cost,'generation_refund',req.id) on conflict (request_id,source) do nothing;
  update public.generation_requests set status='refunded',error_code=p_error_code,settled_at=now(),updated_at=now() where id=p_request_id;
  update public.generation_batches b set status='settled',updated_at=now() where b.id=req.batch_id and not exists(select 1 from public.generation_requests r where r.batch_id=b.id and r.status not in ('succeeded','failed','refunded'));
  return 'refunded';
exception when others then
  if p_had_output then
    update public.generation_requests set status='running',output_started=true,error_code=left(sqlerrm,200),updated_at=now() where id=p_request_id;
    return 'running';
  end if;
  update public.generation_requests set status='refund_pending',error_code=left(sqlerrm,200),updated_at=now() where id=p_request_id;
  return 'refund_pending';
end $$;

create or replace function public.mark_generation_output(p_request_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.generation_requests set output_started=true,updated_at=now() where id=p_request_id and status='running' and not output_started;
$$;

create or replace function public.save_story_draft(p_story_id uuid,p_id uuid,p_sequence integer,p_prompt text,p_content text,p_device_id text,p_expected_revision bigint)
returns table(saved boolean, conflict boolean, id uuid, sequence integer, prompt text, content text, revision bigint, device_id text, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare uid uuid:=auth.uid(); current public.story_drafts%rowtype;
begin
  if uid is null or not exists(select 1 from public.stories where public.stories.id=p_story_id and user_id=uid) then raise exception 'story not found' using errcode='42501'; end if;
  select * into current from public.story_drafts d where d.story_id=p_story_id for update;
  if not found then
    if p_expected_revision <> 0 then return query select false,true,null::uuid,null::integer,null::text,null::text,null::bigint,null::text,null::timestamptz; return; end if;
    insert into public.story_drafts(id,story_id,sequence,prompt,content,device_id) values(p_id,p_story_id,p_sequence,left(p_prompt,4000),left(p_content,50000),p_device_id) returning * into current;
    return query select true,false,current.id,current.sequence,current.prompt,current.content,current.revision,current.device_id,current.updated_at; return;
  end if;
  if current.revision <> p_expected_revision or current.id <> p_id then
    return query select false,true,current.id,current.sequence,current.prompt,current.content,current.revision,current.device_id,current.updated_at; return;
  end if;
  update public.story_drafts d set sequence=p_sequence,prompt=left(p_prompt,4000),content=left(p_content,50000),device_id=p_device_id,revision=d.revision+1,updated_at=now() where d.story_id=p_story_id returning * into current;
  return query select true,false,current.id,current.sequence,current.prompt,current.content,current.revision,current.device_id,current.updated_at;
end $$;

create or replace function public.delete_story_draft(p_story_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.stories where id=p_story_id and user_id=auth.uid()) then raise exception 'story not found' using errcode='42501'; end if;
  delete from public.story_drafts where story_id=p_story_id;
end $$;

create or replace function public.check_rate_limit(p_scope text,p_subject_hash text,p_window_seconds integer,p_limit integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare bucket timestamptz; count_now integer;
begin
  if p_window_seconds < 1 or p_limit < 1 then raise exception 'invalid rate limit'; end if;
  bucket := to_timestamp(floor(extract(epoch from now())/p_window_seconds)*p_window_seconds);
  insert into public.rate_limits(scope,subject_hash,window_start,hits) values(p_scope,p_subject_hash,bucket,1)
  on conflict(scope,subject_hash,window_start) do update set hits=public.rate_limits.hits+1 returning hits into count_now;
  return count_now <= p_limit;
end $$;

create or replace function public.claim_memory_job()
returns setof public.memory_jobs language plpgsql security definer set search_path = '' as $$
declare picked uuid;
begin
  update public.memory_jobs set status='retry',locked_at=null,next_attempt_at=now(),updated_at=now()
    where status='running' and locked_at < now()-interval '10 minutes' and attempts<5;
  select j.id into picked from public.memory_jobs j
    where j.status in ('queued','retry') and j.next_attempt_at<=now() and j.attempts<5
      and j.sequence = (select s.last_memory_sequence + 1 from public.stories s where s.id=j.story_id)
      and not exists(select 1 from public.memory_jobs earlier where earlier.story_id=j.story_id and earlier.sequence<j.sequence and earlier.status<>'succeeded')
    order by j.created_at for update skip locked limit 1;
  if picked is null then return; end if;
  return query update public.memory_jobs set status='running',attempts=attempts+1,locked_at=now(),updated_at=now() where id=picked returning *;
end $$;

create or replace function public.service_grant_credit(p_user_id uuid,p_amount integer,p_source text,p_reference_key text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_amount<=0 or p_source not in ('admin_grant','sso_grant') then raise exception 'invalid credit grant'; end if;
  insert into public.credit_transactions(user_id,amount,source,reference_key) values(p_user_id,p_amount,p_source,p_reference_key) on conflict(user_id,source,reference_key) do nothing;
  if found then update public.user_balances set credits=credits+p_amount,updated_at=now() where user_id=p_user_id; end if;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.reserve_generation(uuid,uuid,text), public.reserve_generation_batch(uuid,uuid,uuid,uuid,uuid), public.consume_reserved_generation(uuid,uuid,uuid,text), public.save_story_draft(uuid,uuid,integer,text,text,text,bigint), public.delete_story_draft(uuid) to authenticated;
grant execute on function public.mark_generation_running(uuid), public.mark_generation_output(uuid), public.settle_generation(uuid,boolean,text), public.claim_memory_job(), public.check_rate_limit(text,text,integer,integer), public.service_grant_credit(uuid,integer,text,text) to service_role;

insert into public.system_configs(key,value) values('ACTIVE_AI_PROVIDER','opencode');

notify pgrst, 'reload schema';
commit;
