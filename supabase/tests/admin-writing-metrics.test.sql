begin;
select plan(14);
create temp table baseline as select (public.admin_writing_metrics(7)#>>'{funnel,continues}')::int as prior;
select ok(not has_function_privilege('anon','public.admin_writing_metrics(integer)','execute'),'anonymous denied');
select ok(not has_function_privilege('authenticated','public.admin_writing_metrics(integer)','execute'),'users denied');
select ok(has_function_privilege('service_role','public.admin_writing_metrics(integer)','execute'),'server access');
select ok(public.admin_writing_metrics(30) is null,'unsupported period');
insert into public.invitation_codes(code) values ('METRICSOWNER000000000001');
insert into auth.users(id,raw_user_meta_data) values ('00000000-0000-4000-8000-000000000081','{"invite_code":"METRICSOWNER000000000001"}');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000081',true);
create function pg_temp.gid(i int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid
$$;
insert into public.stories(id,user_id,title,premise) select pg_temp.gid(i),auth.uid(),'private title','private premise' from generate_series(91,102) i;
insert into public.generation_batches(id,user_id,story_id,on_demand,status) values (pg_temp.gid(200),auth.uid(),pg_temp.gid(91),true,'settled');
insert into public.generation_requests(id,user_id,story_id,batch_id,kind,status,started_at)
select pg_temp.gid(i),auth.uid(),pg_temp.gid(91),pg_temp.gid(200),kind,'succeeded',case when i<>203 then now() end
from (values (201,'psychology'),(202,'action'),(203,'plot')) v(i,kind);
insert into public.generation_diagnostics(request_id,user_id,story_id,event,observed_at,recorded_at,model,prompt_tokens,completion_tokens,cached_tokens)
select pg_temp.gid(i),auth.uid(),pg_temp.gid(91),'model_end',now(),now(),'fixture',100,20,10 from generate_series(201,1201) i;
insert into public.generation_diagnostics(request_id,user_id,story_id,event,observed_at,recorded_at,model,prompt_tokens,completion_tokens)
select pg_temp.gid(i+2000),auth.uid(),pg_temp.gid(i),'model_end',now(),now()-interval '1 day','other',i,1 from generate_series(92,102) i;
insert into public.generation_diagnostics(request_id,user_id,story_id,event,observed_at,model,prompt_tokens)
values(pg_temp.gid(4000),auth.uid(),pg_temp.gid(91),'model_end',now(),'fixture',150);
insert into public.trial_read_events(story_id,session_id,event_type,chapter,segment,created_at)
select pg_temp.gid(i),pg_temp.gid(5000),event_type,1,n,now()-interval '1 hour'+delta*interval '1 second'
from generate_series(91,92) i cross join (values ('trial_open',0,0),('read_start',1,1),('continue_click',1,2),('first_segment_complete',1,3)) e(event_type,n,delta);
insert into public.trial_read_events(story_id,session_id,event_type,chapter,segment) values (pg_temp.gid(91),pg_temp.gid(5000),'continue_click',1,2);
create temp table results as select public.admin_writing_metrics(7) as m;
select is((select jsonb_array_length(m->'stories') from results),10,'top ten');
select is((select m#>>'{stories,0,story_id}' from results),pg_temp.gid(91)::text,'ordered by total');
select is((select m#>>'{stories,0,tokens}' from results),'120120','over 1000 events, no double cache or partial counts');
select is((select m#>>'{stories,0,measured}' from results),'1001','excludes incomplete records');
select is((select m#>>'{stories,0,requests}' from results),'1002','includes missing usage in denominator');
select is((select m#>>'{draws,0,average_tokens}' from results),'240','round counts both started requests only');
select is((select m#>>'{draws,0,two}' from results),'1','two versions started');
select is((select m#>>'{funnel,continues}' from results),(select (prior+1)::text from baseline),'only post-completion clicks qualify');
select is(public.admin_writing_metrics(1)#>>'{models,0,tokens}','1078','yesterday excludes today');
select ok((select m::text not like '%private%' and m::text not like '%'||pg_temp.gid(5000)::text||'%' from results),'no content or session IDs');
select * from finish();
rollback;
