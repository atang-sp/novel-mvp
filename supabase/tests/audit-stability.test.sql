-- pgTAP tests for audit & stability features:
--   1. app_alerts table & check_error_rate_thresholds RPC
--   2. permanently_failed status and claim / retry_failed_memory_job
--   3. latency_metrics table & latency_percentiles RPC
begin;
select plan(30);

-- -----------------------------------------------------------------------
-- Fixture data
-- -----------------------------------------------------------------------
insert into public.invitation_codes (code, initial_credits, max_uses, expires_at)
  values ('AUDIT_PGTAP_CODE_000001', 100, 10, now() + interval '1 day');

insert into auth.users (id, email, email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data, aud, role)
  values (
    'a0000000-0000-0000-0000-000000000001'::uuid,
    'audit-test@example.com', now(), now(), now(),
    '{"account_source":"pgtap"}'::jsonb,
    '{"invite_code":"AUDIT_PGTAP_CODE_000001"}'::jsonb,
    'authenticated', 'authenticated'
  );

insert into public.stories (id, user_id, title, last_memory_sequence)
  values (
    'a0000000-0000-0000-0000-000000000002'::uuid,
    'a0000000-0000-0000-0000-000000000001'::uuid,
    'Audit Test Story', 0
  );

-- =====================================================================
-- PART 1: app_alerts privileges & check_error_rate_thresholds
-- =====================================================================

-- T1: anon cannot access app_alerts
select ok(
  not has_table_privilege('anon', 'public.app_alerts', 'SELECT'),
  'anon cannot SELECT app_alerts'
);

-- T2: authenticated cannot access app_alerts
select ok(
  not has_table_privilege('authenticated', 'public.app_alerts', 'SELECT'),
  'authenticated cannot SELECT app_alerts'
);

-- T3: service_role can SELECT app_alerts
select ok(
  has_table_privilege('service_role', 'public.app_alerts', 'SELECT'),
  'service_role can SELECT app_alerts'
);

-- T4: service_role can INSERT app_alerts
select ok(
  has_table_privilege('service_role', 'public.app_alerts', 'INSERT'),
  'service_role can INSERT app_alerts'
);

-- T5: authenticated cannot execute check_error_rate_thresholds
select ok(
  not has_function_privilege('authenticated',
    'public.check_error_rate_thresholds(integer,integer,integer,integer)', 'EXECUTE'),
  'authenticated cannot execute check_error_rate_thresholds'
);

-- T6: service_role can execute check_error_rate_thresholds
select ok(
  has_function_privilege('service_role',
    'public.check_error_rate_thresholds(integer,integer,integer,integer)', 'EXECUTE'),
  'service_role can execute check_error_rate_thresholds'
);

-- T7: check_error_rate_thresholds returns no alerts when no errors exist
select is(
  (select count(*)::integer from public.check_error_rate_thresholds(5, 10, 50, 15)),
  0,
  'check_error_rate_thresholds returns nothing when app_error_logs is empty'
);

-- T8: Insert enough errors to trigger a per-code alert
insert into public.app_error_logs (request_id, source, route, level, error_code, story_id)
  select 'req-' || i, 'generate', '/api/generate', 'error', 'PROVIDER_TIMEOUT',
    'a0000000-0000-0000-0000-000000000002'::uuid
  from generate_series(1, 12) as i;

select is(
  (select count(*)::integer from public.check_error_rate_thresholds(60, 10, 50, 0)),
  1,
  'per-code alert fires when hit_count >= threshold'
);

-- T9: The alert row has the right type
select is(
  (select alert_type from public.check_error_rate_thresholds(60, 10, 50, 0) limit 1),
  'error_rate_spike',
  'alert_type is error_rate_spike for per-code threshold'
);

-- T10: Dedup suppresses the alert if we record it
insert into public.app_alerts (alert_type, error_code, source, hit_count, window_minutes, threshold)
  values ('error_rate_spike', 'PROVIDER_TIMEOUT', 'generate', 12, 60, 10);

