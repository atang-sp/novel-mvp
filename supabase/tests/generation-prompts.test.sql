begin;
select plan(16);

create function pg_temp.key(value integer) returns uuid language sql immutable as $$
  select ('00300000-0000-4000-8000-' || lpad(value::text, 12, '0'))::uuid
$$;

insert into public.invitation_codes(code, initial_credits, max_uses)
values ('PGTAP_PROMPT_SNAPSHOT_TEST', 10, 2);
insert into auth.users(id, raw_user_meta_data)
values (pg_temp.key(1), '{"invite_code":"PGTAP_PROMPT_SNAPSHOT_TEST"}'),
       (pg_temp.key(2), '{"invite_code":"PGTAP_PROMPT_SNAPSHOT_TEST"}');
insert into public.stories(id, user_id, title)
values (pg_temp.key(3), pg_temp.key(1), 'Private story'),
       (pg_temp.key(4), pg_temp.key(1), 'Other story');
insert into public.generation_requests(id, user_id, story_id, kind, status)
select pg_temp.key(i), pg_temp.key(1), pg_temp.key(3), 'chapter', 'running' from generate_series(10, 11) i;

create function pg_temp.snapshot(value integer, mode text, author text) returns jsonb language sql as $$
  select jsonb_build_object(
    'request_id', pg_temp.key(value), 'story_id', pg_temp.key(3), 'draft_id', pg_temp.key(5),
    'sequence', 1, 'mode', mode, 'model', 'fixture-model',
    'author_instruction', author, 'is_default', false, 'supplemental_instruction', 'extra',
    'history_incomplete', false, 'system_prompt', E'System\nOriginal',
    'system_version', encode(sha256(convert_to(E'System\nOriginal', 'UTF8')), 'hex'),
    'generation_prompt', E'private context\n  exact'
  )
$$;

set local role service_role;
select public.record_generation_prompt_snapshot(pg_temp.snapshot(10, 'chapter', 'Original'), null);
select public.record_generation_prompt_snapshot(pg_temp.snapshot(11, 'continuation', 'Second'), pg_temp.key(10));
reset role;
select throws_ok(
  $$select public.record_generation_prompt_snapshot(pg_temp.snapshot(10, 'chapter', 'Changed'), null)$$,
  '23505', null, 'a snapshot can only be recorded once');
select ok(not has_table_privilege('service_role', 'public.generation_prompt_snapshots', 'UPDATE'), 'service role cannot mutate snapshots');

select ok(not has_function_privilege('authenticated', 'public.record_generation_prompt_snapshot(jsonb,uuid)', 'EXECUTE'), 'only service code can record snapshots');
select ok(not has_table_privilege('anon', 'public.generation_prompt_snapshots', 'SELECT'), 'anonymous users cannot read snapshots');
create temp table prompt_observations (label text primary key, value text);
grant insert on prompt_observations to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.key(2)::text, true);
insert into prompt_observations select 'non-owner', count(*)::text from public.generation_prompt_snapshots;
select set_config('request.jwt.claim.sub', pg_temp.key(1)::text, true);
insert into prompt_observations select 'owner', count(*)::text from public.generation_prompt_snapshots;
insert into prompt_observations select 'author', author_instruction from public.generation_prompt_snapshots where request_id = pg_temp.key(11);
insert into prompt_observations select 'input', generation_prompt from public.generation_prompt_snapshots where request_id = pg_temp.key(10);

insert into prompt_observations select 'new', d.prompt_request_ids::text
  from public.save_story_draft(pg_temp.key(3), pg_temp.key(5), 1, 'Original', 'First local text', 'device-one', 0, array[pg_temp.key(10)]) d;
insert into prompt_observations select 'conflict', d.prompt_request_ids::text
  from public.save_story_draft(pg_temp.key(3), pg_temp.key(5), 1, 'Original', 'Stale copy', 'device-two', 0, '{}'::uuid[]) d;
insert into prompt_observations select 'keep', d.prompt_request_ids::text
  from public.replace_conflicted_story_draft(pg_temp.key(3), pg_temp.key(5), 1, pg_temp.key(5), 1, 'Original', 'Local continuation', 'device-two', array[pg_temp.key(10), pg_temp.key(11)]) d;
select * from public.save_story_draft(pg_temp.key(3), pg_temp.key(5), 1, 'Original', 'Legacy sync', 'old-client', 2);
reset role;

select is((select value from prompt_observations where label = 'non-owner'), '0', 'other accounts cannot read the records');
select is((select value from prompt_observations where label = 'owner'), '2', 'the story owner can read records');
select is((select value from prompt_observations where label = 'author'), 'Original', 'a continuation copies the original author instruction');
select is((select value from prompt_observations where label = 'input'), E'private context\n  exact', 'full input is kept verbatim');
select is((select value::uuid[] from prompt_observations where label = 'new'), array[pg_temp.key(10)], 'a new cloud draft persists its request IDs');
select is((select value::uuid[] from prompt_observations where label = 'conflict'), array[pg_temp.key(10)], 'a CAS conflict returns the saved version and its request IDs');
select is((select value::uuid[] from prompt_observations where label = 'keep'), array[pg_temp.key(10), pg_temp.key(11)], 'keeping the local draft keeps its ordered associations');
select is((select prompt_request_ids from public.story_drafts where story_id = pg_temp.key(3)),
  array[pg_temp.key(10), pg_temp.key(11)], 'old cloud RPC signatures preserve associations for the same draft');

select throws_ok(
  $$insert into public.story_segments(id, story_id, sequence, content, model, prompt_request_ids)
      values (pg_temp.key(5), pg_temp.key(4), 1, 'Wrong story', 'fixture', array[pg_temp.key(10)])$$,
  '23514', 'invalid prompt references', 'chapter commits reject cross-story records');
select throws_ok(
  $$insert into public.story_segments(id, story_id, sequence, content, model, prompt_request_ids)
      values (pg_temp.key(6), pg_temp.key(3), 1, 'Wrong draft', 'fixture', array[pg_temp.key(10)])$$,
  '23514', 'invalid prompt references', 'chapter commits reject records from another draft');
select throws_ok(
  $$insert into public.story_segments(id, story_id, sequence, content, model, prompt_request_ids)
      values (pg_temp.key(5), pg_temp.key(3), 2, 'Wrong sequence', 'fixture', array[pg_temp.key(10)])$$,
  '23514', 'invalid prompt references', 'chapter commits reject records from another chapter number');
insert into public.story_segments(id, story_id, sequence, content, model, prompt_request_ids)
values (pg_temp.key(5), pg_temp.key(3), 1, 'Original generated chapter text', 'fixture', array[pg_temp.key(10), pg_temp.key(11)]);
update public.story_segments set content = 'New chapter text' where id = pg_temp.key(5);
select is((select prompt_request_ids from public.story_segments where id = pg_temp.key(5)),
  array[pg_temp.key(10), pg_temp.key(11)], 'chapter revisions keep the original ordered associations');

select * from finish();
rollback;
