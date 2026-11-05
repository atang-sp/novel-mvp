begin;
select plan(12);

select ok(exists(select 1 from pg_class where oid = 'public.ai_request_leases'::regclass and relrowsecurity), 'AI request lease table has RLS enabled');
select ok(not has_table_privilege('anon', 'public.ai_request_leases', 'SELECT'), 'anonymous users cannot inspect AI leases');
select ok(not has_table_privilege('authenticated', 'public.ai_request_leases', 'SELECT'), 'users cannot inspect AI leases');
select ok(not has_table_privilege('authenticated', 'public.ai_request_leases', 'INSERT'), 'users cannot create AI leases directly');
select ok(
  has_table_privilege('service_role', 'public.ai_request_leases', 'SELECT')
  and has_table_privilege('service_role', 'public.ai_request_leases', 'INSERT')
  and has_table_privilege('service_role', 'public.ai_request_leases', 'UPDATE')
  and has_table_privilege('service_role', 'public.ai_request_leases', 'DELETE'),
  'service role manages AI leases'
);

select ok(not has_function_privilege('anon', 'public.acquire_ai_request_lease(uuid,uuid,text,integer)', 'EXECUTE'), 'anonymous users cannot acquire AI leases');
select ok(not has_function_privilege('authenticated', 'public.acquire_ai_request_lease(uuid,uuid,text,integer)', 'EXECUTE'), 'users cannot acquire AI leases directly');
select ok(has_function_privilege('service_role', 'public.acquire_ai_request_lease(uuid,uuid,text,integer)', 'EXECUTE'), 'service role can acquire AI leases');
select ok(has_function_privilege('service_role', 'public.release_ai_request_lease(uuid)', 'EXECUTE'), 'service role can release AI leases');
select ok(has_function_privilege('service_role', 'public.reap_ai_request_leases()', 'EXECUTE'), 'service role can reap expired AI leases');

select ok(has_function_privilege('service_role', 'public.persist_story_chapter_plan(uuid,uuid,integer,jsonb,jsonb)', 'EXECUTE'), 'service role can atomically persist a chapter plan');
select ok(not has_function_privilege('authenticated', 'public.persist_story_chapter_plan(uuid,uuid,integer,jsonb,jsonb)', 'EXECUTE'), 'users cannot forge chapter plans through the persistence RPC');

select * from finish();
rollback;
