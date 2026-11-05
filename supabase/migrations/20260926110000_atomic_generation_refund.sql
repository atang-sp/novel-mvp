-- Keep the existing settlement signature for deployed callers. The locked row is authoritative.
create or replace function public.settle_generation(p_request_id uuid, p_had_output boolean, p_error_code text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare req public.generation_requests%rowtype; v_had_output boolean := false;
begin
  select * into req from public.generation_requests where id=p_request_id for update;
  if not found then raise exception 'generation request not found'; end if;
  if req.status in ('succeeded','failed','refunded') then return req.status; end if;
  v_had_output := req.output_started or coalesce(p_had_output, false);
  if v_had_output then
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
  if v_had_output then
    update public.generation_requests set status='running',output_started=true,error_code=left(sqlerrm,200),updated_at=now() where id=p_request_id;
    return 'running';
  end if;
  update public.generation_requests set status='refund_pending',error_code=left(sqlerrm,200),updated_at=now() where id=p_request_id;
  return 'refund_pending';
end $$;

create or replace function public.refund_reserved_generation(p_request_id uuid, p_user_id uuid, p_batch_id uuid, p_error_code text)
returns text language plpgsql security definer set search_path = '' as $$
declare req public.generation_requests%rowtype;
begin
  select * into req from public.generation_requests where id=p_request_id for update;
  if not found or req.user_id is distinct from p_user_id or req.batch_id is distinct from p_batch_id then
    raise exception 'invalid reservation' using errcode='42501';
  end if;
  if req.status = 'refunded' then return 'already_refunded'; end if;
  if req.status <> 'reserved' then return req.status; end if;
  return public.settle_generation(p_request_id, false, p_error_code);
end $$;
revoke all on function public.refund_reserved_generation(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.refund_reserved_generation(uuid,uuid,uuid,text) to service_role;
notify pgrst, 'reload schema';
