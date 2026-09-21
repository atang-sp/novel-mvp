-- Supabase Auth applies custom app_metadata after its initial auth.users insert,
-- so an AFTER INSERT trigger cannot safely use that metadata to distinguish
-- service-created users. Require every account, including bootstrap and SSO
-- accounts, to present a server-generated one-time invitation instead.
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

revoke execute on function public.initialize_registered_user() from public, anon, authenticated;