select is(
  (select count(*)::integer from public.check_error_rate_thresholds(60, 10, 50, 60)),
  0,
  'dedup suppresses alert when recent app_alerts row exists'
);

-- T11: cleanup_app_alerts cron job exists
select is(
  (select count(*)::integer from cron.job where jobname = 'cleanup-app-alerts-daily' and active),
  1,
  'cleanup-app-alerts-daily cron job is active'
);

-- =====================================================================
-- PART 2: permanently_failed status & claim / retry
-- =====================================================================

-- Create a segment + memory job for testing
insert into public.story_segments (id, story_id, sequence, content, model, prompt_used)
  values (
    'a0000000-0000-0000-0000-000000000003'::uuid,
    'a0000000-0000-0000-0000-000000000002'::uuid,
    1, 'Test chapter content', 'test-model', 'test prompt'
  );

-- The trigger creates a queued job; update it for our test.
update public.memory_jobs
   set id = 'a0000000-0000-0000-0000-000000000004'::uuid,
       status = 'permanently_failed',
       attempts = 3,
       last_error = 'REPEATED_PARAGRAPH'
 where segment_id = 'a0000000-0000-0000-0000-000000000003'::uuid;

-- T12: permanently_failed status is a valid CHECK value
select is(
  (select status from public.memory_jobs where id = 'a0000000-0000-0000-0000-000000000004'::uuid),
  'permanently_failed',
  'permanently_failed is accepted by status CHECK constraint'
);

-- T13: claim_memory_job skips permanently_failed jobs
-- Story last_memory_sequence=0, job sequence=1, so it would be claimable if not permanently_failed.
select is(
  (select count(*)::integer from public.claim_memory_job()),
  0,
  'claim_memory_job does not pick up permanently_failed jobs'
);

-- T14: retry_failed_memory_job can reset a permanently_failed job
select lives_ok(
  $$select public.retry_failed_memory_job('a0000000-0000-0000-0000-000000000004'::uuid)$$,
  'retry_failed_memory_job succeeds on permanently_failed job'
);

-- T15: After retry, status is 'retry' and attempts decreased
select is(
  (select status from public.memory_jobs where id = 'a0000000-0000-0000-0000-000000000004'::uuid),
  'retry',
  'status becomes retry after retry_failed_memory_job'
);
select is(
  (select attempts from public.memory_jobs where id = 'a0000000-0000-0000-0000-000000000004'::uuid),
  2,
  'attempts decremented after retry_failed_memory_job'
);

-- T17: claim now picks up the retried job
select is(
  (select count(*)::integer from public.claim_memory_job()),
  1,
  'claim_memory_job picks up the retried job'
);

-- T18: retry_failed_memory_job rejects non-failed jobs
-- The job is now 'running' after claim.
select throws_ok(
  $$select public.retry_failed_memory_job('a0000000-0000-0000-0000-000000000004'::uuid)$$,
  'P0001',
  'Job a0000000-0000-0000-0000-000000000004 is not in a failed state',
  'retry_failed_memory_job rejects running job'
);

-- T19: authenticated cannot execute retry_failed_memory_job
select ok(
  not has_function_privilege('authenticated',
    'public.retry_failed_memory_job(uuid)', 'EXECUTE'),
  'authenticated cannot execute retry_failed_memory_job'
);

-- T20: permanently_failed is excluded from "earlier incomplete" check
-- Setup: seq 1 succeeded (last_memory_sequence=1), seq 2 is permanently_failed,
-- seq 3 is queued. claim expects sequence = last_memory_sequence + 1 = 2,
-- but seq 2 is permanently_failed so claim cannot pick it.
-- Seq 3 would need seq 2 to have succeeded. This verifies that
-- permanently_failed jobs don't block the "not exists earlier incomplete" check
-- even though the strict sequence gate still prevents out-of-order claims.
update public.memory_jobs
   set status = 'succeeded'
 where id = 'a0000000-0000-0000-0000-000000000004'::uuid;
update public.stories set last_memory_sequence = 1
 where id = 'a0000000-0000-0000-0000-000000000002'::uuid;

