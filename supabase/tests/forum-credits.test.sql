begin;
select plan(7);

insert into public.invitation_codes(code, initial_credits) values ('FORUMCREDITSTEST000001', 20);
insert into auth.users(id, raw_user_meta_data)
values ('00000000-0000-4000-8000-000000000801', '{"invite_code":"FORUMCREDITSTEST000001"}');

select is(
  public.begin_forum_conversion('00000000-0000-4000-8000-000000000801', '1', 100, 10, 7200) is not null,
  true,
  'a conversion can start with a mapped forum user'
);
select throws_ok(
  $$select public.begin_forum_conversion('00000000-0000-4000-8000-000000000801', '1', 100, 10, 7200)$$,
  'P0001',
  'forum conversion already pending',
  'a pending conversion blocks another one'
);
select is(
  (select status from public.forum_point_conversions where user_id = '00000000-0000-4000-8000-000000000801'),
  'pending',
  'the conversion is recorded as pending before the forum call'
);
select is(
  public.complete_forum_conversion(
    (select id from public.forum_point_conversions where user_id = '00000000-0000-4000-8000-000000000801'),
    42
  ),
  10,
  'completion grants the converted credits'
);
select is(
  (select credits from public.user_balances where user_id = '00000000-0000-4000-8000-000000000801'),
  30,
  'the wallet includes the converted credits'
);
select is(
  (select count(*) from public.credit_transactions where user_id = '00000000-0000-4000-8000-000000000801' and source = 'forum_grant'),
  1::bigint,
  'one idempotent forum ledger entry is written'
);
select is(
  public.complete_forum_conversion(
    (select id from public.forum_point_conversions where user_id = '00000000-0000-4000-8000-000000000801'),
    42
  ),
  10,
  'replaying completion does not grant twice'
);

select * from finish();
rollback;
