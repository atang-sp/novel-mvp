-- pgTAP tests for commit_memory_job function
-- Tests: out-of-order, duplicate execution, partial-write rollback, concurrent claim protection
begin;
select plan(18);

-- -----------------------------------------------------------------------
-- Setup: minimal fixture data (rolled back at end)
-- -----------------------------------------------------------------------
-- Temp invite code and user
insert into public.invitation_codes (code, initial_credits, max_uses, expires_at)
  values ('PGTAP_TEST_INVITE_CODE_123456', 100, 10, now() + interval '1 day');

insert into auth.users (id, email, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, aud, role)
  values (
    '00000000-0000-0000-0001-000000000001'::uuid,
    'pgtap@example.com', now(), now(), now(),
    '{"account_source":"pgtap"}'::jsonb,
    '{"invite_code":"PGTAP_TEST_INVITE_CODE_123456"}'::jsonb,
    'authenticated', 'authenticated'
  );

insert into public.stories (id, user_id, title, last_memory_sequence)
  values (
    '00000000-0000-0000-0002-000000000001'::uuid,
    '00000000-0000-0000-0001-000000000001'::uuid,
    'Test Story', 0
  );

insert into public.story_segments (id, story_id, sequence, content, model, prompt_used)
  values (
    '00000000-0000-0000-0003-000000000001'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    1, 'Chapter one content', 'test-model', 'test prompt'
  );

-- The on_segment_created trigger already created a queued memory_job for this segment.
-- Update it to the specific test ID and set status to running:
update public.memory_jobs
   set id = '00000000-0000-0000-0004-000000000001'::uuid,
       status = 'running',
       attempts = 1
 where segment_id = '00000000-0000-0000-0003-000000000001'::uuid;

-- -----------------------------------------------------------------------
-- Test 1: Function exists and is accessible to service_role
-- -----------------------------------------------------------------------
select ok(
  not has_function_privilege('service_role',
    'public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer)', 'EXECUTE'),
  'unguarded commit_memory_job is private to the guarded wrapper'
);

-- Test 2: authenticated role cannot execute
select ok(
  not has_function_privilege('authenticated',
    'public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer)', 'EXECUTE'),
  'authenticated cannot execute commit_memory_job'
);

-- Test 3: anon role cannot execute
select ok(
  not has_function_privilege('anon',
    'public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer)', 'EXECUTE'),
  'anon cannot execute commit_memory_job'
);

-- Test 4: cleanup_expired_sso exists and is accessible to service_role
select ok(
  has_function_privilege('service_role', 'public.cleanup_expired_sso()', 'EXECUTE'),
  'service_role can execute cleanup_expired_sso'
);

-- Test 5: cleanup_expired_sso not accessible to authenticated
select ok(
  not has_function_privilege('authenticated', 'public.cleanup_expired_sso()', 'EXECUTE'),
  'authenticated cannot execute cleanup_expired_sso'
);

-- Test 6: commit_memory_job has empty search_path (security definer)
select is(
  (select count(*)::integer
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'commit_memory_job'
      and p.prosecdef
      and not ('search_path=""' = any(coalesce(p.proconfig, '{}')))),
  0,
  'commit_memory_job has empty search_path'
);

-- Test 7: cleanup_expired_sso has empty search_path
select is(
  (select count(*)::integer
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'cleanup_expired_sso'
      and p.prosecdef
      and not ('search_path=""' = any(coalesce(p.proconfig, '{}')))),
  0,
  'cleanup_expired_sso has empty search_path'
);

-- Test 8: Successful commit_memory_job call
select lives_ok(
  $$
  select public.commit_memory_job(
    '00000000-0000-0000-0004-000000000001'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    '00000000-0000-0000-0003-000000000001'::uuid,
    '[{"name":"Alice","aliases":[],"category":"character","content":"Protagonist"}]'::jsonb,
    'Chapter One',
    'Updated outline after chapter 1',
    1
  )
  $$,
  'commit_memory_job succeeds with valid inputs'
);

-- Test 9: Job status is now succeeded
select is(
  (select status from public.memory_jobs where id = '00000000-0000-0000-0004-000000000001'::uuid),
  'succeeded',
  'job status is succeeded after commit'
);

