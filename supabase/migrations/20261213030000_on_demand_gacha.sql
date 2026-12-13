-- Legacy three-credit batches continue to settle per request.
alter table public.generation_batches
  add column on_demand boolean not null default false,
  add column input_hash text;
alter table public.generation_requests drop constraint generation_requests_cost_check,
  add constraint generation_requests_cost_check check (
    cost > 0 or (cost = 0 and batch_id is not null and kind in ('action','plot'))
  );

create or replace function public.reserve_gacha_round(p_batch_id uuid, p_story_id uuid, p_psychology_id uuid, p_action_id uuid, p_plot_id uuid)
returns table(batch_id uuid, remaining_credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); balance integer; existing public.generation_batches%rowtype;
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not exists(select 1 from public.stories where id = p_story_id and user_id = uid) then raise exception 'story not found' using errcode = '42501'; end if;
  if cardinality(array[p_psychology_id,p_action_id,p_plot_id]) <> cardinality(array(select distinct x from unnest(array[p_psychology_id,p_action_id,p_plot_id]) x)) then raise exception 'child request ids must be unique'; end if;
  perform 1 from public.stories where id = p_story_id and memory_rebuild_from is null for no key update;
  if not found then raise exception 'chapter visibility memory rebuild pending' using errcode = 'P0001'; end if;
  if not exists(select 1 from public.adult_terms_acceptances where user_id = uid and terms_version = '2026-09-21') then raise exception 'adult terms acceptance required' using errcode = '42501'; end if;
  if exists(select 1 from public.generation_requests where story_id = p_story_id and kind = 'chapter' and status in ('reserved','running','refund_pending') and (reserved_at > now() - interval '10 minutes' or cancel_requested_at is not null)) then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
  if exists(select 1 from public.generation_batches where story_id = p_story_id and status in ('reserved','running') and created_at > now() - interval '10 minutes' and id <> p_batch_id) then raise exception 'chapter generation already running' using errcode = 'P0001'; end if;
  select credits into balance from public.user_balances where user_id = uid for update;
  if not found then raise exception 'account wallet is not initialized' using errcode = 'P0002'; end if;
  select * into existing from public.generation_batches where id = p_batch_id;
  if found then
    if not existing.on_demand or existing.user_id <> uid or existing.story_id <> p_story_id
      or not exists(select 1 from public.generation_requests child where child.id=p_psychology_id and child.batch_id=p_batch_id and child.kind='psychology')
      or not exists(select 1 from public.generation_requests child where child.id=p_action_id and child.batch_id=p_batch_id and child.kind='action')
      or not exists(select 1 from public.generation_requests child where child.id=p_plot_id and child.batch_id=p_batch_id and child.kind='plot')
      then raise exception 'batch id conflict'; end if;
    return query select existing.id, balance; return;
  end if;
  if balance < 1 then raise exception 'insufficient credits' using errcode = 'P0001'; end if;
  insert into public.generation_batches(id,user_id,story_id,on_demand) values (p_batch_id,uid,p_story_id,true);
  insert into public.generation_requests(id,user_id,story_id,batch_id,kind,cost) values
    (p_psychology_id,uid,p_story_id,p_batch_id,'psychology',1),(p_action_id,uid,p_story_id,p_batch_id,'action',0),(p_plot_id,uid,p_story_id,p_batch_id,'plot',0);
  update public.user_balances set credits=credits-1,total_consumed=total_consumed+1,updated_at=now() where user_id=uid returning credits into balance;
  insert into public.credit_transactions(user_id,amount,source,request_id) values
    (uid,-1,'generation_reserve',p_psychology_id);
  return query select p_batch_id,balance;
end $$;

revoke all on function public.reserve_gacha_round(uuid,uuid,uuid,uuid,uuid) from public, anon;
grant execute on function public.reserve_gacha_round(uuid,uuid,uuid,uuid,uuid) to authenticated;

-- The server hashes the parsed generation input excluding the variant and child ID.
create function public.claim_gacha_candidate(p_request_id uuid, p_batch_id uuid, p_input_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  req public.generation_requests%rowtype;
  batch public.generation_batches%rowtype;
begin
  select * into strict req from public.generation_requests where id = p_request_id and batch_id = p_batch_id for update;
  if req.status <> 'reserved' then return req.status; end if;
  select * into strict batch from public.generation_batches where id = p_batch_id for update;
  if batch.on_demand then
    if batch.created_at <= now() - interval '10 minutes' then return 'expired'; end if;
    if p_input_hash is null or (batch.input_hash is not null and batch.input_hash <> p_input_hash) then return 'conflict'; end if;
    if exists (select 1 from public.generation_requests where batch_id = p_batch_id and status = 'running') then
      return 'sibling_running';
    end if;
    if batch.input_hash is null then
      update public.generation_batches set input_hash = p_input_hash where id = p_batch_id;
    end if;
  end if;
  return public.mark_generation_running(p_request_id);
end $$;
revoke all on function public.claim_gacha_candidate(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.claim_gacha_candidate(uuid,uuid,text) to service_role;

create or replace function public.settle_generation(p_request_id uuid, p_had_output boolean, p_error_code text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  req public.generation_requests%rowtype;
  had_output boolean;
  final_status text;
  reason text;
  finished_at timestamptz;
  shared_charge boolean;
  refund_id uuid;
  refund_amount integer;
begin
  select * into req from public.generation_requests where id = p_request_id for update;
  if not found then raise exception 'generation request not found'; end if;
  if req.status in ('succeeded', 'failed', 'refunded') then return req.status; end if;

  had_output := req.output_started or (req.cancel_after_seconds is null and coalesce(p_had_output, false));
  final_status := case when had_output then 'succeeded' else 'refunded' end;
  reason := case when req.cancel_requested_at is not null then 'GENERATION_CANCELLED' else p_error_code end;
  -- Serialize sibling settlements, including concurrent cancel and stale cleanup.
  select on_demand into shared_charge from public.generation_batches where id = req.batch_id for update;
  begin
    if not had_output and shared_charge then
      -- Only the last terminal child can refund the single original reservation.
      if not exists (select 1 from public.generation_requests r where r.batch_id = req.batch_id
        and r.id <> req.id and (r.output_started or r.status not in ('failed','refunded'))) then
        select id, cost into strict refund_id, refund_amount from public.generation_requests
          where batch_id = req.batch_id and kind = 'psychology';
      end if;
    elsif not had_output then
      refund_id := req.id;
      refund_amount := req.cost;
    end if;
    if refund_id is not null then
      update public.user_balances set credits = credits + refund_amount, total_consumed = greatest(0, total_consumed - refund_amount), updated_at = now()
        where user_id = req.user_id;
      insert into public.credit_transactions(user_id, amount, source, request_id)
        values (req.user_id, refund_amount, 'generation_refund', refund_id) on conflict (request_id, source) do nothing;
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

notify pgrst, 'reload schema';
