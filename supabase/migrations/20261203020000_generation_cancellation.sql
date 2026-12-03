alter table public.generation_requests
  add column cancel_after_seconds integer check (cancel_after_seconds between 1 and 900),
  add column cancel_requested_at timestamptz;
create index generation_requests_cancellation_pending on public.generation_requests(reserved_at)
  where cancel_requested_at is not null and status in ('reserved', 'running', 'refund_pending');

-- Requests that were cancelled before they entered the credit ledger.
create table public.generation_pre_reservation_cancellations (
  request_id uuid not null,
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  requested_at timestamptz not null,
  primary key (request_id, story_id, user_id)
);
create index generation_pre_reservation_cancellations_user on public.generation_pre_reservation_cancellations(user_id, requested_at);
create index generation_pre_reservation_cancellations_expiry on public.generation_pre_reservation_cancellations(requested_at);
alter table public.generation_pre_reservation_cancellations enable row level security;
revoke all on public.generation_pre_reservation_cancellations from public, anon, authenticated, service_role;
grant select on public.generation_pre_reservation_cancellations to service_role;

alter table public.generation_diagnostics drop constraint generation_diagnostics_event_check;
alter table public.generation_diagnostics add constraint generation_diagnostics_event_check check (event in (
  'server_received', 'preflight_rejected', 'first_prose', 'model_end', 'settlement',
  'browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left',
  'cancel_received', 'cancel_observed'
));

-- Both versions serialize with cancellation on the story row. Only the trusted
-- route can claim a request that supports cancellation, in the debit transaction.
create function public.reserve_chapter_generation(p_request_id uuid, p_story_id uuid, uid uuid, p_max_duration integer)
returns table(request_id uuid, request_status text, remaining_credits integer)
language plpgsql set search_path = '' as $$
declare existing public.generation_requests%rowtype; balance integer;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  perform 1 from public.stories where id = p_story_id and user_id = uid for no key update;
  if not found then raise exception 'story not found' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  if exists (select 1 from public.generation_pre_reservation_cancellations c where c.request_id = p_request_id
      and c.story_id = p_story_id and c.user_id = uid and c.requested_at > now() - interval '14 days') then
    raise exception 'generation cancelled' using errcode = 'P0001';
  end if;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then
    raise exception 'adult terms acceptance required' using errcode = '42501';
  end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter'
      and status in ('reserved','running','refund_pending') and id <> p_request_id
      and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null))
    or exists(select 1 from public.generation_batches where story_id = p_story_id and status in ('reserved','running')
      and created_at > now() - interval '10 minutes') then
    raise exception 'chapter generation already running' using errcode = 'P0001';
  end if;

  select * into existing from public.generation_requests where id = p_request_id;
  if found and (existing.user_id is distinct from uid or existing.story_id is distinct from p_story_id or existing.kind <> 'chapter') then
    raise exception 'request id conflict';
  end if;
  select credits into balance from public.user_balances where user_id = uid for update;
  if not found then raise exception 'account wallet is not initialized' using errcode = 'P0002'; end if;
  if existing.id is not null then
    return query select existing.id, existing.status, balance;
    return;
  end if;
  if balance < 1 then raise exception 'insufficient credits' using errcode = 'P0001'; end if;
  insert into public.generation_requests(id, user_id, story_id, kind, status, started_at, cancel_after_seconds)
    values (p_request_id, uid, p_story_id, 'chapter',
      case when p_max_duration is null then 'reserved' else 'running' end,
      case when p_max_duration is not null then clock_timestamp() end, p_max_duration);
  update public.user_balances set credits = credits - 1, total_consumed = total_consumed + 1, updated_at = now()
    where user_id = uid returning credits into balance;
  insert into public.credit_transactions(user_id, amount, source, request_id) values (uid, -1, 'generation_reserve', p_request_id);
  return query select p_request_id, case when p_max_duration is null then 'reserved' else 'claimed' end, balance;
end $$;
revoke all on function public.reserve_chapter_generation(uuid, uuid, uuid, integer) from public, anon, authenticated, service_role;

create or replace function public.reserve_generation(p_request_id uuid, p_story_id uuid, p_kind text default 'chapter')
returns table(request_id uuid, request_status text, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind <> 'chapter' then raise exception 'invalid request kind'; end if;
  return query select * from public.reserve_chapter_generation(p_request_id, p_story_id, auth.uid(), null);
end $$;

create function public.reserve_cancellable_generation(p_request_id uuid, p_story_id uuid, p_user_id uuid, p_max_duration integer)
returns text language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  if p_max_duration is null then raise exception 'missing duration'; end if;
  select request_status into result from public.reserve_chapter_generation(p_request_id, p_story_id, p_user_id, p_max_duration);
  return result;
exception when raise_exception then
  if sqlerrm = 'generation cancelled' then return 'cancelled'; end if;
  raise;
end $$;

create or replace function public.reserve_generation_batch(p_batch_id uuid, p_story_id uuid, p_psychology_id uuid, p_action_id uuid, p_plot_id uuid)
returns table(batch_id uuid, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); balance integer; existing public.generation_batches%rowtype;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = uid) then raise exception 'story not found' using errcode = '42501'; end if;
  if cardinality(array[p_psychology_id,p_action_id,p_plot_id]) <> cardinality(array(select distinct x from unnest(array[p_psychology_id,p_action_id,p_plot_id]) x)) then raise exception 'child request ids must be unique'; end if;
  perform 1 from public.stories where id = p_story_id for no key update;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then raise exception 'adult terms acceptance required' using errcode = '42501'; end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter' and status in ('reserved','running','refund_pending') and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null)) then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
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


