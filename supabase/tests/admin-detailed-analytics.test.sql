begin;
select plan(12);

select ok(not has_function_privilege('anon', 'public.admin_detailed_analytics(integer)', 'execute'), 'anonymous denied');
select ok(not has_function_privilege('authenticated', 'public.admin_detailed_analytics(integer)', 'execute'), 'users denied');
select ok(has_function_privilege('service_role', 'public.admin_detailed_analytics(integer)', 'execute'), 'server access');
select ok(public.admin_detailed_analytics(99) is null, 'unsupported period returns null');

insert into public.invitation_codes(code) values ('DETAILANALYTICSTEST00001');
insert into auth.users(id, raw_user_meta_data, last_sign_in_at)
values ('00000000-0000-4000-8000-000000000881', '{"invite_code":"DETAILANALYTICSTEST00001"}', now());

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000881', true);
insert into public.stories(id, user_id, title, premise)
values ('00000000-0000-4000-8000-000000000882', auth.uid(), 'SECRET_TAP_TITLE', 'SECRET_TAP_PREMISE');
insert into public.story_segments(id, story_id, sequence, content, model, created_at)
values ('00000000-0000-4000-8000-000000000883', '00000000-0000-4000-8000-000000000882', 1, 'SECRET_TAP_PROSE', 'fixture', now() - interval '1 minute');

insert into public.generation_requests(id, user_id, story_id, kind, status, reserved_at, started_at, settled_at)
values ('00000000-0000-4000-8000-000000000884', auth.uid(), '00000000-0000-4000-8000-000000000882', 'chapter', 'succeeded', now() - interval '1 minute', now() - interval '50 seconds', now() - interval '40 seconds');

insert into public.generation_diagnostics(request_id, user_id, story_id, event, observed_at, recorded_at, model, prompt_tokens, completion_tokens, cached_tokens)
values ('00000000-0000-4000-8000-000000000884', auth.uid(), '00000000-0000-4000-8000-000000000882', 'model_end', now() - interval '40 seconds', now() - interval '40 seconds', 'fixture-model', 300, 150, 50);

insert into public.trial_read_events(story_id, session_id, event_type, chapter, segment, created_at)
values ('00000000-0000-4000-8000-000000000882', '00000000-0000-4000-8000-000000000889', 'trial_open', 1, 1, now() - interval '1 minute');

create temp table res as select public.admin_detailed_analytics(7) as m;

select is((select (m#>>'{tokens,summary,tokens}')::int from res), 450, 'tokens summary computed');
select is((select (m#>>'{tokens,summary,cached}')::int from res), 50, 'cached tokens computed');
select is((select (m#>>'{generation,succeeded}')::int from res), 1, 'generation succeeded counted');
select is((select (m#>>'{content,savedChaptersInPeriod}')::int from res), 1, 'saved chapter counted');
select is((select (m#>>'{trial,funnel,opens}')::int from res), 1, 'trial open counted');
select is((select jsonb_array_length(m->'dailyTrends30d') from res), 30, '30d trend length');
select is((select jsonb_array_length(m->'dailyGenerationPeriod') from res), 7, 'period trend length');
select ok(
  (select m::text not like '%SECRET_TAP_%' and m::text not like '%00000000-0000-4000-8000-000000000889%' from res),
  'no private titles, premise, prose, or session IDs exposed'
);

select * from finish();
rollback;