-- Test 10: Story last_memory_sequence updated
select is(
  (select last_memory_sequence from public.stories where id = '00000000-0000-0000-0002-000000000001'::uuid),
  1,
  'story last_memory_sequence updated to 1'
);

-- Test 11: Story outline updated
select is(
  (select long_term_outline from public.stories where id = '00000000-0000-0000-0002-000000000001'::uuid),
  'Updated outline after chapter 1',
  'story outline updated'
);

-- Test 12: Lore card upserted
select is(
  (select count(*)::integer from public.lore_cards where story_id = '00000000-0000-0000-0002-000000000001'::uuid and name = 'Alice'),
  1,
  'lore card Alice upserted'
);

-- Test 13: Chapter title updated
select is(
  (select title from public.story_segments where id = '00000000-0000-0000-0003-000000000001'::uuid),
  'Chapter One',
  'chapter title set to Chapter One'
);

-- Test 14: Duplicate execution (job already succeeded) must fail
select throws_ok(
  $$
  select public.commit_memory_job(
    '00000000-0000-0000-0004-000000000001'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    '00000000-0000-0000-0003-000000000001'::uuid,
    '[]'::jsonb,
    'Retry',
    'New outline',
    1
  )
  $$,
  'P0001',
  'memory job 00000000-0000-0000-0004-000000000001 is not running',
  'commit_memory_job rejects duplicate execution on completed job'
);

-- Test 15: Out-of-order commit (sequence 3 when last_memory_sequence=1, next should be 2)
-- Both chapters are retained, so chapter 3 cannot overtake chapter 2.
insert into public.story_segments (id, story_id, sequence, content, model, prompt_used)
  values (
    '00000000-0000-0000-0003-000000000002'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    2, 'Chapter two content', 'test-model', 'test prompt'
  );
update public.memory_jobs
   set id = '00000000-0000-0000-0004-000000000002'::uuid,
       status = 'running',
       attempts = 1
 where segment_id = '00000000-0000-0000-0003-000000000002'::uuid;

insert into public.story_segments (id, story_id, sequence, content, model, prompt_used)
  values (
    '00000000-0000-0000-0003-000000000003'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    3, 'Chapter three content', 'test-model', 'test prompt'
  );
update public.memory_jobs
   set id = '00000000-0000-0000-0004-000000000003'::uuid,
       status = 'running',
       attempts = 1
 where segment_id = '00000000-0000-0000-0003-000000000003'::uuid;

select throws_ok(
  $$
  select public.commit_memory_job(
    '00000000-0000-0000-0004-000000000003'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    '00000000-0000-0000-0003-000000000003'::uuid,
    '[]'::jsonb,
    'Chapter Three',
    'Out-of-order outline',
    3
  )
  $$,
  'P0001',
  'out-of-order memory job: story last_memory_sequence=1, segment sequence=3',
  'commit_memory_job rejects out-of-order sequence (got 3, expected 2)'
);

-- Test 16: Story outline should NOT be changed after failed out-of-order commit
select is(
  (select long_term_outline from public.stories where id = '00000000-0000-0000-0002-000000000001'::uuid),
  'Updated outline after chapter 1',
  'outline unchanged after failed out-of-order commit (rollback confirmed)'
);

-- Test 17: Wrong expected_sequence argument must fail
select throws_ok(
  $$
  select public.commit_memory_job(
    '00000000-0000-0000-0004-000000000002'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    '00000000-0000-0000-0003-000000000002'::uuid,
    '[]'::jsonb,
    'Chapter Two',
    'New outline',
    99  -- wrong sequence number
  )
  $$,
  'P0001',
  'segment sequence mismatch: expected 99, got 2',
  'commit_memory_job rejects mismatched p_expected_sequence'
);

-- Test 18: Correct commit for chapter 2 succeeds
select lives_ok(
  $$
  select public.commit_memory_job(
    '00000000-0000-0000-0004-000000000002'::uuid,
    '00000000-0000-0000-0002-000000000001'::uuid,
    '00000000-0000-0000-0003-000000000002'::uuid,
    '[]'::jsonb,
    'Chapter Two',
    'Outline after chapter 2',
    2
  )
  $$,
  'commit_memory_job succeeds for in-order chapter 2'
);

select * from finish();
rollback;