create function public.request_generation_cancellation(p_request_id uuid, p_story_id uuid, p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  req public.generation_requests%rowtype;
  previous public.generation_pre_reservation_cancellations%rowtype;
  received_at timestamptz;
begin
  perform 1 from public.stories where id = p_story_id and user_id = p_user_id for no key update;
  if not found then return jsonb_build_object('error', 'STORY_NOT_FOUND'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  if exists (select 1 from public.generation_diagnostics where request_id = p_request_id and
      (story_id <> p_story_id or user_id <> p_user_id or (event = 'server_received' and outcome = 'candidate')))
    or exists (select 1 from public.generation_batches where id = p_request_id) then
    return jsonb_build_object('error', 'CANCELLATION_NOT_ALLOWED');
  end if;
  select * into req from public.generation_requests where id = p_request_id for update;
  if found then
    if req.user_id is distinct from p_user_id or req.story_id is distinct from p_story_id or req.kind <> 'chapter' then
      return jsonb_build_object('error', 'CANCELLATION_NOT_ALLOWED');
    end if;
    if req.status in ('succeeded', 'failed', 'refunded') then
      return jsonb_build_object('result',
        case when req.cancel_requested_at is not null then 'cancelled' else 'already_settled' end, 'ledgerStatus', req.status);
    end if;
    if req.cancel_after_seconds is null then return jsonb_build_object('error', 'CANCELLATION_NOT_SUPPORTED'); end if;
    if req.cancel_requested_at is not null then
      return jsonb_build_object('result', 'requested', 'ledgerStatus', req.status);
    end if;
    received_at := clock_timestamp();
    update public.generation_requests set cancel_requested_at = received_at where id = p_request_id;
    perform public.record_generation_diagnostic(p_request_id, p_story_id, p_user_id, 'cancel_received', received_at, null, null, null, null);
  else
    select * into previous from public.generation_pre_reservation_cancellations
      where request_id = p_request_id and story_id = p_story_id and user_id = p_user_id;
    if found and previous.requested_at > now() - interval '14 days' then
      return jsonb_build_object('result', 'cancelled', 'ledgerStatus', null);
    end if;

    -- Lock only new tombstones per user so concurrent requests on separate
    -- stories cannot all pass the rolling limit.
    perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 1));
    if (select count(*) from public.generation_pre_reservation_cancellations
        where user_id = p_user_id and requested_at > now() - interval '1 hour') >= 20 then
      return jsonb_build_object('error', 'CANCELLATION_RATE_LIMITED');
    end if;
    received_at := clock_timestamp();
    insert into public.generation_pre_reservation_cancellations(request_id, story_id, user_id, requested_at)
      values (p_request_id, p_story_id, p_user_id, received_at)
      on conflict (request_id, story_id, user_id) do update set requested_at = excluded.requested_at;
  end if;
  return jsonb_build_object('result', case when req.id is null then 'cancelled' else 'requested' end, 'ledgerStatus', req.status);
end $$;

