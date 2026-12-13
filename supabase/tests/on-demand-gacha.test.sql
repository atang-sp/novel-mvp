begin;
select plan(19);
insert into public.invitation_codes(code) values ('GACHAROUNDOWNER000000001');
insert into auth.users(id,raw_user_meta_data) values ('00000000-0000-4000-8000-000000000081','{"invite_code":"GACHAROUNDOWNER000000001"}');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000081',true);
insert into public.adult_terms_acceptances(user_id,terms_version) values (auth.uid(),'2026-09-21');
insert into public.stories(id,user_id,title,premise) values ('00000000-0000-4000-8000-000000000091',auth.uid(),'one','premise');
update public.user_balances set credits = 1 where user_id = auth.uid();

create function pg_temp.gid(i int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.draw(i int) returns int language sql as $$
  select remaining_credits from public.reserve_gacha_round(pg_temp.gid(i),pg_temp.gid(91),pg_temp.gid(i+1),pg_temp.gid(i+2),pg_temp.gid(i+3))
$$;
select is(pg_temp.draw(100),0,'one credit funds the whole round');
select is(pg_temp.draw(100),0,'repeated reservation is idempotent');
select is(public.claim_gacha_candidate(pg_temp.gid(101),pg_temp.gid(100),'a'),'claimed','first claim');
select is(public.claim_gacha_candidate(pg_temp.gid(101),pg_temp.gid(100),'a'),'running','duplicate is not claimed');
select is(public.claim_gacha_candidate(pg_temp.gid(102),pg_temp.gid(100),'a'),'sibling_running','no parallel reroll');
select public.settle_generation(pg_temp.gid(101),false);
select is((select credits from public.user_balances where user_id=auth.uid()),0,'no early refund');
select is(public.claim_gacha_candidate(pg_temp.gid(102),pg_temp.gid(100),'b'),'conflict','cannot change generation input');
select is(public.claim_gacha_candidate(pg_temp.gid(102),pg_temp.gid(100),'a'),'claimed','reroll after failure');
select public.settle_generation(pg_temp.gid(102),false);
select public.refund_reserved_generation(pg_temp.gid(103),auth.uid(),pg_temp.gid(100),'cancel');
select public.settle_generation(pg_temp.gid(103),false);
select is((select credits from public.user_balances where user_id=auth.uid()),1,'no output refunds once');
select is((select count(*) from public.credit_transactions where request_id = pg_temp.gid(101)),2::bigint,'reservation and refund share the original id');
select is(pg_temp.draw(110),0,'next round can start');
select public.settle_generation(pg_temp.gid(111),false);
select public.claim_gacha_candidate(pg_temp.gid(112),pg_temp.gid(110),'a');
select public.mark_generation_output(pg_temp.gid(112));
select public.settle_generation(pg_temp.gid(113),false);
select is(public.settle_generation(pg_temp.gid(112),false),'succeeded','partial output survives cancellation');
select is((select credits from public.user_balances where user_id=auth.uid()),0,'only reroll had prose, charge one');
select throws_ok('select pg_temp.draw(120)','P0001','insufficient credits','empty wallet rejected');
update public.user_balances set credits=4 where user_id=auth.uid();
select is(pg_temp.draw(120),3,'fresh reservation');
update public.generation_batches set created_at=now()-interval '11 minutes' where id=pg_temp.gid(120);
select is(public.claim_gacha_candidate(pg_temp.gid(121),pg_temp.gid(120),'a'),'expired','stale reservation rejected');
select public.settle_generation(pg_temp.gid(i),false) from generate_series(121,123) i;
select is((select remaining_credits from public.reserve_generation_batch(pg_temp.gid(130),pg_temp.gid(91),pg_temp.gid(131),pg_temp.gid(132),pg_temp.gid(133))),1,'legacy reservation still costs three');
select public.settle_generation(pg_temp.gid(i),i=131) from generate_series(131,133) i;
select is((select credits from public.user_balances where user_id=auth.uid()),3,'legacy refunds remain independent');
select ok(not has_function_privilege('authenticated','public.claim_gacha_candidate(uuid,uuid,text)','execute'),'only server can claim');
select * from finish();
rollback;
