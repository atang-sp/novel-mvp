-- Registration no longer requires an invitation. The invitation is redeemed when
-- the new author starts writing, through an explicit RPC. Keeping redemption in
-- one lock-protected function preserves the old single-transaction accounting.
create function public.redeem_invitation_code_internal(p_user_id uuid, p_code text)
returns table(status text, credits integer)
language plpgsql security definer set search_path = '' as $$
declare
  normalized text := upper(trim(coalesce(p_code, '')));
  invite public.invitation_codes%rowtype;
  wallet public.user_balances%rowtype;
begin
  if p_user_id is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if normalized = '' then raise exception 'invitation code is required'; end if;

  -- Serialize activation per user so concurrent submissions cannot redeem twice.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select * into wallet from public.user_balances where user_id = p_user_id;
  if found then
    return query select 'already_activated'::text, wallet.credits;
    return;
  end if;

  select * into invite from public.invitation_codes where code = normalized for update;
  if not found or invite.disabled_at is not null
    or (invite.expires_at is not null and invite.expires_at <= now())
    or invite.used_count >= invite.max_uses then
    raise exception 'invitation code is invalid, expired, disabled, or exhausted' using errcode = 'P0001';
  end if;

  update public.invitation_codes set used_count = used_count + 1 where code = invite.code;
  insert into public.user_balances(user_id, credits) values (p_user_id, invite.initial_credits);
  insert into public.invite_redemptions(user_id, code, credits) values (p_user_id, invite.code, invite.initial_credits);
  if invite.initial_credits > 0 then
    insert into public.credit_transactions(user_id, amount, source, reference_key)
      values (p_user_id, invite.initial_credits, 'invite', invite.code);
  end if;
  return query select 'activated'::text, invite.initial_credits;
end $$;
revoke all on function public.redeem_invitation_code_internal(uuid, text) from public, anon, authenticated;
grant execute on function public.redeem_invitation_code_internal(uuid, text) to service_role;

create function public.redeem_invitation_code(p_code text)
returns table(status text, credits integer)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'authentication required' using errcode = '28000'; end if;
  return query select * from public.redeem_invitation_code_internal(uid, p_code);
end $$;
revoke all on function public.redeem_invitation_code(text) from public, anon;
grant execute on function public.redeem_invitation_code(text) to authenticated;

-- Old clients that still send invite_code in signup metadata keep the previous
-- atomic activation. New clients omit it and activate later from /activate.
create or replace function public.initialize_registered_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  invite_code text := upper(trim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')));
begin
  if invite_code = '' then return new; end if;
  perform 1 from public.redeem_invitation_code_internal(new.id, invite_code);
  return new;
end $$;
revoke execute on function public.initialize_registered_user() from public, anon, authenticated;

notify pgrst, 'reload schema';