insert into public.story_segments (id, story_id, sequence, content, model, prompt_used)
  values (
    'a0000000-0000-0000-0000-000000000005'::uuid,
    'a0000000-0000-0000-0000-000000000002'::uuid,
    2, 'Chapter 2', 'test-model', 'test prompt'
  ),
  (
    'a0000000-0000-0000-0000-000000000006'::uuid,
    'a0000000-0000-0000-0000-000000000002'::uuid,
    3, 'Chapter 3', 'test-model', 'test prompt'
  );

-- Mark seg2 job as permanently_failed, seg3 job as queued
update public.memory_jobs set status = 'permanently_failed', attempts = 5
 where segment_id = 'a0000000-0000-0000-0000-000000000005'::uuid;

-- The strict sequence gate (j.sequence = last_memory_sequence + 1) means
-- seq 3 (sequence=3) can't be picked when last_memory_sequence=1 (needs 2).
-- But seq 2 is permanently_failed, so claim returns nothing — correct behavior.
select is(
  (select count(*)::integer from public.claim_memory_job()),
  0,
  'claim_memory_job returns nothing when next sequence is permanently_failed and no earlier claimable job exists'
);

-- =====================================================================
-- PART 3: latency_metrics privileges & latency_percentiles
-- =====================================================================

-- T21: anon cannot access latency_metrics
select ok(
  not has_table_privilege('anon', 'public.latency_metrics', 'SELECT'),
  'anon cannot SELECT latency_metrics'
);

-- T22: authenticated cannot access latency_metrics
select ok(
  not has_table_privilege('authenticated', 'public.latency_metrics', 'SELECT'),
  'authenticated cannot SELECT latency_metrics'
);

-- T23: service_role can SELECT latency_metrics
select ok(
  has_table_privilege('service_role', 'public.latency_metrics', 'SELECT'),
  'service_role can SELECT latency_metrics'
);

-- T24: service_role can INSERT latency_metrics
select ok(
  has_table_privilege('service_role', 'public.latency_metrics', 'INSERT'),
  'service_role can INSERT latency_metrics'
);

-- T25: record_latency_metric RPC works
select lives_ok(
  $$select public.record_latency_metric(
    'req-latency-1',
    'a0000000-0000-0000-0000-000000000001'::uuid,
    'a0000000-0000-0000-0000-000000000002'::uuid,
    'generate',
    1200,
    350, 800, 100,
    'OK', 200::smallint
  )$$,
  'record_latency_metric inserts without error'
);

-- T26: Insert a few more rows for percentile computation
select public.record_latency_metric(
  'req-latency-' || i,
  'a0000000-0000-0000-0000-000000000001'::uuid,
  'a0000000-0000-0000-0000-000000000002'::uuid,
  'generate',
  (800 + i * 100)::integer,
  (200 + i * 50)::integer,
  (500 + i * 80)::integer,
  (80 + i * 10)::integer,
  'OK', 200::smallint
) from generate_series(2, 5) as i;

select is(
  (select sample_count::integer from public.latency_percentiles('generate', 60)),
  5,
  'latency_percentiles returns correct sample_count for 5 inserted rows'
);

-- T27: Percentile values are within expected range
select ok(
  (select p50_total_ms from public.latency_percentiles('generate', 60)) between 800 and 1500,
  'p50_total_ms is within expected range'
);

-- T28: latency_percentiles returns no rows for a different operation
select is(
  (select count(*)::integer from public.latency_percentiles('evaluate', 60)),
  0,
  'latency_percentiles returns no rows for evaluate when only generate data exists'
);

-- T29: authenticated cannot execute latency_percentiles
select ok(
  not has_function_privilege('authenticated',
    'public.latency_percentiles(text,integer)', 'EXECUTE'),
  'authenticated cannot execute latency_percentiles'
);

-- T30: cleanup-latency-metrics cron job exists
select is(
  (select count(*)::integer from cron.job where jobname = 'cleanup-latency-metrics' and active),
  1,
  'cleanup-latency-metrics cron job is active'
);

select * from finish();
rollback;
