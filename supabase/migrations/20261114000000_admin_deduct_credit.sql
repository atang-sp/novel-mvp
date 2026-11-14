begin;

-- Extend credit_transactions.source to allow admin_deduct
alter table public.credit_transactions
  drop constraint if exists credit_transactions_source_check;

alter table public.credit_transactions
  add constraint credit_transactions_source_check
  check (source in ('invite', 'generation_reserve', 'generation_refund', 'admin_grant', 'sso_grant', 'admin_deduct'));

-- RPC: admin deducts credits from a user (service_role only)
create or replace function public.service_deduct_credit(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_admin_id text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_credits integer;
begin
  if p_amount <= 0 then raise exception 'deduct amount must be positive'; end if;
  if p_reason is null or p_reason = '' then raise exception 'reason is required for deduction'; end if;

  select credits into current_credits
    from public.user_balances
    where user_id = p_user_id
    for update;

  if not found then raise exception 'user balance not found'; end if;
  if current_credits < p_amount then raise exception 'insufficient credits for deduction'; end if;

  update public.user_balances
    set credits = credits - p_amount, updated_at = now()
    where user_id = p_user_id;

  insert into public.credit_transactions(user_id, amount, source, reference_key)
    values (p_user_id, -p_amount, 'admin_deduct', 'admin:' || p_admin_id || ':' || extract(epoch from now())::bigint);
end $$;

grant execute on function public.service_deduct_credit(uuid, integer, text, text) to service_role;

notify pgrst, 'reload schema';

commit;
