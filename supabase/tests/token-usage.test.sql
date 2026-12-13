begin;
select plan(10);

insert into public.invitation_codes(code) values ('TOKENUSAGEOWNER0000000001');
insert into auth.users(id, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000181','{"invite_code":"TOKENUSAGEOWNER0000000001"}');
insert into public.stories(id,user_id,title,premise) values
  ('00000000-0000-4000-8000-000000000191','00000000-0000-4000-8000-000000000181','usage','premise');

select is(public.record_generation_usage('00000000-0000-4000-8000-000000000201','deepseek-v4.1-flash',1200,2048,300), false, 'usage is ignored before the model_end row exists');
select ok(public.record_generation_diagnostic('00000000-0000-4000-8000-000000000201','00000000-0000-4000-8000-000000000191','00000000-0000-4000-8000-000000000181','model_end',now(),null,'finish:stop',null,null), 'model_end diagnostic recorded');
select is(public.record_generation_usage('00000000-0000-4000-8000-000000000201','deepseek-v4.1-flash',1200,2048,300), true, 'usage updates the model_end row');
select is((select model from public.generation_diagnostics where request_id = '00000000-0000-4000-8000-000000000201' and event = 'model_end'), 'deepseek-v4.1-flash', 'model name stored');
select is((select prompt_tokens || '/' || completion_tokens || '/' || cached_tokens from public.generation_diagnostics where request_id = '00000000-0000-4000-8000-000000000201' and event = 'model_end'), '1200/2048/300', 'token columns stored');

select is((select prompt_tokens from public.story_token_usage where story_id = '00000000-0000-4000-8000-000000000191'), 1200::bigint, 'view totals prompt tokens');
select is((select models -> 'deepseek-v4.1-flash' ->> 'completion_tokens' from public.story_token_usage where story_id = '00000000-0000-4000-8000-000000000191'), '2048', 'view keeps the model breakdown');

select is(public.record_generation_usage('00000000-0000-4000-8000-000000000201','bad model!',1,2,3), false, 'invalid model rejected');
select ok(not has_function_privilege('authenticated','public.record_generation_usage(uuid,text,integer,integer,integer)','execute'), 'regular users cannot write usage');
select ok(has_table_privilege('service_role','public.story_token_usage','select'), 'service role can read the usage view');

select * from finish();
rollback;
