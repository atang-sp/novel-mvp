const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')
const loadTS = require('./load-ts.cjs')

const migrationSql = fs.readFileSync(
  path.resolve(__dirname, '../supabase/migrations/20261215120000_admin_detailed_analytics.sql'),
  'utf8'
)

const typesLib = loadTS('src/lib/admin-analytics-types.ts')

test('admin_detailed_analytics computes comprehensive metrics and preserves strict privacy', async () => {
  const db = await PGlite.create()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (
        id uuid primary key,
        created_at timestamptz default now(),
        last_sign_in_at timestamptz
      );
      create table public.user_balances (
        user_id uuid primary key,
        credits integer not null default 0,
        total_consumed integer not null default 0
      );
      create table public.external_identities (
        user_id uuid not null,
        provider text not null
      );
      create table public.stories (
        id uuid primary key,
        user_id uuid not null,
        title text not null,
        premise text,
        is_public boolean not null default false,
        created_at timestamptz not null default now()
      );
      create table public.story_segments (
        id uuid primary key,
        story_id uuid not null,
        content text not null,
        review_status text not null default 'unverified',
        withdrawn_at timestamptz,
        created_at timestamptz not null default now()
      );
      create table public.generation_batches (
        id uuid primary key,
        user_id uuid not null,
        story_id uuid,
        on_demand boolean not null default false,
        status text not null default 'settled',
        created_at timestamptz not null default now()
      );
      create table public.generation_requests (
        id uuid primary key,
        user_id uuid not null,
        story_id uuid,
        batch_id uuid,
        kind text not null,
        cost integer not null default 1,
        status text not null,
        error_code text,
        reserved_at timestamptz not null default now(),
        started_at timestamptz,
        settled_at timestamptz,
        updated_at timestamptz not null default now(),
        cancel_requested_at timestamptz
      );
      create table public.generation_diagnostics (
        request_id uuid not null,
        story_id uuid not null,
        user_id uuid not null,
        event text not null,
        recorded_at timestamptz not null default now(),
        model text,
        prompt_tokens integer,
        completion_tokens integer,
        cached_tokens integer
      );
      create table public.credit_transactions (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null,
        amount integer not null,
        source text not null,
        created_at timestamptz not null default now()
      );
      create table public.app_error_logs (
        id uuid primary key default gen_random_uuid(),
        error_code text not null,
        user_id uuid,
        created_at timestamptz not null default now()
      );
      create table public.memory_jobs (
        id uuid primary key default gen_random_uuid(),
        status text not null,
        created_at timestamptz not null default now()
      );
      create table public.user_feedbacks (
        id uuid primary key default gen_random_uuid(),
        feedback_type text not null,
        created_at timestamptz not null default now()
      );
      create table public.trial_read_events (
        session_id uuid not null,
        story_id uuid not null,
        event_type text not null,
        created_at timestamptz not null default now()
      );
      create table public.latency_metrics (
        id uuid primary key default gen_random_uuid(),
        operation text not null,
        total_ms integer not null,
        first_text_ms integer,
        model_ms integer,
        context_ms integer,
        result_code text not null,
        http_status smallint not null,
        characters integer,
        retried boolean,
        reused boolean,
        created_at timestamptz not null default now()
      );
      create table public.forum_point_conversions (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null,
        status text not null,
        created_at timestamptz not null default now()
      );
    `)

    await db.exec(migrationSql)

    for (const role of ['anon', 'authenticated']) {
      const { rows } = await db.query(
        "select has_function_privilege($1, 'public.admin_detailed_analytics(integer)', 'execute') as allowed",
        [role]
      )
      assert.equal(rows[0].allowed, false)
    }
    const { rows: svcAllowed } = await db.query(
      "select has_function_privilege('service_role', 'public.admin_detailed_analytics(integer)', 'execute') as allowed"
    )
    assert.equal(svcAllowed[0].allowed, true)

    const u1 = '00000000-0000-4000-8000-000000000001'
    const u2 = '00000000-0000-4000-8000-000000000002'
    const u3 = '00000000-0000-4000-8000-000000000003'
    const s1 = '00000000-0000-4000-8000-000000000101'
    const s2 = '00000000-0000-4000-8000-000000000102'
    const b1 = '00000000-0000-4000-8000-000000000201'
    const r1 = '00000000-0000-4000-8000-000000000301'
    const r2 = '00000000-0000-4000-8000-000000000302'
    const r3 = '00000000-0000-4000-8000-000000000303'
    const r4 = '00000000-0000-4000-8000-000000000304'
    const sessionA = '00000000-0000-4000-8000-000000009999'

    await db.exec(`
      insert into auth.users (id, created_at, last_sign_in_at) values
        ('${u1}', now() - interval '2 hours', now()),
        ('${u2}', now() - interval '5 days', now() - interval '3 days'),
        ('${u3}', now() - interval '20 days', now() - interval '20 days');

      insert into public.user_balances (user_id, credits, total_consumed) values
        ('${u1}', 0, 5),
        ('${u2}', 2, 1);

      insert into public.external_identities (user_id, provider) values
        ('${u1}', 'discourse');

      insert into public.stories (id, user_id, title, premise, is_public, created_at) values
        ('${s1}', '${u1}', 'SECRET_PRIVATE_TITLE', 'SECRET_PRIVATE_PREMISE', true, now() - interval '1 hour'),
        ('${s2}', '${u2}', 'SECRET_PRIVATE_TITLE_TWO', 'SECRET_PRIVATE_PREMISE_TWO', false, now() - interval '10 days');

      insert into public.story_segments (id, story_id, content, review_status, withdrawn_at, created_at) values
        ('00000000-0000-4000-8000-000000000401', '${s1}', 'SECRET_PRIVATE_PROSE_ONE', 'passed', null, now() - interval '30 minutes'),
        ('00000000-0000-4000-8000-000000000402', '${s1}', '1234567890', 'skipped', now() - interval '10 minutes', now() - interval '20 minutes');

      insert into public.generation_batches (id, user_id, story_id, on_demand, status, created_at) values
        ('${b1}', '${u1}', '${s1}', true, 'settled', now() - interval '1 hour');

      insert into public.generation_requests (id, user_id, story_id, batch_id, kind, cost, status, error_code, reserved_at, started_at, settled_at, cancel_requested_at) values
        ('${r1}', '${u1}', '${s1}', null, 'chapter', 1, 'succeeded', null, now() - interval '1 hour', now() - interval '59 minutes', now() - interval '58 minutes', null),
        ('${r2}', '${u1}', '${s1}', '${b1}', 'psychology', 1, 'succeeded', null, now() - interval '1 hour', now() - interval '59 minutes', now() - interval '58 minutes', null),
        ('${r3}', '${u1}', '${s1}', '${b1}', 'action', 0, 'refunded', 'GENERATION_CANCELLED', now() - interval '1 hour', now() - interval '59 minutes', now() - interval '58 minutes', now() - interval '58 minutes'),
        ('${r4}', '${u2}', '${s2}', null, 'chapter', 1, 'failed', 'UPSTREAM_TIMEOUT', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', null);

      insert into public.generation_diagnostics (request_id, story_id, user_id, event, recorded_at, model, prompt_tokens, completion_tokens, cached_tokens) values
        ('${r1}', '${s1}', '${u1}', 'model_end', now() - interval '1 hour', 'deepseek-v4.1-flash', 1000, 500, 200),
        ('${r2}', '${s1}', '${u1}', 'model_end', now() - interval '1 hour', 'deepseek-v4.1-flash', 600, 200, 100),
        ('${r3}', '${s1}', '${u1}', 'model_end', now() - interval '1 hour', 'deepseek-v4.1-flash', 200, null, null);

      insert into public.credit_transactions (user_id, amount, source, created_at) values
        ('${u1}', 20, 'invite', now() - interval '2 hours'),
        ('${u1}', -1, 'generation_reserve', now() - interval '1 hour'),
        ('${u1}', -1, 'generation_reserve', now() - interval '1 hour'),
        ('${u2}', -1, 'generation_reserve', now() - interval '2 days'),
        ('${u2}', 1, 'generation_refund', now() - interval '2 days'),
        ('${u3}', -5, 'generation_reserve', now() - interval '20 days');

      insert into public.app_error_logs (error_code, user_id, created_at) values
        ('UPSTREAM_TIMEOUT', '${u2}', now() - interval '2 days'),
        ('RATE_LIMITED', '${u1}', now() - interval '1 day');

      insert into public.memory_jobs (status, created_at) values
        ('succeeded', now() - interval '1 hour'),
        ('queued', now()),
        ('permanently_failed', now() - interval '2 days');

      insert into public.user_feedbacks (feedback_type, created_at) values
        ('thumbs_up', now() - interval '1 hour'),
        ('text', now() - interval '1 hour');

      insert into public.trial_read_events (session_id, story_id, event_type, created_at) values
        ('${sessionA}', '${s1}', 'trial_open', now() - interval '3 hours'),
        ('${sessionA}', '${s1}', 'age_confirmed', now() - interval '3 hours' + interval '5 seconds'),
        ('${sessionA}', '${s1}', 'read_start', now() - interval '3 hours' + interval '10 seconds'),
        ('${sessionA}', '${s1}', 'first_segment_complete', now() - interval '3 hours' + interval '20 seconds'),
        ('${sessionA}', '${s1}', 'continue_click', now() - interval '3 hours' + interval '25 seconds'),
        ('${sessionA}', '${s1}', 'third_segment_reached', now() - interval '3 hours' + interval '30 seconds'),
        ('${sessionA}', '${s1}', 'read_end', now() - interval '3 hours' + interval '35 seconds'),
        ('${sessionA}', '${s1}', 'write_click', now() - interval '3 hours' + interval '40 seconds');

      insert into public.latency_metrics (operation, total_ms, first_text_ms, model_ms, context_ms, result_code, http_status, characters, retried, reused, created_at) values
        ('generate', 2000, 400, 1800, 150, 'finish:stop', 200, 1000, false, null, now() - interval '1 hour'),
        ('evaluate', 800, null, 700, 50, 'COMPLETE', 200, null, false, true, now() - interval '1 hour');

      insert into public.forum_point_conversions (user_id, status, created_at) values
        ('${u1}', 'completed', now() - interval '1 hour'),
        ('${u1}', 'failed', now() - interval '1 hour');
    `)

    await db.exec('set local role service_role')

    const { rows: unsupported } = await db.query('select public.admin_detailed_analytics(90) as m')
    assert.equal(unsupported[0].m, null)

    const { rows } = await db.query('select public.admin_detailed_analytics(7) as m')
    const m = rows[0].m

    // Privacy check: no title, premise, prose, or session_id
    const serialized = JSON.stringify(m)
    assert.equal(serialized.includes('SECRET_PRIVATE_TITLE'), false)
    assert.equal(serialized.includes('SECRET_PRIVATE_PREMISE'), false)
    assert.equal(serialized.includes('SECRET_PRIVATE_PROSE'), false)
    assert.equal(serialized.includes(sessionA), false)

    // Users
    assert.equal(m.users.total, 3)
    assert.equal(m.users.newInPeriod, 2)
    assert.equal(m.users.activated, 2)
    assert.equal(m.users.forumBound, 1)
    assert.equal(m.users.signedInToday, 1)
    assert.equal(m.users.signedIn7d, 2)
    assert.equal(m.users.signedIn30d, 3)
    assert.equal(m.users.activeWritersInPeriod, 2)

    // Lifecycle funnel
    assert.deepEqual(m.lifecycleFunnel, {
      registered: 3,
      forumBound: 1,
      activated: 2,
      createdStory: 2,
      startedGeneration: 2,
      savedChapter: 1,
      publishedStory: 1,
    })

    // Credits
    assert.equal(m.credits.walletCount, 2)
    assert.equal(m.credits.totalBalance, 2)
    assert.equal(m.credits.zeroBalanceUsers, 1)
    assert.equal(m.credits.lowBalanceUsers, 1)
    assert.equal(m.credits.periodGranted, 20)
    assert.equal(m.credits.periodReserved, 3)
    assert.equal(m.credits.periodRefunded, 1)
    assert.equal(m.credits.periodNetGeneration, 2)
    assert.equal(m.credits.lifetimeNetGeneration, 7)

    // Generation
    assert.equal(m.generation.total, 4)
    assert.equal(m.generation.succeeded, 2)
    assert.equal(m.generation.refunded, 1)
    assert.equal(m.generation.failed, 1)
    assert.equal(m.generation.cancelled, 1)
    assert.equal(m.generation.inProgress, 0)
    assert.equal(m.generation.topErrors[0].code, 'UPSTREAM_TIMEOUT')
    assert.equal(m.generation.topErrors[0].generationCount, 1)
    assert.equal(m.generation.topErrors[0].appLogCount, 1)

    // Content & Memory & Feedback
    assert.equal(m.content.totalStories, 2)
    assert.equal(m.content.publicStories, 1)
    assert.equal(m.content.newStoriesInPeriod, 1)
    assert.equal(m.content.activeStoriesInPeriod, 2)
    assert.equal(m.content.totalRetainedChapters, 1)
    assert.equal(m.content.savedChaptersInPeriod, 1)
    assert.equal(m.content.withdrawnChaptersInPeriod, 1)
    assert.equal(m.content.charsSavedInPeriod, 'SECRET_PRIVATE_PROSE_ONE'.length)
    assert.equal(m.content.reviewStatus.passed, 1)
    assert.equal(m.content.memoryJobs.periodSucceeded, 1)
    assert.equal(m.content.memoryJobs.currentPending, 1)
    assert.equal(m.content.memoryJobs.currentDeadLetter, 1)
    assert.equal(m.content.feedbacks.thumbsUp, 1)
    assert.equal(m.content.feedbacks.text, 1)

    // Tokens
    assert.equal(m.tokens.summary.requests, 3)
    assert.equal(m.tokens.summary.measured, 2)
    assert.equal(m.tokens.summary.tokens, 2300)
    assert.equal(m.tokens.summary.input, 1600)
    assert.equal(m.tokens.summary.output, 700)
    assert.equal(m.tokens.summary.cached, 300)
    assert.equal(m.tokens.daily.length, 7)

    // Draws
    assert.equal(m.draws.length, 1)
    assert.equal(m.draws[0].rounds, 1)
    assert.equal(m.draws[0].two, 1)
    assert.equal(m.draws[0].measured, 0)

    // Trial funnel
    assert.deepEqual(m.trial.funnel, {
      opens: 1,
      ageConfirmed: 1,
      openedStarts: 1,
      openedCompletions: 1,
      completions: 1,
      continues: 1,
      starts: 1,
      thirds: 1,
      readEnds: 1,
      writes: 1,
    })
    assert.equal(m.trial.daily.length, 7)
    assert.equal(m.trial.stories[0].story_id, s1)
    assert.equal(m.trial.stories[0].is_public, true)

    // Latency & Trends & Top Users & Forum
    assert.equal(m.latency.length, 2)
    assert.equal(m.dailyTrends30d.length, 30)
    assert.equal(m.dailyGenerationPeriod.length, 7)
    assert.equal(m.topUsers[0].user_id, u1)
    assert.equal(m.topUsers[0].forum_bound, true)
    assert.equal(m.topUsers[0].net_credits, 2)
    assert.equal(m.forum.uniqueUsers, 1)

    // Check periods 1, 14, 30 all return valid payloads
    for (const p of [1, 14, 30]) {
      const { rows: pRows } = await db.query('select public.admin_detailed_analytics($1) as m', [p])
      assert.equal(pRows[0].m.period.days, p)
      assert.equal(pRows[0].m.dailyGenerationPeriod.length, p)
    }
  } finally {
    await db.close()
  }
})

test('admin-analytics-types helpers format metrics and build safe CSV', () => {
  assert.equal(typesLib.parseAnalyticsPeriod(undefined), 7)
  assert.equal(typesLib.parseAnalyticsPeriod('1'), 1)
  assert.equal(typesLib.parseAnalyticsPeriod('14'), 14)
  assert.equal(typesLib.parseAnalyticsPeriod('30'), 30)
  assert.equal(typesLib.parseAnalyticsPeriod('99'), 7)

  assert.equal(typesLib.safePercent(1, 0), null)
  assert.equal(typesLib.safePercent(1, 4), 25)
  assert.equal(typesLib.cacheHitRate(250, 1000), 25)
  assert.equal(typesLib.cacheHitRate(null, 1000), null)
  assert.equal(typesLib.avgTokensPerRequest(2300, 2), 1150)
  assert.equal(typesLib.avgTokensPerRequest(2300, 0), null)
  assert.equal(typesLib.inputOutputRatio(1000, 500), 2)
  assert.equal(typesLib.formatDurationMs(null), '—')
  assert.equal(typesLib.formatDurationMs(420), '420 ms')
  assert.equal(typesLib.formatDurationMs(2345), '2.35 s')

  assert.equal(typesLib.csvEscape('=SUM(A1)'), "'=SUM(A1)")
  assert.equal(typesLib.csvEscape('+cmd'), "'+cmd")
  assert.equal(typesLib.csvEscape('a,b'), '"a,b"')
  assert.equal(typesLib.csvEscape('a"b'), '"a""b"')

  const sampleDetailed = {
    period: { days: 7, lo: '2026-12-09T00:00:00Z', hi: '2026-12-15T00:00:00Z' },
    users: {
      total: 9,
      newInPeriod: 2,
      activated: 8,
      forumBound: 4,
      signedInToday: 1,
      signedIn7d: 3,
      signedIn30d: 4,
      activeWritersInPeriod: 3,
    },
    lifecycleFunnel: {
      registered: 9,
      forumBound: 4,
      activated: 8,
      createdStory: 6,
      startedGeneration: 5,
      savedChapter: 4,
      publishedStory: 2,
    },
    credits: {
      walletCount: 8,
      totalBalance: 120,
      zeroBalanceUsers: 1,
      lowBalanceUsers: 2,
      periodGranted: 40,
      periodReserved: 50,
      periodRefunded: 5,
      periodNetGeneration: 45,
      periodAdminDeducted: 0,
      lifetimeNetGeneration: 294,
      bySource: [{ source: 'generation_reserve', count: 50, users: 3, amount: -50 }],
    },
    generation: {
      total: 50,
      succeeded: 45,
      refunded: 4,
      failed: 1,
      cancelled: 2,
      inProgress: 0,
      byKind: [{ kind: 'chapter', total: 40, succeeded: 36, refunded: 3, failed: 1, cancelled: 1, avgDurationMs: 4200 }],
      topErrors: [{ code: '=BAD_ERR', generationCount: 1, appLogCount: 0, affectedUsers: 1, lastSeen: '2026-12-14T12:00:00Z' }],
    },
    content: {
      totalStories: 10,
      publicStories: 2,
      newStoriesInPeriod: 2,
      activeStoriesInPeriod: 4,
      totalRetainedChapters: 30,
      savedChaptersInPeriod: 12,
      withdrawnChaptersInPeriod: 1,
      charsSavedInPeriod: 36000,
      avgCharsPerChapter: 3000,
      reviewStatus: { passed: 10, skipped: 2, unverified: 0 },
      memoryJobs: { periodTotal: 12, periodSucceeded: 12, currentPending: 0, currentFailed: 0, currentDeadLetter: 0 },
      feedbacks: { thumbsUp: 2, thumbsDown: 0, text: 1 },
    },
    tokens: {
      summary: { requests: 32, measured: 32, tokens: 278128, input: 163865, output: 114263, cached: 16896 },
      models: [{ model: 'deepseek-v4.1-flash', requests: 32, measured: 32, tokens: 278128, input: 163865, output: 114263, cached: 16896 }],
      stories: [],
      daily: [{ date: '2026-12-15', requests: 10, measured: 10, tokens: 50000, input: 30000, output: 20000, cached: 5000 }],
    },
    draws: [],
    trial: {
      funnel: {
        opens: 9,
        ageConfirmed: 8,
        openedStarts: 6,
        openedCompletions: 1,
        completions: 1,
        continues: 1,
        starts: 6,
        thirds: 1,
        readEnds: 1,
        writes: 4,
      },
      daily: [],
      stories: [],
    },
    latency: [],
    dailyTrends30d: [
      {
        date: '2026-12-15',
        registrations: 1,
        activeWriters: 2,
        chaptersSaved: 3,
        netCredits: 10,
        grossReserved: 11,
        refundedCredits: 1,
        genSucceeded: 10,
        genRefunded: 1,
        genFailed: 0,
      },
    ],
    dailyGenerationPeriod: [],
    topUsers: [],
    forum: { uniqueUsers: 1 },
  }

  const csv = typesLib.buildAnalyticsCsv(sampleDetailed, {
    completed: 1,
    points: 10,
    credits: 1,
    failed: 0,
    pending: 0,
    daily: [{ date: '2026-12-14', conversions: 1, points: 10, credits: 1 }],
    recent: [],
  })

  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes('total_users,9'))
  assert.ok(csv.includes('deepseek-v4.1-flash,32,32,278128,163865,114263,16896'))
  assert.ok(csv.includes("'=BAD_ERR,1,0,1"))
})
