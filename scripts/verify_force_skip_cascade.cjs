const { PGlite } = require('@electric-sql/pglite')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
// Keep in lockstep with scripts/verify_serial_db_local.cjs plus the new migration.
const migrations = [
  '20260920000000_security_baseline.sql',
  '20260921010000_require_invite_for_admin_created_users.sql',
  '20260921020000_add_single_use_sso_nonces.sql',
  '20260921030000_atomic_memory_commit.sql',
  '20260925093426_pin_lore_cards.sql',
  '20260925094500_serial_state_memory_commit.sql',
  '20260925094600_review_receipts.sql',
  '20260925094800_serial_state_rebuild.sql',
  '20260925094900_queue_legacy_serial_rebuild.sql',
  '20260925095000_import_private_serial_trial.sql',
  '20260925095100_hide_share_on_segment_write.sql',
  '20260925095200_guard_serial_writes.sql',
  '20260926100000_ai_controls_and_chapter_plans.sql',
  '20260926110000_atomic_generation_refund.sql',
  '20260926111000_memory_claim_timeout.sql',
  '20260926112000_replace_conflicted_draft.sql',
  '20260926113000_restore_prior_lore.sql',
  '20260926114000_plot_suggestion_leases.sql',
  '20260926115000_draft_compare_delete.sql',
  '20260926116000_paragraph_summaries_and_memory_cards.sql',
  '20260926117000_backfill_paragraph_summaries.sql',
  '20260926118000_harden_story_generation_and_paragraphs.sql',
  '20260927100000_preserve_full_outline.sql',
  '20260927101000_cleanup_rate_limits.sql',
  '20260927102000_delete_story_and_cascade_cleanup.sql',
  '20261007152000_allow_client_story_ids.sql',
  '20261115000000_reduce_memory_retry_latency.sql',
  '20261116000000_force_skip_memory_job.sql',
  '20261116001000_guard_memory_claim_commit.sql',
  '20261116002000_bind_reviews_to_context.sql',
  '20261117000000_relax_force_skip_and_cascade.sql',
]

async function seed(pg, { title, lastReviewedChapter = 0, lastMemorySequence = 0 }) {
  const state = {
    version: 1, pov: 'third', protagonist: '林晚', characters: [], facts: [], timeline: [],
    promises: [], unresolved: [], resolvedThreads: [],
    chapterPlans: Array.from({ length: 12 }, (_, index) => ({ chapter: index + 1, objective: `第${index + 1}章目标`, beats: ['行动'], requiredPayoffs: [] })),
    localArc: { goal: '完成调查', dueChapter: 10 }, lastReviewedChapter, memorySkippedChapters: [],
  }
  const story = (await pg.query('insert into public.stories(user_id,title,settings) values($1,$2,$3::jsonb) returning id',
    [USER, title, JSON.stringify({ serialState: state })] )).rows[0].id
  return { story, state }
}

const USER = '00000000-0000-4000-8000-000000000001'

