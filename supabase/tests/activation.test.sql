begin;
select plan(9);

insert into public.invitation_codes(code, initial_credits, max_uses)
values ('ACTIVATIONTESTCODE000001', 20, 1);

insert into auth.users(id) values ('00000000-0000-4000-8000-000000000601');
select is(
  (select count(*) from public.user_balances where user_id = '00000000-0000-4000-8000-000000000601'),
  0::bigint,
  'registration without an invite creates no wallet'
);

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000601', true);
select is(
  (select status from public.redeem_invitation_code('activationtestcode000001')),
  'activated',
  'the author activates with an invite code after signup'
);
select is(
  (select credits from public.user_balances where user_id = auth.uid()),
  20,
  'activation creates the wallet with the invite credits'
);
select is(
  (select count(*) from public.invite_redemptions where user_id = auth.uid()),
  1::bigint,
  'activation records exactly one redemption'
);
select is(
  (select count(*) from public.credit_transactions where user_id = auth.uid() and source = 'invite'),
  1::bigint,
  'activation writes one invite ledger entry'
);
select is(
  (select status from public.redeem_invitation_code('ACTIVATIONTESTCODE000001')),
  'already_activated',
  'activating twice is idempotent and does not spend the code again'
);
select is(
  (select used_count from public.invitation_codes where code = 'ACTIVATIONTESTCODE000001'),
  1,
  'the invite code is used exactly once'
);

insert into public.invitation_codes(code, initial_credits) values ('ACTIVATIONTESTCODE000002', 7);
insert into auth.users(id, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000602', '{"invite_code":"ACTIVATIONTESTCODE000002"}');
select is(
  (select credits from public.user_balances where user_id = '00000000-0000-4000-8000-000000000602'),
  7,
  'legacy signup metadata still activates atomically'
);

insert into auth.users(id) values ('00000000-0000-4000-8000-000000000603');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000603', true);
select throws_ok(
  $$select * from public.redeem_invitation_code('ACTIVATIONTESTCODE000003')$$,
  'P0001',
  'invitation code is invalid, expired, disabled, or exhausted',
  'an unknown invite code is rejected'
);

select * from finish();
rollback;
