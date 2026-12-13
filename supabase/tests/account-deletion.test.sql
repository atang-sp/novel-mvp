begin;
select plan(6);

insert into public.invitation_codes(code, initial_credits) values ('ACCOUNTDELETIONTEST00001', 20);
insert into auth.users(id, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000701', '{"invite_code":"ACCOUNTDELETIONTEST00001"}');

select is(
  (select credits from public.user_balances where user_id = '00000000-0000-4000-8000-000000000701'),
  20,
  'activated account starts with its invite credits'
);
select throws_ok(
  $$delete from public.credit_transactions where user_id = '00000000-0000-4000-8000-000000000701'$$,
  'P0001',
  'credit ledger is immutable',
  'the ledger stays immutable outside account deletion'
);
select is(
  public.purge_user_ledger('00000000-0000-4000-8000-000000000701'),
  1,
  'the service-only purge removes the departing user ledger'
);
select is(
  (select count(*) from public.credit_transactions where user_id = '00000000-0000-4000-8000-000000000701'),
  0::bigint,
  'no ledger rows remain for the deleted user'
);

delete from auth.users where id = '00000000-0000-4000-8000-000000000701';

select is(
  (select count(*) from public.user_balances where user_id = '00000000-0000-4000-8000-000000000701'),
  0::bigint,
  'auth deletion cascades the wallet after the ledger purge'
);
select is(
  (select count(*) from public.invite_redemptions where user_id = '00000000-0000-4000-8000-000000000701'),
  0::bigint,
  'auth deletion cascades invite redemption'
);

select * from finish();
rollback;
