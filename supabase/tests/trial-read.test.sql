begin;
select plan(6);
select ok((select relrowsecurity from pg_class where oid='public.trial_read_events'::regclass), 'RLS is enabled');
select ok(not has_table_privilege('anon','public.trial_read_events','select,insert,update,delete'), 'anonymous access denied');
select ok(not has_table_privilege('authenticated','public.trial_read_events','select,insert,update,delete'), 'signed-in access denied');
insert into public.invitation_codes(code) values ('TRIALTEST00000000000001');
insert into auth.users(id, raw_user_meta_data) values ('00000000-0000-4000-8000-000000000301','{"invite_code":"TRIALTEST00000000000001"}');
insert into public.stories(id,user_id,title) values ('00000000-0000-4000-8000-000000000302','00000000-0000-4000-8000-000000000301','trial');
insert into public.trial_read_events(session_id, story_id, event_type, chapter, segment)
select '00000000-0000-4000-8000-000000000303','00000000-0000-4000-8000-000000000302','continue_click',1,n
from unnest(array[1,1,2]) as n on conflict do nothing;
select is((select count(*) from public.trial_read_events where story_id='00000000-0000-4000-8000-000000000302'),2::bigint,'refresh is deduplicated but separate clicks are preserved');
select ok(has_table_privilege('service_role','public.trial_read_events','insert'),'server can insert');
select throws_ok($$insert into public.trial_read_events values (gen_random_uuid(),'00000000-0000-4000-8000-000000000302','unexpected',0,0)$$, '23514', null, 'unknown events rejected');
select * from finish();
rollback;
