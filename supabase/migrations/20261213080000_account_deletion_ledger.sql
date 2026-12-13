-- Account deletion cascades from auth.users, but the immutable credit ledger
-- blocks deletes. The app purges the departing user's ledger entries through
-- this service-role-only function, inside a transaction-scoped maintenance
-- window, before deleting the auth user. Normal mutations stay immutable.
create or replace function public.reject_ledger_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('app.ledger_maintenance', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'credit ledger is immutable';
end $$;

create function public.purge_user_ledger(p_user_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare purged integer;
begin
  if p_user_id is null then raise exception 'user id is required' using errcode = '22023'; end if;
  perform set_config('app.ledger_maintenance', 'on', true);
  delete from public.credit_transactions where user_id = p_user_id;
  get diagnostics purged = row_count;
  return purged;
end $$;
revoke all on function public.purge_user_ledger(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_ledger(uuid) to service_role;

notify pgrst, 'reload schema';
