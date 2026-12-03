begin;
select plan(6);

insert into public.invitation_codes(code) values ('GENCANCELTEST000000000001');
insert into auth.users(id, raw_user_meta_data) values ('00000000-0000-4000-8000-000000000501','{"invite_code":"GENCANCELTEST000000000001"}');
insert into public.adult_terms_acceptances(user_id, terms_version) values ('00000000-0000-4000-8000-000000000501','2026-09-21');
insert into public.stories(id,user_id,title,premise) values
  ('00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000501','cancel','premise');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000501', true);

select is(public.request_generation_cancellation('00000000-0000-4000-8000-000000000521','00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000501'),
  '{"result":"cancelled","ledgerStatus":null}'::jsonb, 'cancel before reserve produces a durable result without a ledger entry');
select is(public.request_generation_cancellation('00000000-0000-4000-8000-000000000521','00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000501'),
  '{"result":"cancelled","ledgerStatus":null}'::jsonb, 'cancel replay returns the existing result');
select is(public.reserve_cancellable_generation('00000000-0000-4000-8000-000000000521','00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000501',120),
  'cancelled', 'delayed generation cannot reserve');
select throws_ok($$select public.reserve_generation('00000000-0000-4000-8000-000000000521','00000000-0000-4000-8000-000000000511')$$,
  'P0001', 'generation cancelled', 'older generation routes respect the same cancellation intent');
select is((select count(*) from public.credit_transactions where request_id = '00000000-0000-4000-8000-000000000521'),
  0::bigint, 'pre-reservation cancellation leaves the ledger untouched');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000521')->'attempt'->>'cancellation',
  'cancelled', 'the author can recover pre-reservation cancellation from status');
select * from finish();
rollback;
