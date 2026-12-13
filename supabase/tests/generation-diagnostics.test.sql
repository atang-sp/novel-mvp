begin;
select plan(28);

insert into public.invitation_codes(code) values ('GENSTATUSOWNER0000000001'), ('GENSTATUSOTHER0000000002');
insert into auth.users(id, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000081','{"invite_code":"GENSTATUSOWNER0000000001"}'),
  ('00000000-0000-4000-8000-000000000082','{"invite_code":"GENSTATUSOTHER0000000002"}');
insert into public.adult_terms_acceptances(user_id,terms_version) values ('00000000-0000-4000-8000-000000000081','2026-09-21');
insert into public.stories(id,user_id,title,premise) values
  ('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','one','premise'),
  ('00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000081','two','premise');
update public.user_balances set credits = 10 where user_id = '00000000-0000-4000-8000-000000000081';
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000081', true);

select is(public.story_generation_status('00000000-0000-4000-8000-000000000091'), '{"active":null,"attempt":null}'::jsonb, 'empty story is available');
select is((select request_status from public.reserve_generation('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000091')), 'reserved', 'first request reserves');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000091')->'active'->>'status', 'reserved', 'reservation blocks the story');
select throws_ok($$select public.reserve_generation('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000091')$$, 'P0001', 'chapter generation already running', 'same story request is rejected');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000102')->'attempt', 'null'::jsonb, 'rejected request has no ledger row');
select is((select count(*) from public.credit_transactions where request_id = '00000000-0000-4000-8000-000000000102'), 0::bigint, '409 generated no credit transaction');
select throws_ok($$select public.reserve_generation_batch('00000000-0000-4000-8000-000000000120','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000121','00000000-0000-4000-8000-000000000122','00000000-0000-4000-8000-000000000123')$$, 'P0001', 'chapter generation already running', 'ordinary generation blocks batches');
select is((select batch_id from public.reserve_generation_batch('00000000-0000-4000-8000-000000000120','00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000121','00000000-0000-4000-8000-000000000122','00000000-0000-4000-8000-000000000123')), '00000000-0000-4000-8000-000000000120'::uuid, 'another story can run concurrently');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000101')->'attempt', 'null'::jsonb, 'attempt from another story is hidden');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000092')->'active'->>'kind', 'batch', 'batch blocks its story');
select throws_ok($$select public.reserve_generation('00000000-0000-4000-8000-000000000103','00000000-0000-4000-8000-000000000092')$$, 'P0001', 'chapter generation already running', 'batch blocks ordinary generation');

update public.generation_requests set status = 'refund_pending' where id = '00000000-0000-4000-8000-000000000101';
select is(public.story_generation_status('00000000-0000-4000-8000-000000000091')->'active'->>'status', 'refund_pending', 'pending refund still blocks the story');
update public.generation_requests set reserved_at = now() - interval '10 minutes' where id = '00000000-0000-4000-8000-000000000101';
update public.generation_batches set created_at = now() - interval '10 minutes' where id = '00000000-0000-4000-8000-000000000120';
select is(public.story_generation_status('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000101')->'active', 'null'::jsonb, 'expired chapter no longer blocks');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000101')->'attempt'->>'status', 'refund_pending', 'expired chapter remains visible in the ledger');
select is(public.story_generation_status('00000000-0000-4000-8000-000000000092')->'active', 'null'::jsonb, 'expired batch no longer blocks');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000082', true);
select is(public.story_generation_status('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000101'), null::jsonb, 'non-owner cannot read status');
select ok(not has_table_privilege('authenticated', 'public.generation_diagnostics', 'select'), 'regular users cannot inspect diagnostics');
select ok(not has_function_privilege('authenticated', 'public.record_generation_diagnostic(uuid,uuid,uuid,text,timestamptz,integer,text,text,integer)', 'execute'), 'regular users cannot forge diagnostic events');

select is(public.record_generation_diagnostic('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','browser_disconnected',now(),null,null,null,null), false, 'unknown request cannot accept a browser event');
select is(public.record_generation_diagnostic('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','preflight_rejected',now(),409,'GENERATION_IN_PROGRESS',null,null), true, '409 is queryable without a ledger entry');
select is(public.record_generation_diagnostic('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000081','browser_disconnected',now(),null,null,null,null), false, 'browser event must match the same story');
select is(public.record_generation_diagnostic('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','browser_disconnected',now(),null,null,null,null), true, 'server diagnostic associates an uncharged 409 with a browser event');
do $$begin perform public.record_generation_diagnostic('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','browser_disconnected',now(),null,null,null,null); end$$;
select is((select count(*) from public.generation_diagnostics where request_id = '00000000-0000-4000-8000-000000000102' and event = 'browser_disconnected'), 1::bigint, 'replayed browser event is idempotent');

update public.generation_diagnostics set recorded_at = now() - interval '15 days' where event = 'browser_disconnected';
do $$begin perform public.cleanup_generation_diagnostics(); end$$;
select is((select array_agg(event) from public.generation_diagnostics where request_id = '00000000-0000-4000-8000-000000000102'), array['preflight_rejected'], 'retention removes old events and preserves current events');

select ok(has_function_privilege('service_role','public.record_generation_diagnostic(uuid,uuid,uuid,text,timestamptz,integer,text,text,integer)','execute'), 'service role can record operation metadata');
set local role service_role;
select public.record_generation_diagnostic('00000000-0000-4000-8000-000000000105','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','eval_review_quality',now(),null,null,'j1:e1:r0:s1:k9:t12:d3:h1',23);
reset role;
select is((select elapsed_ms from public.generation_diagnostics where request_id='00000000-0000-4000-8000-000000000105'),23,'quality accepted');
select is((select outcome from public.generation_diagnostics where event='eval_review_quality' and request_id='00000000-0000-4000-8000-000000000105'),'j1:e1:r0:s1:k9:t12:d3:h1','quality returned unchanged');
select ok(public.record_generation_diagnostic('00000000-0000-4000-8000-000000000106','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000081','refine_progress',now(),null,'model_stalled','q5:f20:l45',50), 'progress accepted');
select * from finish();
rollback;
