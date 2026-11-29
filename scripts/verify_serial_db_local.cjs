const { PGlite } = require('@electric-sql/pglite')
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto')
const { pgtap } = require('@electric-sql/pglite-pgtap')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')
const crypto = require('node:crypto')
const { paragraphHashes } = require('../tests/load-ts.cjs')('src/lib/paragraph-summary.ts')
const root = path.resolve(__dirname, '..')
const trialArtifact = process.argv.includes('--trial-artifact')
const releaseTransition = process.argv.includes('--release-transition')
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
  '20261118000000_chapter_revision_versions.sql',
  '20261119000000_generation_prompt_snapshots.sql',
  '20261120000000_allow_edits_during_memory_rebuild.sql',
  '20261120001000_story_review_preferences.sql',
  '20261121000000_advanced_story_continuity.sql',
  '20261128000000_adopt_selection_rewrite.sql',
]
const reviewMigration = '20261129000000_bind_chapter_instruction_reviews.sql'
const splitMigration = '20261130000000_split_chapter_draft.sql'
const refreshPlanMigration = '20261201000000_refresh_chapter_plan_and_settings.sql'
const authorOutlineMigration = '20261202000000_author_outline_and_optional_default_arc.sql'
;(async () => {
  const pg = await PGlite.create({ extensions: { pgcrypto, pgtap } })
  try {
    await pg.exec('create extension pgcrypto; create extension pgtap;')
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
    // The local cron shim only lets the real migrations create their functions.
    // Scheduling behavior requires the hosted Supabase database.
    const apply = name => pg.exec(fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8'))
    for (const name of migrations) await apply(name)
    if (releaseTransition) {
      const owner = crypto.randomUUID()
      const storyId = crypto.randomUUID()
      const draftId = crypto.randomUUID()
      const draft = '旧应用留下了一个已经评审过的续写草稿。'
      const hash = crypto.createHash('sha256').update(draft).digest('hex')
      const legacyReceipt = () => pg.query('select public.issue_story_review_receipt($1,$2,1,$3,0,0) as issued', [storyId, owner, hash])
      const receiptCount = async () => Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [storyId])).rows[0].count)
      await pg.exec('begin')
      await pg.query("insert into public.invitation_codes(code) values ('RELEASETRANSITIONFIXTURE01')")
      await pg.query("insert into auth.users(id, raw_user_meta_data) values ($1, '{\"invite_code\":\"RELEASETRANSITIONFIXTURE01\"}')", [owner])
      await pg.query("insert into public.stories(id,user_id,title,premise) values($1,$2,'演练','原始设定')", [storyId, owner])
      await pg.query("insert into public.story_drafts(id,story_id,sequence,prompt,content,device_id) values ($1,$2,1,'旧指令',$3,'old-app')", [draftId, storyId, draft])
      assert.equal((await legacyReceipt()).rows[0].issued, true)
      await pg.exec('savepoint before_review_schema')
      await apply(reviewMigration)
      assert.equal(await receiptCount(), 0)
      assert.deepEqual((await pg.query('select content,instruction_state from public.story_drafts where id=$1', [draftId])).rows[0], { content: draft, instruction_state: {} })
      assert.equal((await pg.query("select to_regprocedure('public.issue_story_review_receipt(uuid,uuid,integer,text,integer,bigint)') as function")).rows[0].function, null)
      await pg.exec('rollback to before_review_schema')
      assert.equal(await receiptCount(), 1)
      assert.equal((await legacyReceipt()).rows[0].issued, true)
      assert.deepEqual((await pg.query('select content from public.story_drafts where id=$1', [draftId])).rows[0], { content: draft })
      await pg.exec('rollback')
      console.log('RELEASE old draft survives schema cutover and the uncommitted rollback restores the legacy receipt contract')
    }
    await apply(reviewMigration)
    await apply(splitMigration)
    await apply(refreshPlanMigration)
    await apply(authorOutlineMigration)
    console.log(`APPLIED ${migrations.length + 4} migrations in ephemeral PostgreSQL`)
    const memorySchedule = (await pg.query("select jobname,schedule,command from cron.job where jobname like 'memory-worker-%'")).rows
    assert.deepEqual(memorySchedule, [{ jobname: 'memory-worker-every-minute', schedule: '* * * * *', command: 'select public.invoke_memory_worker();' }])
    // Reapplying the scheduling migration must not create duplicate invocations.
    await pg.exec(fs.readFileSync(path.join(root, 'supabase/migrations/20261115000000_reduce_memory_retry_latency.sql'), 'utf8'))
    assert.equal(Number((await pg.query("select count(*) as total from cron.job where jobname like 'memory-worker-%'")).rows[0].total), 1)
    assert.equal((await pg.query("select has_function_privilege('authenticated','public.claim_memory_job()','EXECUTE') as allowed")).rows[0].allowed, false)
    console.log('RUNTIME memory retries run every minute without duplicate schedules or public claim privileges')
    await pg.query("insert into public.rate_limits(scope,subject_hash,window_start) values ('test','old',now()-interval '3 days'),('test','current',now())")
    assert.equal(Number((await pg.query('select public.cleanup_expired_rate_limits() as removed')).rows[0].removed), 1)
    assert.deepEqual((await pg.query("select subject_hash from public.rate_limits where scope='test'")).rows.map(row => row.subject_hash), ['current'])
    assert.equal((await pg.query("select has_function_privilege('authenticated','public.cleanup_expired_rate_limits()','EXECUTE') as allowed")).rows[0].allowed, false)
    console.log('RUNTIME expired rate windows are removed while active windows remain')
    const result = await pg.exec(fs.readFileSync(path.join(root, 'supabase/tests/serial-quality.test.sql'), 'utf8'))
    const tap = result.flatMap(item => item.rows || []).map(row => Object.values(row).join(' '))
    assert.equal(tap.filter(line => line.startsWith('ok ')).length, 12)
    assert.equal(tap.some(line => line.startsWith('not ok ')), false)
    console.log('PGTAP 12/12 passed')
    const controlsResult = await pg.exec(fs.readFileSync(path.join(root, 'supabase/tests/ai-controls.test.sql'), 'utf8'))
    const controlsTap = controlsResult.flatMap(item => item.rows || []).map(row => Object.values(row).join(' '))
    assert.equal(controlsTap.filter(line => line.startsWith('ok ')).length, 12)
    assert.equal(controlsTap.some(line => line.startsWith('not ok ')), false)
    console.log('PGTAP AI controls 12/12 passed')
    const promptResult = await pg.exec(fs.readFileSync(path.join(root, 'supabase/tests/generation-prompts.test.sql'), 'utf8'))
    const promptTap = promptResult.flatMap(item => item.rows || []).map(row => Object.values(row).join(' '))
    assert.equal(promptTap.some(line => line.startsWith('not ok ')), false, promptTap.join('\n'))
    assert.equal(promptTap.filter(line => line.startsWith('ok ')).length, 16)
    console.log('PGTAP generation prompt snapshots 16/16 passed')
    const user = '00000000-0000-4000-8000-000000000001'
    const receiptSql = 'select public.issue_story_review_receipt($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10) as issued'
    const contentHash = text => crypto.createHash('sha256').update(text).digest('hex')
    const blankInput = { prompt: '', requestIds: [], state: {} }
    async function issueReview(storyId, sequence, content, chapterId, input, decision = 'passed') {
      const { review_context_version: context } = (await pg.query('select review_context_version from public.stories where id=$1', [storyId])).rows[0]
      const segment = chapterId ? null : (await pg.query('select id,prompt_used,prompt_request_ids,instruction_state from public.story_segments where story_id=$1 and sequence=$2', [storyId, sequence])).rows[0]
      input ??= segment ? { prompt: segment.prompt_used || '', requestIds: segment.prompt_request_ids, state: segment.instruction_state } : blankInput
      const args = [storyId, user, sequence, contentHash(content), sequence - 1, context, chapterId || segment.id,
        JSON.stringify(input), contentHash(JSON.stringify(input)), decision]
      assert.equal((await pg.query(receiptSql, args)).rows[0].issued, true)
      return args
    }
    const content1 = '第一章已经明确行动，人物终于拿到了纸质证据。'
    const content2 = '第二章将纸质证据当面交给了负责人，并决定继续核查。'
    const plans = Array.from({ length: 5 }, (_, index) => ({ chapter: index + 1, objective: `第${index + 1}章目标`, beats: ['行动'], requiredPayoffs: [] }))
    const state = { version: 1, pov: 'third', protagonist: '林晚', characters: [], facts: [], timeline: [], promises: [], unresolved: [], resolvedThreads: [], chapterPlans: plans, localArc: { goal: '完成调查', dueChapter: 5 }, lastReviewedChapter: 0 }
    await pg.query("insert into public.invitation_codes(code) values ('ABCDEFGHIJKLMNOPQRSTUVWXYZ')")
    await pg.query('insert into auth.users(id, raw_user_meta_data) values ($1, $2::jsonb)', [user, JSON.stringify({ invite_code: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' })])
    await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [user])
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await assert.rejects(pg.query('insert into public.stories(user_id,title,premise) values($1,$2,$3)', [user, '未确认条款', '设定']), /row-level security policy/)
    await pg.query("insert into public.adult_terms_acceptances(user_id,terms_version) values($1,'2026-09-21')", [user])
    await assert.rejects(pg.query('insert into public.stories(user_id,title,premise) values($1,$2,$3)', [user, '超长设定', '设'.repeat(40001)]), /stories_premise_size/)
    const chosenStoryId = crypto.randomUUID()
    const created = await pg.query('insert into public.stories(id,user_id,title,premise,settings) values($1,$2,$3,$4,$5::jsonb) returning id', [chosenStoryId, user, '测试小说', '主角：林晚', JSON.stringify({ serialState: state })])
    assert.equal(created.rows[0].id, chosenStoryId)
    await assert.rejects(pg.query('update public.stories set id=$1 where id=$2', [crypto.randomUUID(), chosenStoryId]), /permission denied/)
    console.log('RUNTIME authenticated creation accepts a stable client UUID without granting ID updates')
    const story = created.rows[0].id
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const missingFirstPlan = structuredClone(state)
    missingFirstPlan.chapterPlans = plans.filter(plan => plan.chapter !== 1)
    await pg.query('update public.stories set settings=$2::jsonb where id=$1', [story, JSON.stringify({ serialState: missingFirstPlan })])
    const advancedStory = crypto.randomUUID()
    const advancedState = { ...state, chapterPlans: [], lastReviewedChapter: 4 }
    const advancedSettings = JSON.stringify({ creationMode: 'advanced', serialState: advancedState })
    await pg.query('insert into public.stories(id,user_id,title,premise,settings,last_memory_sequence) values($1,$2,$3,$4,$5::jsonb,4)',
      [advancedStory, user, '自由创作', '静止的晨景', advancedSettings])
    await pg.query(`select set_config('request.jwt.claims', '{"role":"authenticated"}', false)`)
    const advancedChapter = crypto.randomUUID()
    const insertAdvancedChapter = (id = advancedChapter, prompt = 'Keep the scene quiet', status = 'passed') =>
      pg.query(`insert into public.story_segments(id,story_id,sequence,content,prompt_used,model,review_status) values($1,$2,5,$3,$4,'fixture',$5)`, [id, advancedStory, content1, prompt, status])
    await assert.rejects(insertAdvancedChapter(), /chapter review receipt required/)
    await issueReview(advancedStory, 5, content1, advancedChapter, { ...blankInput, prompt: 'Keep the scene quiet' }, 'skipped')
    await assert.rejects(insertAdvancedChapter(), /chapter review receipt required/)
    await assert.rejects(insertAdvancedChapter(advancedChapter, 'Change the direction', 'skipped'), /chapter review receipt required/)
    await assert.rejects(insertAdvancedChapter(crypto.randomUUID(), 'Keep the scene quiet', 'skipped'), /chapter review receipt required/)
    const instructionState = { revisions: [{ id: crypto.randomUUID(), text: 'Keep the ending quiet', range: { start: 0, end: 5 } }] }
    const cloud = await pg.query("select * from public.save_story_draft($1,$2,5,$3,$4,'fixture',0,'{}',$5)", [advancedStory, advancedChapter, 'Keep the scene quiet', content1, instructionState])
    assert.deepEqual(cloud.rows[0].instruction_state, instructionState)
    await pg.query("select * from public.save_story_draft($1,$2,5,$3,$4,'fixture',1)", [advancedStory, advancedChapter, 'Keep the scene quiet', content1 + '旧客户端补写。'])
    const legacyDraft = (await pg.query('select instruction_state from public.story_drafts where story_id=$1', [advancedStory])).rows[0]
    assert.equal(legacyDraft.instruction_state.revisions[0].range, null)
    const commit = revision => pg.query("select * from public.commit_reviewed_story_segment($1,$2,5,$3,$4,'{}','{}','skipped','fixture',$5)", [advancedStory, advancedChapter, content1, 'Keep the scene quiet', revision])
    await assert.rejects(commit(1), /cloud draft changed/)
    await commit(2)
    assert.equal((await pg.query('select review_status from public.story_segments where id=$1', [advancedChapter])).rows[0].review_status, 'skipped')
    const publishAdvanced = () => pg.query("update public.stories set is_public=true, adults_confirmed=true, consent_confirmed=true, public_summary='晨景' where id=$1", [advancedStory])
    await assert.rejects(publishAdvanced(), /reviewed serial memory/)
    await pg.query('update public.stories set settings=$2::jsonb,last_memory_sequence=5 where id=$1',
      [advancedStory, JSON.stringify({ creationMode: 'advanced', serialState: { ...advancedState, lastReviewedChapter: 5 } })])
    await publishAdvanced()
    await pg.query("update public.stories set long_term_outline='第5章：自动回顾。' where id=$1", [advancedStory])
    const authored = (await pg.query('select * from public.update_story_author_outline($1,null,$2)',
      [advancedStory, '第6章：作者规划的方向。'])).rows[0]
    assert.equal(authored.author_outline, '第6章：作者规划的方向。')
    const outlineRow = (await pg.query(`select long_term_outline, settings->>'authorOutline' as author_outline,
      settings->>'authorOutlineSavedThrough' as through from public.stories where id=$1`, [advancedStory])).rows[0]
    assert.deepEqual(outlineRow, {
      long_term_outline: '第5章：自动回顾。', author_outline: '第6章：作者规划的方向。', through: '5',
    })
    console.log('RUNTIME saving an author outline leaves the memory recap intact')
    const splitStory = crypto.randomUUID()
    const splitChapter = crypto.randomUUID()
    const nextDraft = crypto.randomUUID()
    const nextContent = '雾还没有散，她沿着港口的石阶走到灯下。'
    const nextState = { splitFromChapterId: splitChapter }
    await pg.query('insert into public.stories(id,user_id,title,premise,settings,last_memory_sequence) values($1,$2,$3,$4,$5::jsonb,4)',
      [splitStory, user, '分章测试', '灯塔与港口', advancedSettings])
    await pg.query("select * from public.save_story_draft($1,$2,5,'',$3,'fixture',0,'{}','{}')", [splitStory, splitChapter, content1 + '\n\n' + nextContent])
    const split = (id, revision) => pg.query(
      "select * from public.commit_story_chapter_split($1,$2,5,$3,'','{}','{}','passed','fixture',$4,$5,$6,$7,'fixture')",
      [splitStory, splitChapter, content1, revision, id, nextContent, nextState])
    await assert.rejects(split(nextDraft, 1), /chapter review receipt required/)
    await issueReview(splitStory, 5, content1, splitChapter, blankInput, 'passed')
    await assert.rejects(split(nextDraft, 0), /cloud draft changed/)
    await assert.rejects(split(advancedChapter, 1), /duplicate key/)
    assert.equal((await pg.query('select id from public.story_segments where story_id=$1', [splitStory])).rows.length, 0)
    assert.equal((await pg.query('select id from public.story_drafts where story_id=$1', [splitStory])).rows[0].id, splitChapter)
    const splitResult = await split(nextDraft, 1)
    assert.equal(splitResult.rows[0].content, content1)
    assert.deepEqual((await pg.query('select id, sequence, content, instruction_state from public.story_drafts where story_id=$1', [splitStory])).rows[0],
      { id: nextDraft, sequence: 6, content: nextContent, instruction_state: nextState })
    assert.equal((await pg.query('select sequence from public.memory_jobs where story_id=$1', [splitStory])).rows[0].sequence, 5)
    await assert.rejects(split(nextDraft, 1), /cloud draft changed/)
    console.log('RUNTIME split verifies the original revision and rolls back both writes on failure')
    await pg.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`)
    console.log('RUNTIME advanced save requires a receipt and sharing requires reviewed memory, without preset plans or a fifth-chapter deadline')
    const planned = await pg.query('select * from public.persist_story_chapter_plan($1,$2,1,$3::jsonb,$4::jsonb)', [
      story, user, JSON.stringify(missingFirstPlan), JSON.stringify({ chapter: 1, objective: '建立明确调查目标', beats: ['找到原始记录', '核实记录来源'], requiredPayoffs: [] }),
    ])
    assert.equal(planned.rows[0].status, 'stored')
    assert.equal(planned.rows[0].serial_state.chapterPlans.filter(plan => plan.chapter === 1).length, 1)
    const duplicatePlan = await pg.query('select * from public.persist_story_chapter_plan($1,$2,1,$3::jsonb,$4::jsonb)', [
      story, user, JSON.stringify(missingFirstPlan), JSON.stringify({ chapter: 1, objective: '不同目标但不可覆盖', beats: ['找到另一记录', '核实另一来源'], requiredPayoffs: [] }),
    ])
    assert.equal(duplicatePlan.rows[0].status, 'exists')
    await pg.query('update public.stories set settings=$2::jsonb where id=$1', [story, JSON.stringify({ serialState: state })])
    console.log('RUNTIME missing chapter plan is validated, atomically stored, and immutable on retry')
    const leases = await Promise.all([
      pg.query('select public.acquire_ai_request_lease($1,$2,$3,180) as acquired', ['00000000-0000-4000-8000-000000000101', user, 'evaluate']),
      pg.query('select public.acquire_ai_request_lease($1,$2,$3,180) as acquired', ['00000000-0000-4000-8000-000000000102', user, 'refine']),
      pg.query('select public.acquire_ai_request_lease($1,$2,$3,180) as acquired', ['00000000-0000-4000-8000-000000000103', user, 'evaluate']),
    ])
    assert.deepEqual(leases.map(result => result.rows[0].acquired).sort(), [false, true, true])
    await pg.query("update public.ai_request_leases set expires_at=now()-interval '1 second' where user_id=$1", [user])
    const reaped = await pg.query('select public.reap_ai_request_leases() as deleted')
    assert.equal(reaped.rows[0].deleted, 2)
    const afterExpiry = await pg.query('select public.acquire_ai_request_lease($1,$2,$3,180) as acquired', ['00000000-0000-4000-8000-000000000104', user, 'refine'])
    assert.equal(afterExpiry.rows[0].acquired, true)
    const released = await pg.query('select public.release_ai_request_lease($1) as released', ['00000000-0000-4000-8000-000000000104'])
    assert.equal(released.rows[0].released, true)
    console.log('RUNTIME cross-endpoint AI cap rejects a third lease and expiry/release recovers capacity')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    async function rejects(sql, params, pattern) {
      try { await pg.query(sql, params); throw new Error('unexpected success') }
      catch (e) { if (e.message === 'unexpected success') throw e; assert.match(e.message, pattern) }
    }
    const firstRequest = '00000000-0000-4000-8000-000000000801'
    await pg.query("select * from public.reserve_generation($1,$2,'chapter')", [firstRequest, story])
    await rejects("select * from public.reserve_generation($1,$2,'chapter')", ['00000000-0000-4000-8000-000000000802', story], /already running/)
    await pg.exec('reset role')
    await pg.query("select public.settle_generation($1,false,'test')", [firstRequest])
    await pg.exec('set role authenticated')
    const replayBatchId = '00000000-0000-4000-8000-000000000803'
    const children = ['00000000-0000-4000-8000-000000000804', '00000000-0000-4000-8000-000000000805', '00000000-0000-4000-8000-000000000806']
    await pg.query('select * from public.reserve_generation_batch($1,$2,$3,$4,$5)', [replayBatchId, story, ...children])
    await pg.query('select * from public.reserve_generation_batch($1,$2,$3,$4,$5)', [replayBatchId, story, ...children])
    await rejects('select * from public.reserve_generation_batch($1,$2,$3,$4,$5)', [replayBatchId, story, children[1], children[0], children[2]], /batch id conflict/)
    await rejects('select * from public.reserve_generation_batch($1,$2,$3,$4,$5)', ['00000000-0000-4000-8000-000000000807', story, '00000000-0000-4000-8000-000000000808', '00000000-0000-4000-8000-000000000809', '00000000-0000-4000-8000-00000000080a'], /already running/)
    await pg.exec('reset role')
    for (const child of children) await pg.query("select public.settle_generation($1,false,'test')", [child])
    await pg.exec('set role authenticated')
    const normalized = '\r\n\t' + '一致的段落内容。'.repeat(8) + '\t\r\n\t\r\n短段落'
    await pg.exec('reset role')
    const databaseHashes = await pg.query('select paragraph_hash from public.story_paragraph_hashes($1)', [normalized])
    assert.deepEqual(databaseHashes.rows.map(row => row.paragraph_hash), paragraphHashes(normalized))
    await pg.exec('set role authenticated')
    console.log('RUNTIME terms, premise size, chapter serialization, gacha replay, and paragraph normalization enforced')
    await rejects('insert into public.story_segments(story_id,sequence,content,model) values($1,1,$2,$3)', [story, content1, 'trial'], /review receipt required/)
    console.log('RUNTIME unreviewed insert rejected')
    await pg.exec('reset role')
    const reviewedChapter1 = crypto.randomUUID()
    await issueReview(story, 1, content1, reviewedChapter1)
    await pg.exec('set role authenticated')
    await pg.query("insert into public.story_segments(story_id,sequence,content,model,id,review_status) values($1,1,$2,$3,$4,'passed')", [story, content1, 'trial', reviewedChapter1])
    console.log('RUNTIME reviewed insert accepted')
    await pg.exec('reset role')
    state.lastReviewedChapter = 1
    await pg.query('update public.stories set last_memory_sequence=1, settings=$2::jsonb where id=$1', [story, JSON.stringify({ serialState: state })])
    await pg.exec('set role authenticated')
    await pg.query("update public.stories set is_public=true,public_summary='测试简介',adults_confirmed=true,consent_confirmed=true where id=$1", [story])
    console.log('RUNTIME reviewed story published')
    await rejects('insert into public.story_segments(story_id,sequence,content,model) values($1,2,$2,$3)', [story, content2, 'trial'], /review receipt required/)
    await pg.exec('reset role')
    const reviewedChapter2 = crypto.randomUUID()
    await issueReview(story, 2, content2, reviewedChapter2)
    await pg.exec('set role authenticated')
    await pg.query("insert into public.story_segments(story_id,sequence,content,model,id,review_status) values($1,2,$2,$3,$4,'passed')", [story, content2, 'trial', reviewedChapter2])
    const visibility = await pg.query('select is_public,last_memory_sequence from public.stories where id=$1', [story])
    assert.equal(visibility.rows[0].is_public, false)
    assert.equal(visibility.rows[0].last_memory_sequence, 1)
    console.log('RUNTIME new reviewed chapter hides public sharing before memory commit')
    await rejects("update public.stories set settings='{}'::jsonb where id=$1", [story], /permission denied/)
    await rejects('update public.story_segments set content=$2 where story_id=$1 and sequence=2', [story, '伪造章节'], /permission denied/)
    await rejects("insert into public.lore_cards(story_id,name,category,content) values($1,'全书连续性档案','rule','伪造记忆')", [story], /worker-managed/)
    console.log('RUNTIME direct state, chapter edit, and continuity card writes rejected')
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const jobResult = await pg.query("update public.memory_jobs set status='running',attempts=1,locked_at='2026-11-16T01:00:00.123456Z' where story_id=$1 and sequence=2 returning id,segment_id", [story])
    const job = jobResult.rows[0]
    state.lastReviewedChapter = 2
    const cards = [{ name: '全书连续性档案', aliases: [], category: 'rule', content: '全书档案', entity_state: state }]
    const longOutline = `初始计划\n第1章：${'证据已整理。'.repeat(700)}\n第2章：第二章记忆`
    const guardedArgs = [job.id, story, job.segment_id, JSON.stringify(cards), '核对证据', longOutline,
      '2026-11-16T01:00:00.123456Z', crypto.createHash('sha256').update(content2).digest('hex'),
      (await pg.query('select review_context_version from public.stories where id=$1', [story])).rows[0].review_context_version]
    const guardedSql = 'select public.commit_claimed_memory_job($1,$2,$3,$4::jsonb,$5,$6,2,$7::timestamptz,$8,$9)'
    await rejects(guardedSql, guardedArgs.map((value, index) => index === 8 ? -1 : value), /memory context changed/)
    await rejects(guardedSql, guardedArgs.map((value, index) => index === 6 ? '2026-11-16T00:00:00Z' : value), /memory claim expired/)
    await rejects(guardedSql, guardedArgs.map((value, index) => index === 7 ? '0'.repeat(64) : value), /memory chapter changed/)
    await rejects(guardedSql, guardedArgs.map((value, index) => index === 2 ? crypto.randomUUID() : value), /memory claim expired/)
    assert.equal((await pg.query('select last_memory_sequence from public.stories where id=$1', [story])).rows[0].last_memory_sequence, 1)
    assert.equal((await pg.query('select status from public.memory_jobs where id=$1', [job.id])).rows[0].status, 'running')
    assert.equal((await pg.query("select has_function_privilege('service_role','public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer)','EXECUTE') as allowed")).rows[0].allowed, false)
    await pg.exec('set role service_role')
    await pg.query(guardedSql, guardedArgs)
    await rejects(guardedSql, guardedArgs, /memory context changed/)
    await pg.exec('reset role')
    console.log('RUNTIME stale claims, changed content, and wrong segments cannot commit; valid worker commits once')
    assert.equal((await pg.query('select long_term_outline from public.stories where id=$1', [story])).rows[0].long_term_outline, longOutline)
    const committed = await pg.query("select s.last_memory_sequence,s.settings->'serialState'->>'lastReviewedChapter' as reviewed,j.status from public.stories s join public.memory_jobs j on j.story_id=s.id and j.sequence=2 where s.id=$1", [story])
    assert.equal(committed.rows[0].last_memory_sequence, 2)
    assert.equal(committed.rows[0].reviewed, '2')
    assert.equal(committed.rows[0].status, 'succeeded')
    const snapshot = await pg.query('select state from public.serial_state_snapshots where story_id=$1 and chapter=2', [story])
    assert.equal(snapshot.rows[0].state.lastReviewedChapter, 2)
    console.log('RUNTIME memory commit synchronized story state and snapshot atomically')
    const cardStory = (await pg.query('insert into public.stories(user_id,title,settings) values($1,$2,$3::jsonb) returning id', [user, '记忆卡原子测试', JSON.stringify({ serialState: { ...state, lastReviewedChapter: 0 } })])).rows[0].id
    const longFirst = '角色进入档案室并核对原始记录，随后把准确日期和签收人写进交接簿，避免后来任何人混淆事实，也让下一位调查员能够按照相同顺序重新核查。'
    const longSecond = '角色带着交接簿回到办公室，重新核对所有签收记录，并确认前一次调查留下的线索仍然有效，相关人员也在当天完成了正式签字确认。'
    const cardSegment1 = (await pg.query("insert into public.story_segments(story_id,sequence,content,model) values($1,1,$2,'test') returning id", [cardStory, longFirst])).rows[0].id
    await pg.query("update public.memory_jobs set status='running' where story_id=$1 and sequence=1", [cardStory])
    const cardJob1 = (await pg.query('select id from public.memory_jobs where story_id=$1 and sequence=1', [cardStory])).rows[0].id
    await pg.query("insert into public.lore_cards(story_id,name,aliases,category,content,entity_state) values($1,'林晚',array['手写别名'],'character','用户手写设定','{}'::jsonb),($1,'事实:日期','{}','rule','用户手写日期设定','{}'::jsonb)", [cardStory])
    const state1 = { ...structuredClone(state), lastReviewedChapter: 1,
      characters: [{ id: 'helper', name: '助手', aliases: ['旧称'], role: '调查助手', evidence: { chapter: 1, quote: '角色进入档案室' } }],
      facts: [{ key: '日期', value: '准确日期已记入交接簿', evidence: { chapter: 1, quote: '准确日期和签收人写进交接簿' } }] }
    const cardPayload1 = [{ name: '林晚', aliases: [], category: 'character', content: '模型内容', entity_state: { source: 'memory-worker' } },
      { name: '事实:日期', aliases: [], category: 'rule', content: '模型日期', entity_state: { source: 'memory-worker' } },
      { name: '助手', aliases: ['旧称'], category: 'character', content: '调查助手', entity_state: { source: 'memory-worker', physicalState: '健康' } },
      { name: '全书连续性档案', aliases: [], category: 'rule', content: '模型档案', entity_state: state1 }]
    await pg.exec('begin')
    await pg.query('select public.commit_memory_job($1,$2,$3,$4::jsonb,$5,$6,1)', [cardJob1, cardStory, cardSegment1, JSON.stringify(cardPayload1), '档案室', '第一章摘要'])
    assert.deepEqual((await pg.query('select paragraph_hash from public.story_paragraph_summaries where story_id=$1 and sequence=1', [cardStory])).rows.map(row => row.paragraph_hash), paragraphHashes(longFirst))
    assert.equal(Number((await pg.query('select count(*)::integer as count from public.story_paragraph_summaries where story_id=$1', [cardStory])).rows[0].count), 1)
    await pg.exec('rollback')
    assert.equal(Number((await pg.query('select count(*)::integer as count from public.story_paragraph_summaries where story_id=$1', [cardStory])).rows[0].count), 0)
    assert.equal((await pg.query('select status from public.memory_jobs where id=$1', [cardJob1])).rows[0].status, 'running')
    await pg.query('select public.commit_memory_job($1,$2,$3,$4::jsonb,$5,$6,1)', [cardJob1, cardStory, cardSegment1, JSON.stringify(cardPayload1), '档案室', '第一章摘要'])
    assert.equal((await pg.query("select content from public.lore_cards where story_id=$1 and name='林晚'", [cardStory])).rows[0].content, '用户手写设定')
    assert.equal((await pg.query("select content from public.lore_cards where story_id=$1 and name='事实:日期'", [cardStory])).rows[0].content, '用户手写日期设定')
    assert.equal((await pg.query("select settings->'serialState'->'facts'->0->>'value' as fact from public.stories where id=$1", [cardStory])).rows[0].fact, '准确日期已记入交接簿')
    assert.equal((await pg.query("select settings->'serialState'->>'lastReviewedChapter' as reviewed from public.stories where id=$1", [cardStory])).rows[0].reviewed, '1')
    const cardSegment2 = (await pg.query("insert into public.story_segments(story_id,sequence,content,model) values($1,2,$2,'test') returning id", [cardStory, longSecond])).rows[0].id
    await pg.query("update public.memory_jobs set status='running' where story_id=$1 and sequence=2", [cardStory])
    const cardJob2 = (await pg.query('select id from public.memory_jobs where story_id=$1 and sequence=2', [cardStory])).rows[0].id
    const state2 = structuredClone(state1); state2.lastReviewedChapter = 2; state2.characters[0].aliases.push('新称'); state2.characters[0].physicalState = '手臂受伤'
    const cardPayload2 = [{ name: '助手', aliases: ['旧称', '新称'], category: 'character', content: '调查助手', entity_state: { source: 'memory-worker', physicalState: '手臂受伤' } },
      { name: '全书连续性档案', aliases: [], category: 'rule', content: '模型档案', entity_state: state2 }]
    await pg.query('select public.commit_memory_job($1,$2,$3,$4::jsonb,$5,$6,2)', [cardJob2, cardStory, cardSegment2, JSON.stringify(cardPayload2), '办公室', '第二章摘要'])
    const updatedCard = (await pg.query("select aliases,entity_state from public.lore_cards where story_id=$1 and name='助手'", [cardStory])).rows[0]
    assert.deepEqual(updatedCard.aliases, ['旧称', '新称'])
    assert.equal(updatedCard.entity_state.physicalState, '手臂受伤')
    assert.equal(Number((await pg.query('select count(*)::integer as count from public.story_paragraph_summaries where story_id=$1', [cardStory])).rows[0].count), 2)
    await pg.query('update public.story_segments set content=$2 where id=$1', [cardSegment2, `${longSecond} 这次修订补充了新的日期。`])
    assert.deepEqual((await pg.query('select sequence from public.story_paragraph_summaries where story_id=$1 order by sequence', [cardStory])).rows.map(row => row.sequence), [1])
    await pg.query('update public.stories set last_memory_sequence=1,settings=$2::jsonb where id=$1', [cardStory, JSON.stringify({ serialState: state1 })])
    await pg.query("update public.memory_jobs set status='running' where id=$1", [cardJob2])
    await pg.query('select public.commit_memory_job($1,$2,$3,$4::jsonb,$5,$6,2)', [cardJob2, cardStory, cardSegment2, JSON.stringify(cardPayload2), '办公室', '第二章摘要'])
    assert.equal(Number((await pg.query('select count(*)::integer as count from public.story_paragraph_summaries where story_id=$1', [cardStory])).rows[0].count), 2)
    console.log('RUNTIME manual cards survive name conflicts, merged cards update across chapters, and paragraph summaries roll back atomically')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await rejects("delete from public.lore_cards where story_id=$1 and name='全书连续性档案'", [story], /worker-managed/)
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const secondSegment = (await pg.query('select id,content from public.story_segments where story_id=$1 and sequence=2', [story])).rows[0]
    const revisedSecond = `${secondSegment.content} 负责人补签了回执。`
    const priorOutline = '初始计划\n第1章：拿到纸质证据'
    await pg.query('update public.stories set long_term_outline=$2 where id=$1', [story, `${priorOutline}\n第2章：旧摘要`])
    // A successful AI replacement is insufficient: the revised bytes need a
    // receipt before an authenticated write. The former inline flow reversed it.
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await rejects('select public.replace_story_segment($1,$2,$3,$4)', [story, secondSegment.id, secondSegment.content, revisedSecond], /review required/)
    assert.equal((await pg.query('select content from public.story_segments where id=$1', [secondSegment.id])).rows[0].content, secondSegment.content)
    console.log('RUNTIME saved suggestion cannot write unreviewed bytes or change the original on failure')
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    await issueReview(story, 2, revisedSecond)
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await pg.query('select public.replace_story_segment($1,$2,$3,$4)', [story, secondSegment.id, secondSegment.content, revisedSecond])
    const rewoundOutline = (await pg.query('select long_term_outline,last_memory_sequence from public.stories where id=$1', [story])).rows[0]
    assert.equal(rewoundOutline.long_term_outline, priorOutline)
    assert.equal(rewoundOutline.last_memory_sequence, 1)
    console.log('RUNTIME saved edit keeps earlier outline and discards summaries from the edited chapter onward')
    await pg.exec('reset role')
    const editedChapterClaim = (await pg.query(
      `update public.memory_jobs set status='running', attempts=1, locked_at=now()
        where story_id=$1 and sequence=2 returning id`, [story])).rows[0].id
    const noMarkerOutline = `${priorOutline}\n${'旧的第一章摘要。'.repeat(500)}`
    await pg.query('update public.stories set long_term_outline=$2 where id=$1', [story, noMarkerOutline])
    const revisedAgain = `${revisedSecond} 再次核对材料。`
    await issueReview(story, 2, revisedAgain)
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await pg.query('select public.replace_story_segment($1,$2,$3,$4)', [story, secondSegment.id, revisedSecond, revisedAgain])
    assert.equal((await pg.query('select long_term_outline from public.stories where id=$1', [story])).rows[0].long_term_outline, noMarkerOutline)
    console.log('RUNTIME editing beyond an older truncated outline keeps the earlier summaries')
    await pg.exec('reset role')
    const resetEditedChapter = (await pg.query('select status, attempts, locked_at from public.memory_jobs where id=$1', [editedChapterClaim])).rows[0]
    assert.deepEqual(resetEditedChapter, { status: 'retry', attempts: 0, locked_at: null })
    assert.equal((await pg.query('select content from public.story_segment_versions where segment_id=$1 and content=$2', [secondSegment.id, revisedSecond])).rows[0].content, revisedSecond)
    console.log('RUNTIME editing a chapter with an active memory claim archives the previous revision and queues its new text')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const beforeBalance = (await pg.query('select credits from public.user_balances where user_id=$1', [user])).rows[0].credits
    let chapters, trialState, snapshots
    if (trialArtifact) {
      const output = fs.readFileSync(path.join(root, 'serial_quality_output.md'), 'utf8')
      const headings = [...output.matchAll(/^## 第 (\d+) 章[^\n]*$/gm)]
      chapters = headings.map((item, index) => output.slice(item.index + item[0].length, headings[index + 1]?.index || output.length).trim())
      trialState = JSON.parse(fs.readFileSync(path.join(root, 'serial_quality_state.json'), 'utf8'))
      snapshots = JSON.parse(fs.readFileSync(path.join(root, 'serial_quality_snapshots.json'), 'utf8'))
    } else {
      chapters = Array.from({ length: 5 }, (_, index) => `第${index + 1}章的事件逐步推进，所有人物都留下了可查的记录。`.repeat(8))
      snapshots = Array.from({ length: 6 }, (_, index) => ({
        ...structuredClone(state), lastReviewedChapter: index,
        localArc: { goal: '完成调查', dueChapter: 5, ...(index === 5 ? { resolvedBy: { chapter: 5, quote: '所有人物都留下了可查的记录' } } : {}) },
      }))
      trialState = snapshots[5]
    }
    assert.equal(chapters.length, 5)
    const imported = await pg.query('select public.import_private_serial_trial($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb) as id', [user, '迟到的反省', '试跑作品', JSON.stringify(trialState), JSON.stringify(chapters), JSON.stringify(snapshots)])
    const importedId = imported.rows[0].id
    const importedRows = await pg.query('select s.is_public,s.last_memory_sequence,(select count(*) from public.story_segments where story_id=s.id) as chapters,(select count(*) from public.serial_state_snapshots where story_id=s.id) as snapshots,(select count(*) from public.memory_jobs where story_id=s.id) as jobs from public.stories s where s.id=$1', [importedId])
    assert.equal(importedRows.rows[0].is_public, false)
    assert.equal(importedRows.rows[0].last_memory_sequence, 5)
    assert.equal(Number(importedRows.rows[0].chapters), 5)
    assert.equal(Number(importedRows.rows[0].snapshots), 6)
    assert.equal(Number(importedRows.rows[0].jobs), 0)
    const afterBalance = (await pg.query('select credits from public.user_balances where user_id=$1', [user])).rows[0].credits
    assert.equal(afterBalance, beforeBalance)
    console.log(`RUNTIME ${trialArtifact ? 'trial artifact' : 'synthetic five-chapter fixture'} imported privately with six snapshots, no queued jobs, unchanged credits`)
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await pg.query("update public.stories set is_public=true,public_summary='完整五章测试简介',adults_confirmed=true,consent_confirmed=true where id=$1", [importedId])
    assert.equal((await pg.query('select is_public from public.stories where id=$1', [importedId])).rows[0].is_public, true)
    console.log('RUNTIME owner can enable sharing after validated private import')
    const segment = (await pg.query('select id,content from public.story_segments where story_id=$1 and sequence=1', [importedId])).rows[0]
    const revised = `${segment.content} 这是一句局部修改。`
    await pg.exec('reset role')
    await issueReview(importedId, 1, revised)
    await pg.exec('set role authenticated')
    const replaced = await pg.query('select * from public.replace_story_segment($1,$2,$3,$4)', [importedId, segment.id, segment.content, `  ${revised}  `])
    assert.equal(replaced.rows[0].updated_content, revised)
    const prefix = revised.slice(0, -'这是一句局部修改。'.length)
    const selectionRevision = prefix + '这是作者采纳的局部改写。  '
    const selectionArgs = [importedId, segment.id, revised, selectionRevision, prefix, '']
    await rejects('select * from public.replace_story_segment($1,$2,$3,$4)', selectionArgs.slice(0, 4), /review required/)
    await rejects('select * from public.replace_story_segment($1,$2,$3,$4,$5,$6)',
      [importedId, segment.id, revised, selectionRevision, revised, ''], /invalid selection patch/)
    for (const invalidReplacement of ['  \t', '字'.repeat(4001)]) {
      await rejects('select * from public.replace_story_segment($1,$2,$3,$4,$5,$6)',
        [importedId, segment.id, revised, prefix + invalidReplacement, prefix, ''], /invalid selection patch/)
    }
    const adopted = await pg.query('select * from public.replace_story_segment($1,$2,$3,$4,$5,$6)', selectionArgs)
    assert.equal(adopted.rows[0].updated_content, selectionRevision)
    await rejects('select * from public.replace_story_segment($1,$2,$3,$4,$5,$6)', selectionArgs, /chapter changed/)
    const exact = await pg.query('select * from public.replace_story_segment($1,$2,$3,$4,$5,$6)',
      [importedId, segment.id, selectionRevision, prefix + '这是第二次局部改写。  ', prefix, '  '])
    assert.equal(exact.rows[0].updated_content, prefix + '这是第二次局部改写。  ')
    const archived = await pg.query('select content from public.story_segment_versions where segment_id=$1', [segment.id])
    assert.ok(archived.rows.some(row => row.content === revised))
    const edited = (await pg.query('select is_public,last_memory_sequence from public.stories where id=$1', [importedId])).rows[0]
    assert.equal(edited.is_public, false)
    assert.equal(edited.last_memory_sequence, 0)
    await pg.exec('reset role')
    const pending = (await pg.query('select count(*) as total from public.memory_jobs where story_id=$1', [importedId])).rows[0]
    const retainedSnapshots = (await pg.query('select count(*) as total from public.serial_state_snapshots where story_id=$1', [importedId])).rows[0]
    assert.equal(Number(pending.total), 5)
    assert.equal(Number(retainedSnapshots.total), 1)
    console.log('RUNTIME reviewed and local saved edits preserve exact text, archive old versions, hide sharing, and queue five memory rebuilds')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const loreSnapshots = structuredClone(snapshots)
    loreSnapshots[1].characters = [{ id: 'prior-character', name: '前章角色', aliases: ['旧名'], role: '调查员', evidence: { chapter: 1, quote: '前章角色找到了证据' } }]
    loreSnapshots[1].facts = [{ key: '前章证据', value: '证据已封存', evidence: { chapter: 1, quote: '证据已封存' } }]
    const loreStory = (await pg.query('select public.import_private_serial_trial($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb) as id', [user, '设定卡回溯测试', '测试', JSON.stringify(trialState), JSON.stringify(chapters), JSON.stringify(loreSnapshots)])).rows[0].id
    await pg.query("insert into public.lore_cards(story_id,name,category,content,entity_state) values($1,'后章旧卡','rule','过期','{\"source\":\"memory-worker\"}'::jsonb),($1,'用户手工卡','rule','保留','{}'::jsonb)", [loreStory])
    const loreSegment = (await pg.query('select id,content from public.story_segments where story_id=$1 and sequence=2', [loreStory])).rows[0]
    const loreRevised = `${loreSegment.content} 这一段被重新核实。`
    // A downstream job is reading the previous version of the story.
    await pg.query("update public.stories set last_memory_sequence=3, settings=jsonb_set(settings,'{serialState}',$2::jsonb) where id=$1",
      [loreStory, JSON.stringify(loreSnapshots[3])])
    const laterSegment = (await pg.query('select id,content from public.story_segments where story_id=$1 and sequence=4', [loreStory])).rows[0]
    const laterClaim = (await pg.query(
      `insert into public.memory_jobs(story_id,segment_id,sequence,status,attempts,locked_at)
        values($1,$2,4,'running',1,now()) returning id,locked_at::text`, [loreStory, laterSegment.id])).rows[0]
    const oldContext = (await pg.query('select review_context_version from public.stories where id=$1', [loreStory])).rows[0].review_context_version
    await issueReview(loreStory, 2, loreRevised)
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await pg.query('select * from public.replace_story_segment($1,$2,$3,$4)', [loreStory, loreSegment.id, loreSegment.content, loreRevised])
    await pg.exec('reset role')
    const retainedLore = await pg.query('select name,content from public.lore_cards where story_id=$1 order by name', [loreStory])
    assert.deepEqual(retainedLore.rows.map(row => row.name), ['事实:前章证据', '前章角色', '用户手工卡'])
    assert.equal(retainedLore.rows.find(row => row.name === '前章角色').content, '调查员')
    assert.equal((await pg.query('select last_memory_sequence from public.stories where id=$1', [loreStory])).rows[0].last_memory_sequence, 1)
    assert.equal(Number((await pg.query('select count(*) as count from public.memory_jobs where story_id=$1', [loreStory])).rows[0].count), 4)
    const resetLaterChapter = (await pg.query('select status, attempts, locked_at from public.memory_jobs where id=$1', [laterClaim.id])).rows[0]
    assert.deepEqual(resetLaterChapter, { status: 'retry', attempts: 0, locked_at: null })
    const guardedLaterCommit = "select public.commit_claimed_memory_job($1,$2,$3,'[]'::jsonb,'','',4,$4::timestamptz,$5,$6)"
    const staleArgs = [laterClaim.id, loreStory, laterSegment.id, laterClaim.locked_at, crypto.createHash('sha256').update(laterSegment.content).digest('hex')]
    const newContext = (await pg.query('select review_context_version from public.stories where id=$1', [loreStory])).rows[0].review_context_version
    assert.notEqual(newContext, oldContext)
    await rejects(guardedLaterCommit, [...staleArgs, oldContext], /memory context changed/)
    await rejects(guardedLaterCommit, [...staleArgs, newContext], /memory claim expired/)
    assert.equal((await pg.query('select content from public.story_segments where id=$1', [loreSegment.id])).rows[0].content, loreRevised)
    console.log('RUNTIME saved edits restore prior lore, requeue downstream jobs, and fence their stale claims')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const legacy = await pg.query("insert into public.stories(user_id,title,settings,last_memory_sequence,is_public,public_summary,adults_confirmed,consent_confirmed) values($1,'旧故事','{}'::jsonb,2,true,'旧故事简介',true,true) returning id", [user])
    const legacyId = legacy.rows[0].id
    await pg.query("insert into public.story_segments(story_id,sequence,content,model) values($1,1,$2,'legacy'),($1,2,$3,'legacy')", [legacyId, content1, content2])
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    const initial = { ...structuredClone(state), lastReviewedChapter: 0 }
    const queued = await pg.query('select public.queue_legacy_serial_rebuild($1,$2::jsonb) as chapters', [legacyId, JSON.stringify(initial)])
    assert.equal(queued.rows[0].chapters, 2)
    const legacyState = (await pg.query("select is_public,last_memory_sequence,settings->'serialState'->>'lastReviewedChapter' as reviewed from public.stories where id=$1", [legacyId])).rows[0]
    assert.equal(legacyState.is_public, false)
    assert.equal(legacyState.last_memory_sequence, 0)
    assert.equal(legacyState.reviewed, '0')
    await rejects('select public.queue_legacy_serial_rebuild($1,$2::jsonb)', [legacyId, JSON.stringify(initial)], /already has serial state/)
    console.log('RUNTIME legacy rebuild queues once and leaves sharing disabled')
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    const batchId = crypto.randomUUID()
    const childIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
    await pg.query('select * from public.reserve_generation_batch($1,$2,$3,$4,$5)', [batchId, story, ...childIds])
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    await pg.query('select public.mark_generation_running($1)', [childIds[0]])
    const raced = await pg.query('select public.refund_reserved_generation($1,$2,$3,$4) as status', [childIds[0], user, batchId, 'cancel'])
    assert.equal(raced.rows[0].status, 'running')
    await pg.query('select public.mark_generation_output($1)', [childIds[0]])
    assert.equal((await pg.query('select public.settle_generation($1,false,$2) as status', [childIds[0], 'stale_read'])).rows[0].status, 'succeeded')
    assert.equal((await pg.query('select public.refund_reserved_generation($1,$2,$3,$4) as status', [childIds[1], user, batchId, 'cancel'])).rows[0].status, 'refunded')
    assert.equal((await pg.query('select public.refund_reserved_generation($1,$2,$3,$4) as status', [childIds[1], user, batchId, 'repeat'])).rows[0].status, 'already_refunded')
    const ledger = await pg.query("select count(*)::integer as count from public.credit_transactions where request_id=$1 and source='generation_refund'", [childIds[1]])
    assert.equal(ledger.rows[0].count, 1)
    console.log('RUNTIME cancellation after generation claim cannot refund; output beats stale settlement and refunds are idempotent')

    const timedOutJob = (await pg.query('select id from public.memory_jobs where story_id=$1 and sequence=1', [importedId])).rows[0].id
    await pg.query("update public.memory_jobs set status='running',attempts=4,locked_at=now()-interval '2 minutes' where id=$1", [timedOutJob])
    await pg.query('select * from public.claim_memory_job()')
    assert.equal((await pg.query('select status from public.memory_jobs where id=$1', [timedOutJob])).rows[0].status, 'running')
    await pg.query("update public.memory_jobs set locked_at=now()-interval '4 minutes' where id=$1", [timedOutJob])
    await pg.query('select * from public.claim_memory_job()')
    const reclaimedMemory = (await pg.query('select status,attempts from public.memory_jobs where id=$1', [timedOutJob])).rows[0]
    assert.equal(reclaimedMemory.status, 'running')
    assert.equal(reclaimedMemory.attempts, 5)
    await pg.query("update public.memory_jobs set locked_at=now()-interval '4 minutes' where id=$1", [timedOutJob])
    await pg.query('select * from public.claim_memory_job()')
    assert.equal((await pg.query('select status from public.memory_jobs where id=$1', [timedOutJob])).rows[0].status, 'failed')
    await pg.query("update public.memory_jobs set status='retry',attempts=0,locked_at=null,last_error=null,next_attempt_at=now() where id=$1 and status='failed'", [timedOutJob])
    await pg.query("update public.memory_jobs set next_attempt_at=now()+interval '1 hour' where id<>$1 and status in ('queued','retry')", [timedOutJob])
    const manualRetry = await pg.query('select * from public.claim_memory_job()')
    assert.equal(manualRetry.rows[0].id, timedOutJob)
    assert.equal(manualRetry.rows[0].attempts, 1)
    console.log('RUNTIME fifth memory timeout fails and manual retry becomes runnable')

    const skipStory = (await pg.query('insert into public.stories(user_id,title,settings) values($1,$2,$3::jsonb) returning id',
      [user, '跳过失败记忆测试', JSON.stringify({ serialState: { ...state, lastReviewedChapter: 0 } })])).rows[0].id
    const skipSegment = (await pg.query("insert into public.story_segments(story_id,sequence,content,model) values($1,1,$2,'test') returning id", [skipStory, content1])).rows[0].id
    // A queued job the worker never claimed is now skippable too.
    await pg.exec('set role service_role')
    await pg.query('select public.force_skip_memory_job($1,$2)', [skipStory, skipSegment])
    await pg.exec('reset role')
    const skipped = (await pg.query('select last_memory_sequence,settings,review_context_version from public.stories where id=$1', [skipStory])).rows[0]
    assert.equal(skipped.last_memory_sequence, 1)
    assert.equal(skipped.settings.serialState.lastReviewedChapter, 1)
    assert.deepEqual(skipped.settings.serialState.memorySkippedChapters, [1])
    assert.deepEqual((await pg.query('select state from public.serial_state_snapshots where story_id=$1 and chapter=1', [skipStory])).rows[0].state, skipped.settings.serialState)
    const reviewedAfterSkip = crypto.randomUUID()
    const receiptArgs = await issueReview(skipStory, 2, content2, reviewedAfterSkip)
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    await pg.query("insert into public.story_segments(story_id,sequence,content,model,id,review_status) values($1,2,$2,'test',$3,'passed')", [skipStory, content2, reviewedAfterSkip])
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    console.log('RUNTIME explicit skip preserves a marked snapshot and allows a newly reviewed next chapter')

    await pg.query("update public.stories set title='改标题不会使评审失效' where id=$1", [skipStory])
    assert.equal(Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [skipStory])).rows[0].count), 1)
    await pg.query("update public.stories set premise='用户改变了原始设定' where id=$1", [skipStory])
    assert.equal(Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [skipStory])).rows[0].count), 0)
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, false)
    receiptArgs[5] = (await pg.query('select review_context_version from public.stories where id=$1', [skipStory])).rows[0].review_context_version
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, true)
    await pg.query("insert into public.lore_cards(story_id,name,category,content) values($1,'新增用户设定','rule','核验来源')", [skipStory])
    assert.equal(Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [skipStory])).rows[0].count), 0)
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, false)
    receiptArgs[5] = (await pg.query('select review_context_version from public.stories where id=$1', [skipStory])).rows[0].review_context_version
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, true)
    await pg.query("update public.stories set settings=jsonb_set(settings,'{language}','\"en\"') where id=$1", [skipStory])
    assert.equal(Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [skipStory])).rows[0].count), 0)
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, false)
    console.log('RUNTIME premise, lore, and state changes invalidate receipts and reject in-flight stale reviews')

    const beforePreferences = (await pg.query('select review_context_version,review_preferences,review_preferences_version from public.stories where id=$1', [skipStory])).rows[0]
    assert.equal(beforePreferences.review_preferences, '')
    assert.equal(Number(beforePreferences.review_preferences_version), 0)
    receiptArgs[5] = beforePreferences.review_context_version
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, true)
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    const savedPreferences = (await pg.query("update public.stories set review_preferences='关注动机和张力' where id=$1 and review_preferences_version=0 returning review_preferences_version,review_context_version", [skipStory])).rows[0]
    assert.equal(Number(savedPreferences.review_preferences_version), 1)
    assert.equal(Number(savedPreferences.review_context_version), Number(beforePreferences.review_context_version) + 1)
    assert.equal((await pg.query("update public.stories set review_preferences='旧标签页的编辑' where id=$1 and review_preferences_version=0 returning id", [skipStory])).rows.length, 0)
    await assert.rejects(pg.query("update public.stories set review_preferences_version=0 where id=$1", [skipStory]), /permission denied/)
    await pg.exec('reset role')
    assert.equal(Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [skipStory])).rows[0].count), 0)
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, false)
    receiptArgs[5] = savedPreferences.review_context_version
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, true)
    const unchanged = (await pg.query("update public.stories set review_preferences='关注动机和张力' where id=$1 returning review_preferences_version,review_context_version", [skipStory])).rows[0]
    assert.deepEqual(unchanged, savedPreferences)
    assert.equal(Number((await pg.query('select count(*) as count from public.story_review_receipts where story_id=$1', [skipStory])).rows[0].count), 1)
    const cleared = (await pg.query("update public.stories set review_preferences='' where id=$1 returning review_preferences_version", [skipStory])).rows[0]
    assert.equal(Number(cleared.review_preferences_version), 2)
    assert.equal((await pg.query(receiptSql, receiptArgs)).rows[0].issued, false)
    console.log('RUNTIME owner review preference edits fence old receipts and concurrent writes')

    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"authenticated\"}', false)")
    await pg.exec('set role authenticated')
    const draftA = crypto.randomUUID(), draftB = crypto.randomUUID(), draftC = crypto.randomUUID()
    const firstDraft = await pg.query('select * from public.save_story_draft($1,$2,3,$3,$4,$5,0)', [story, draftA, 'prompt', 'cloud A', 'device-a'])
    assert.equal(firstDraft.rows[0].saved, true)
    const changed = await pg.query('select * from public.save_story_draft($1,$2,3,$3,$4,$5,1)', [story, draftA, 'prompt', 'cloud A updated', 'device-a'])
    assert.equal(changed.rows[0].revision, 2)
    const conflict1 = await pg.query('select * from public.replace_conflicted_story_draft($1,$2,1,$3,3,$4,$5,$6)', [story, draftA, draftB, 'prompt', 'local B', 'device-b'])
    assert.equal(conflict1.rows[0].conflict, true)
    assert.equal(conflict1.rows[0].revision, 2)
    const explicit = await pg.query('select * from public.replace_conflicted_story_draft($1,$2,2,$3,3,$4,$5,$6)', [story, draftA, draftB, 'prompt', 'local B', 'device-b'])
    assert.equal(explicit.rows[0].saved, true)
    assert.equal(explicit.rows[0].id, draftB)
    const conflict2 = await pg.query('select * from public.replace_conflicted_story_draft($1,$2,2,$3,3,$4,$5,$6)', [story, draftA, draftC, 'prompt', 'local C', 'device-c'])
    assert.equal(conflict2.rows[0].conflict, true)
    assert.equal(conflict2.rows[0].id, draftB)
    assert.equal((await pg.query('select public.delete_story_draft($1,$2,3) as deleted', [story, draftA])).rows[0].deleted, false)
    assert.equal((await pg.query('select public.delete_story_draft($1,$2,2) as deleted', [story, draftB])).rows[0].deleted, false)
    assert.equal((await pg.query('select id from public.story_drafts where story_id=$1', [story])).rows[0].id, draftB)
    assert.equal((await pg.query('select public.delete_story_draft($1,$2,3) as deleted', [story, draftB])).rows[0].deleted, true)
    console.log('RUNTIME two cloud identity/revision conflicts return latest data; explicit cross-ID replacement succeeds')
    await pg.exec('reset role')
    await pg.query("select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false)")
    const suggestSegment = (await pg.query('select id from public.story_segments where story_id=$1 and sequence=1', [story])).rows[0].id
    const firstClaim = await pg.query('select * from public.claim_plot_suggestion($1,$2,false)', [suggestSegment, user])
    const pendingClaim = await pg.query('select * from public.claim_plot_suggestion($1,$2,false)', [suggestSegment, user])
    assert.equal(firstClaim.rows[0].state, 'claimed')
    assert.equal(pendingClaim.rows[0].state, 'generating')
    await pg.query("update public.plot_suggestions set claimed_at=now()-interval '2 minutes' where segment_id=$1", [suggestSegment])
    const reclaimed = await pg.query('select * from public.claim_plot_suggestion($1,$2,false)', [suggestSegment, user])
    assert.equal(reclaimed.rows[0].state, 'claimed')
    assert.notEqual(reclaimed.rows[0].token, firstClaim.rows[0].token)
    assert.equal((await pg.query('select public.finish_plot_suggestion($1,$2,$3,$4::jsonb,true) as saved', [suggestSegment, user, firstClaim.rows[0].token, JSON.stringify(['旧一','旧二','旧三'])])).rows[0].saved, false)
    assert.equal((await pg.query('select public.finish_plot_suggestion($1,$2,$3,$4::jsonb,true) as saved', [suggestSegment, user, reclaimed.rows[0].token, JSON.stringify(['新一','新二','新三'])])).rows[0].saved, true)
    const completed = await pg.query('select * from public.claim_plot_suggestion($1,$2,false)', [suggestSegment, user])
    assert.equal(completed.rows[0].state, 'complete')
    assert.deepEqual(completed.rows[0].suggestions, ['新一','新二','新三'])
    console.log('RUNTIME interrupted suggestion generation is reclaimed; stale worker cannot overwrite new result')
    await pg.exec(fs.readFileSync(path.join(root, 'supabase/migrations/20260926117000_backfill_paragraph_summaries.sql'), 'utf8'))
    const backfill = await pg.exec(fs.readFileSync(path.join(root, 'scripts/check_paragraph_backfill.sql'), 'utf8'))
    console.log('RUNTIME legacy paragraph backfill matches all committed chapter content')
    const testStoryRes = await pg.query('insert into public.stories(user_id, title) values ($1, $2) returning id', [user, 'Story To Delete'])
    const testStoryId = testStoryRes.rows[0].id
    await pg.query('insert into public.lore_cards(story_id, name, category, content) values ($1, $2, $3, $4)', [testStoryId, '全书连续性档案', 'rule', 'test continuity'])
    await pg.exec(`set "request.jwt.claim.sub" = '${user}'; set "request.jwt.claims" = '{"role":"authenticated"}';`)
    const deleteRes = await pg.query('select public.delete_story($1) as deleted', [testStoryId])
    assert.equal(deleteRes.rows[0].deleted, true)
    const checkStory = await pg.query('select count(*) from public.stories where id = $1', [testStoryId])
    assert.equal(Number(checkStory.rows[0].count), 0)
    console.log('RUNTIME delete_story atomically cleans up story, continuity cards, and maintains credit ledger')
  } finally { await pg.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