;(async () => {
  const pg = await PGlite.create({ extensions: { pgcrypto } })
  try {
    await pg.exec('create extension pgcrypto;')
    await pg.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users(id uuid primary key, raw_user_meta_data jsonb not null default '{}'::jsonb);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
      grant usage on schema auth to authenticated, service_role;
      grant execute on function auth.uid(), auth.jwt() to authenticated, service_role;
      create schema cron;
      create table cron.job(jobid bigint generated always as identity primary key, jobname text unique, schedule text, command text);
      create function cron.unschedule(bigint) returns boolean language plpgsql as $$ begin delete from cron.job where jobid=$1; return found; end $$;
      create function cron.schedule(text, text, text) returns bigint language plpgsql as $$ declare scheduled_id bigint; begin
        insert into cron.job(jobname,schedule,command) values($1,$2,$3)
        on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command
        returning jobid into scheduled_id; return scheduled_id; end $$;
      insert into cron.job(jobname,schedule,command) values('memory-worker-every-5-minutes','*/5 * * * *','select public.invoke_memory_worker();');`)
    for (const name of migrations) await pg.exec(fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8'))
    await pg.query("insert into public.invitation_codes(code) values ('ABCDEFGHIJKLMNOPQRSTUVWXYZ')")
    await pg.query('insert into auth.users(id, raw_user_meta_data) values ($1, $2::jsonb)',
      [USER, JSON.stringify({ invite_code: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' })])

    const content = sequence => `第${sequence}章的正文内容，人物完成了核对并留下书面记录。${'补充细节。'.repeat(20)}`
    // story_segments already enqueue a memory_jobs row via trigger; just adapt it.
    const addSegment = async (story, sequence) => (await pg.query(
      "insert into public.story_segments(story_id,sequence,content,model) values($1,$2,$3,'test') returning id",
      [story, sequence, content(sequence)])).rows[0].id

    // Pending jobs are now skippable: the worker never claimed them, but they
    // still block every later chapter and previously had no user escape hatch.
    {
      const { story } = await seed(pg, { title: 'pending skip' })
      const segment = await addSegment(story, 1)
      await pg.query("update public.memory_jobs set status='queued',attempts=0,next_attempt_at=now()-interval '1 hour' where story_id=$1 and sequence=1", [story])
      await pg.exec('set role service_role')
      await pg.query('select public.force_skip_memory_job($1,$2)', [story, segment])
      await pg.exec('reset role')
      const story_ = (await pg.query('select last_memory_sequence,settings from public.stories where id=$1', [story])).rows[0]
      assert.equal(story_.last_memory_sequence, 1)
      assert.deepEqual(story_.settings.serialState.memorySkippedChapters, [1])
      const job = (await pg.query('select status,last_error from public.memory_jobs where story_id=$1', [story])).rows[0]
      assert.equal(job.status, 'succeeded')
      assert.match(job.last_error, /force-skipped/)
      assert.deepEqual((await pg.query('select paragraph_hash from public.story_paragraph_summaries where story_id=$1', [story])).rows.length > 0, true)
      console.log('ok pending job is skippable and records the waiver plus fingerprints')
    }

    // A retry job waiting on backoff must also be skippable.
    {
      const { story } = await seed(pg, { title: 'retry skip' })
      const segment = await addSegment(story, 1)
      await pg.query("update public.memory_jobs set status='retry',attempts=3,next_attempt_at=now()+interval '1 hour' where story_id=$1 and sequence=1", [story])
      await pg.exec('set role service_role')
      await pg.query('select public.force_skip_memory_job($1,$2)', [story, segment])
      await pg.exec('reset role')
      assert.equal((await pg.query('select last_memory_sequence from public.stories where id=$1', [story])).rows[0].last_memory_sequence, 1)
      console.log('ok retry job waiting on backoff is skippable')
    }

    // Cascading: skipping chapter 9 settles the pending chapters 10 and 11 in
    // one call, so the author is not forced to skip each one separately.
    {
      const { story } = await seed(pg, { title: 'cascade' })
      const ids = {}
      for (const sequence of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
        ids[sequence] = await addSegment(story, sequence)
      }
      // Chapters 1-8 already have their memory committed.
      await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
      await pg.query("update public.memory_jobs set status='succeeded',attempts=1 where story_id=$1 and sequence<=8", [story])
      await pg.query("update public.stories set last_memory_sequence=8, settings=jsonb_set(settings,'{serialState,lastReviewedChapter}','8'::jsonb) where id=$1", [story])
      // Chapter 10 is already failed, 11 is still retrying a backoff.
      await pg.query("update public.memory_jobs set status='failed',attempts=5 where story_id=$1 and sequence=10", [story])
      await pg.query("update public.memory_jobs set status='retry',attempts=2,next_attempt_at=now()+interval '1 hour' where story_id=$1 and sequence=11", [story])

      await pg.exec('set role service_role')
      await pg.query('select public.force_skip_memory_job($1,$2)', [story, ids[9]])
      await pg.exec('reset role')

      const story_ = (await pg.query('select last_memory_sequence,settings from public.stories where id=$1', [story])).rows[0]
      assert.equal(story_.last_memory_sequence, 11)
      assert.deepEqual(story_.settings.serialState.memorySkippedChapters, [9, 10, 11])
      assert.equal(story_.settings.serialState.lastReviewedChapter, 11)
      const unsettled = (await pg.query('select sequence from public.memory_jobs where story_id=$1 and status<>$2 order by sequence', [story, 'succeeded'])).rows
      assert.deepEqual(unsettled, [])
      assert.deepEqual((await pg.query('select sequence,status from public.memory_jobs where story_id=$1 and sequence>=9 order by sequence', [story])).rows,
        [{ sequence: 9, status: 'succeeded' }, { sequence: 10, status: 'succeeded' }, { sequence: 11, status: 'succeeded' }])
      console.log('ok one skip cascades through every later pending chapter')
    }

    // Already-succeeded chapters are left alone; only the target and later
    // unprocessed chapters advance the cursor.
    {
      const { story } = await seed(pg, { title: 'preserve done' })
      await addSegment(story, 1)
      const second = await addSegment(story, 2)
      await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
      await pg.query("update public.memory_jobs set status='succeeded',attempts=1 where story_id=$1 and sequence=1", [story])
      await pg.query("update public.stories set last_memory_sequence=1,settings=jsonb_set(settings,'{serialState,lastReviewedChapter}','1'::jsonb) where id=$1", [story])
      await pg.exec('set role service_role')
      await pg.query('select public.force_skip_memory_job($1,$2)', [story, second])
      await pg.exec('reset role')
      assert.equal((await pg.query('select last_memory_sequence from public.stories where id=$1', [story])).rows[0].last_memory_sequence, 2)
      assert.deepEqual((await pg.query("select status,last_error from public.memory_jobs where story_id=$1 and sequence=1", [story])).rows[0], { status: 'succeeded', last_error: null })
      console.log('ok completed chapters are untouched')
    }

    // The next chapter is still guarded: skipping a chapter that already has a
    // committed memory job must fail rather than silently re-advancing the cursor.
    {
      const { story } = await seed(pg, { title: 'guard' })
      const first = await addSegment(story, 1)
      await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
      await pg.query("update public.memory_jobs set status='succeeded',attempts=1 where story_id=$1", [story])
      await pg.query("update public.stories set last_memory_sequence=1,settings=jsonb_set(settings,'{serialState,lastReviewedChapter}','1'::jsonb) where id=$1", [story])
      await pg.exec('set role service_role')
      await assert.rejects(pg.query('select public.force_skip_memory_job($1,$2)', [story, first]), /out-of-order skip/)
      await pg.exec('reset role')
      console.log('ok skipping a committed chapter is rejected')
    }

    // A chapter whose job already succeeded cannot be force-skipped again.
    {
      const { story } = await seed(pg, { title: 'already done' })
      const first = await addSegment(story, 1)
      await pg.query("update public.memory_jobs set status='succeeded',attempts=1 where story_id=$1", [story])
      await pg.exec('set role service_role')
      await assert.rejects(pg.query('select public.force_skip_memory_job($1,$2)', [story, first]), /no skippable memory job/)
      await pg.exec('reset role')
      console.log('ok already-succeeded chapter is not skippable')
    }

    console.log('force-skip cascade checks passed')
  } finally {
    await pg.close()
  }
})().catch(error => { console.error('FAILED:', error && error.message ? error.message : error); if (error && error.query) console.error('QUERY:', error.query); process.exitCode = 1 })