-- Use the same row lock for the first prose, cancellation, and settlement.
create function public.confirm_generation_prose(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare req public.generation_requests%rowtype;
begin
  select * into req from public.generation_requests where id = p_request_id for update;
  if not found or req.status <> 'running' or req.cancel_after_seconds is null or req.cancel_requested_at is not null then
    return jsonb_build_object('confirmed', false, 'cancelRequestedAt', req.cancel_requested_at);
  end if;
  update public.generation_requests set output_started = true, updated_at = now()
    where id = p_request_id and not output_started;
  return jsonb_build_object('confirmed', true);
end $$;

-- Preserve the old RPC and ledger states. Only the server marker determines
-- usable output for cancellable requests. Keep the row lock on refund failure.
create or replace function public.settle_generation(p_request_id uuid, p_had_output boolean, p_error_code text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  req public.generation_requests%rowtype;
  had_output boolean;
  final_status text;
  reason text;
  finished_at timestamptz;
begin
  select * into req from public.generation_requests where id = p_request_id for update;
  if not found then raise exception 'generation request not found'; end if;
  if req.status in ('succeeded', 'failed', 'refunded') then return req.status; end if;

  had_output := req.output_started or (req.cancel_after_seconds is null and coalesce(p_had_output, false));
  final_status := case when had_output then 'succeeded' else 'refunded' end;
  reason := case when req.cancel_requested_at is not null then 'GENERATION_CANCELLED' else p_error_code end;
  begin
    if not had_output then
      update public.user_balances set credits = credits + req.cost, total_consumed = greatest(0, total_consumed - req.cost), updated_at = now()
        where user_id = req.user_id;
      insert into public.credit_transactions(user_id, amount, source, request_id)
        values (req.user_id, req.cost, 'generation_refund', req.id) on conflict (request_id, source) do nothing;
    end if;
    finished_at := clock_timestamp();
    update public.generation_requests set status = final_status, output_started = had_output, error_code = reason,
      settled_at = finished_at, updated_at = finished_at where id = p_request_id;
    update public.generation_batches b set status = 'settled', updated_at = now() where b.id = req.batch_id
      and not exists (select 1 from public.generation_requests r where r.batch_id = b.id and r.status not in ('succeeded', 'failed', 'refunded'));
  exception when others then
    final_status := case when had_output then 'running' else 'refund_pending' end;
    update public.generation_requests set status = final_status, output_started = had_output,
      error_code = left(sqlerrm, 200), updated_at = now() where id = p_request_id;
    return final_status;
  end;
  if req.cancel_after_seconds is not null and req.story_id is not null then
    insert into public.generation_diagnostics(request_id, story_id, user_id, event, observed_at, outcome, code)
      values (req.id, req.story_id, req.user_id, 'settlement', finished_at, final_status,
        case when req.cancel_requested_at is not null then 'GENERATION_CANCELLED' end)
      on conflict do nothing;
  end if;
  return final_status;
end $$;

create function public.settle_cancellable_generation(p_request_id uuid, p_error_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare final_status text;
begin
  final_status := public.settle_generation(p_request_id, false, p_error_code);
  return (select jsonb_build_object('ledgerStatus', final_status, 'cancelRequestedAt', cancel_requested_at)
    from public.generation_requests where id = p_request_id);
end $$;

create function public.due_generation_cancellations()
returns table(id uuid) language sql stable security definer set search_path = '' as $$
  select r.id from public.generation_requests r
  where r.cancel_requested_at is not null and r.status in ('reserved', 'running', 'refund_pending')
    and r.reserved_at + make_interval(secs => r.cancel_after_seconds + 5) <= now()
  order by r.reserved_at limit 20;
$$;

revoke all on function public.reserve_cancellable_generation(uuid, uuid, uuid, integer),
  public.request_generation_cancellation(uuid, uuid, uuid), public.confirm_generation_prose(uuid),
  public.settle_cancellable_generation(uuid, text), public.due_generation_cancellations()
  from public, anon, authenticated;
grant execute on function public.reserve_cancellable_generation(uuid, uuid, uuid, integer),
  public.request_generation_cancellation(uuid, uuid, uuid), public.confirm_generation_prose(uuid),
  public.settle_cancellable_generation(uuid, text), public.due_generation_cancellations() to service_role;

-- Keep active in sync with chapter and batch reservation.
create or replace function public.story_generation_status(p_story_id uuid, p_request_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'active', (
      select to_jsonb(blocker) from (
        select r.id, 'chapter' as kind, r.status, r.reserved_at as "startedAt",
          r.cancel_after_seconds is not null as "canCancel", r.cancel_requested_at is not null as "cancelRequested"
        from public.generation_requests r
        where r.story_id = s.id and r.user_id = s.user_id and r.kind = 'chapter'
          and r.status in ('reserved', 'running', 'refund_pending')
          and (r.reserved_at > now() - interval '10 minutes' or r.cancel_requested_at is not null)
        union all
        select b.id, 'batch', b.status, b.created_at, false, false
        from public.generation_batches b
        where b.story_id = s.id and b.user_id = s.user_id
          and b.status in ('reserved', 'running') and b.created_at > now() - interval '10 minutes'
      ) blocker order by blocker."startedAt" desc, blocker.id limit 1
    ),
    'attempt', coalesce((
      select jsonb_build_object('id', r.id, 'status', r.status, 'cancellation', case
        when r.status in ('succeeded', 'failed', 'refunded') then
          case when r.cancel_requested_at is not null then 'cancelled' else 'already_settled' end
        when r.cancel_requested_at is not null then 'requested'
        end)
      from public.generation_requests r
      where r.id = p_request_id and r.story_id = s.id and r.user_id = s.user_id
    ), (
      select jsonb_build_object('id', c.request_id, 'status', null, 'cancellation', 'cancelled')
      from public.generation_pre_reservation_cancellations c
      where c.request_id = p_request_id and c.story_id = s.id and c.user_id = s.user_id
        and c.requested_at > now() - interval '14 days'
    ))
  )
  from public.stories s where s.id = p_story_id and s.user_id = (select auth.uid());
$$;

create or replace function public.cleanup_generation_diagnostics()
returns void language sql set search_path = '' as $$
  delete from public.generation_diagnostics where recorded_at < now() - interval '14 days';
  delete from public.generation_pre_reservation_cancellations where requested_at < now() - interval '14 days';
$$;

create function public.read_generation_cancellation(p_request_id uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select cancel_requested_at from public.generation_requests where id = p_request_id;
$$;
revoke all on function public.read_generation_cancellation(uuid) from public, anon, authenticated;
grant execute on function public.read_generation_cancellation(uuid) to service_role;

notify pgrst, 'reload schema';
