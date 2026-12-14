begin;
select plan(5);

insert into public.invitation_codes(code, initial_credits) values ('ADMINFORUMMETRICTEST01', 20);
insert into auth.users(id, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000901', '{"invite_code":"ADMINFORUMMETRICTEST01"}');
insert into public.forum_point_conversions(id, user_id, external_id, points, credits, status, discourse_event_id)
values
  ('00000000-0000-4000-8000-000000000911', '00000000-0000-4000-8000-000000000901', '1', 10, 1, 'completed', 5),
  ('00000000-0000-4000-8000-000000000912', '00000000-0000-4000-8000-000000000901', '1', 20, 2, 'failed', null);

select is((public.admin_forum_credit_metrics(7)->>'completed')::integer, 1, 'completed conversions are counted');
select is((public.admin_forum_credit_metrics(7)->>'points')::integer, 10, 'completed forum points are summed');
select is((public.admin_forum_credit_metrics(7)->>'credits')::integer, 1, 'issued credits are summed');
select is((public.admin_forum_credit_metrics(7)->>'failed')::integer, 1, 'failed conversions are counted separately');
select is(jsonb_array_length(public.admin_forum_credit_metrics(7)->'recent'), 2, 'recent conversions are returned');

select * from finish();
rollback;
