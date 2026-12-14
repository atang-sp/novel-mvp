const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

test('recordLatencyMetric calls RPC with correctly mapped parameters', async () => {
  const calls = []
  const { recordLatencyMetric } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc(name, params) {
          calls.push({ name, params })
          return { error: null }
        },
      }),
    },
  })

  await recordLatencyMetric({
    requestId: 'req-1',
    userId: 'user-1',
    storyId: 'story-1',
    operation: 'generate',
    totalMs: 1234.5,
    firstTextMs: 456.7,
    modelMs: 800.2,
    contextMs: 300.1,
    resultCode: 'OK',
    httpStatus: 200,
  })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'record_latency_metric')
  assert.equal(calls[0].params.p_request_id, 'req-1')
  assert.equal(calls[0].params.p_user_id, 'user-1')
  assert.equal(calls[0].params.p_story_id, 'story-1')
  assert.equal(calls[0].params.p_operation, 'generate')
  assert.equal(calls[0].params.p_total_ms, 1235) // rounded
  assert.equal(calls[0].params.p_first_text_ms, 457) // rounded
  assert.equal(calls[0].params.p_model_ms, 800) // rounded
  assert.equal(calls[0].params.p_context_ms, 300) // rounded
  assert.equal(calls[0].params.p_result_code, 'OK')
  assert.equal(calls[0].params.p_http_status, 200)
})

test('recordLatencyMetric handles null optional fields', async () => {
  const calls = []
  const { recordLatencyMetric } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc(name, params) {
          calls.push({ name, params })
          return { error: null }
        },
      }),
    },
  })

  await recordLatencyMetric({
    requestId: 'req-2',
    userId: 'user-2',
    operation: 'evaluate',
    totalMs: 500,
    resultCode: 'INCOMPLETE',
    httpStatus: 500,
  })

  assert.equal(calls[0].params.p_story_id, null)
  assert.equal(calls[0].params.p_first_text_ms, null)
  assert.equal(calls[0].params.p_model_ms, null)
  assert.equal(calls[0].params.p_context_ms, null)
})

test('recordLatencyMetric truncates long result codes', async () => {
  const calls = []
  const { recordLatencyMetric } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc(name, params) {
          calls.push({ name, params })
          return { error: null }
        },
      }),
    },
  })

  await recordLatencyMetric({
    requestId: 'req-3',
    userId: 'user-3',
    operation: 'refine',
    totalMs: 100,
    resultCode: 'A'.repeat(100),
    httpStatus: 200,
  })

  assert.equal(calls[0].params.p_result_code.length, 64)
})

test('recordLatencyMetric never throws on RPC error', async () => {
  const { recordLatencyMetric } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc() {
          return { error: { code: 'PGRST301', message: 'db error' } }
        },
      }),
    },
  })

  await assert.doesNotReject(() => recordLatencyMetric({
    requestId: 'req-4',
    userId: 'user-4',
    operation: 'generate',
    totalMs: 100,
    resultCode: 'ERROR',
    httpStatus: 500,
  }))
})

test('recordLatencyMetric never throws when admin client throws', async () => {
  const { recordLatencyMetric } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => { throw new Error('DB down') },
    },
  })

  await assert.doesNotReject(() => recordLatencyMetric({
    requestId: 'req-5',
    userId: 'user-5',
    operation: 'evaluate',
    totalMs: 100,
    resultCode: 'ERROR',
    httpStatus: 500,
  }))
})

test('queryLatencyPercentiles returns null on error', async () => {
  const { queryLatencyPercentiles } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc() {
          return { data: null, error: { code: 'err' } }
        },
      }),
    },
  })

  const result = await queryLatencyPercentiles('generate')
  assert.equal(result, null)
})

test('queryLatencyPercentiles returns first row of array result', async () => {
  const mockRow = {
    operation: 'generate',
    sample_count: 42,
    p50_total_ms: 1200,
    p95_total_ms: 3400,
    p99_total_ms: 5000,
    p50_first_text_ms: 500,
    p95_first_text_ms: 1500,
    p50_model_ms: 900,
    p95_model_ms: 2800,
  }
  const { queryLatencyPercentiles } = loadTS('src/lib/latency-metrics.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc(name, params) {
          assert.equal(params.p_operation, 'generate')
          assert.equal(params.p_window_minutes, 30)
          return { data: [mockRow], error: null }
        },
      }),
    },
  })

  const result = await queryLatencyPercentiles('generate', 30)
  assert.deepEqual(result, mockRow)
})

test('writing latency aggregates actual outcomes, excludes unknown retries and normalizes each generation', async () => {
  const { PGlite } = require('@electric-sql/pglite')
  const fs = require('node:fs')
  const db = await PGlite.create()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;')
    await db.exec(fs.readFileSync('supabase/migrations/20261206400000_latency_metrics.sql','utf8').split('select cron.schedule')[0])
    await db.exec(fs.readFileSync('supabase/migrations/20261214010000_writing_latency.sql','utf8'))
    await db.exec(`
      begin;
      set local role service_role;
      select public.record_latency_metric('a',gen_random_uuid(),null,'generate',40000,900,39000,600,'finish:stop',200::smallint,4000,true,false);
      select public.record_latency_metric('b',gen_random_uuid(),null,'generate',15000,500,14500,300,'finish:stop',200::smallint,3000,false,false);
      select public.record_latency_metric('c',gen_random_uuid(),null,'generate',60000,null,null,null,'finish:stop',200::smallint);
      select public.record_latency_metric('d',gen_random_uuid(),null,'generate',500,null,null,null,'finish:length',200::smallint,0,false,false);
      select public.record_latency_metric('e',gen_random_uuid(),null,'evaluate',700,null,null,null,'REVIEW_INVALID_EVIDENCE',200::smallint,500,false,false);
      select public.record_latency_metric('f',gen_random_uuid(),null,'evaluate',200,null,null,null,'COMPLETE',200::smallint,500,false,true);
      select public.record_latency_metric('g',gen_random_uuid(),null,'evaluate',800,null,null,null,'NEEDS_REVISION',200::smallint,500,false,false);
      select public.record_latency_metric('h',gen_random_uuid(),null,'evaluate',17000,null,null,null,'COMPLETE',200::smallint,500,false,false);
      select public.record_latency_metric('i',gen_random_uuid(),null,'evaluate',8000,null,null,null,'COMPLETE',200::smallint,500,false,null);
      reset role;
      update public.latency_metrics set created_at=now()-interval '2 hours' where request_id='g';
      commit;
    `)
    const {rows} = await db.query('select * from public.writing_latency_summary()')
    const find = (minutes, operation, outcome) => rows.find(r => r.minutes === minutes && r.operation === operation && r.outcome === outcome)
    const gen = find(60,'generate','ok')
    assert.deepEqual([gen.samples,gen.per_k_ms,gen.first_ms,gen.retries,gen.retry_samples],[3,7500,700,1,2])
    assert.equal(find(60,'generate','failed').per_k_ms,null)
    assert.equal(find(60,'evaluate','failed').samples,1)
    const saved = find(60,'evaluate','ok')
    assert.deepEqual([saved.samples,saved.reuses,saved.fresh_saves,saved.fresh_ms,saved.reused_ms],[3,1,1,17000,200])
    assert.equal(find(60,'evaluate','issues'),undefined)
    assert.equal(find(1440,'evaluate','issues').samples,1)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select * from public.writing_latency_summary()'), /permission denied/)
  } finally { await db.close() }
})

test('save review reuse expires and never stores oversized output', () => {
  const cache = loadTS('src/lib/save-review-cache.ts')
  cache.rememberSaveReview('key','{}',0)
  assert.equal(cache.lookupSaveReview('key',299999),'{}')
  assert.equal(cache.lookupSaveReview('key',300000),undefined)
  cache.rememberSaveReview('big','x'.repeat(64001))
  assert.equal(cache.lookupSaveReview('big'),undefined)
})

test('admin dashboard renders separate windows and outcomes in each supported locale', async () => {
  const labels = node => Array.isArray(node) ? node.map(labels).join(' ') :
    typeof node === 'object' ? labels(node?.props?.children ?? '') : String(node)
  for (const locale of ['zh','zh-TW','ja','en']) {
    const messages = require('../messages/' + locale + '.json').GenerationDiagnostics
    const {default: page} = loadTS('src/app/[locale]/admin/generation-diagnostics/page.tsx', {
      'next-intl/server': {getLocale: async () => locale, getTranslations: async () => key => key.split('.').reduce((obj,k) => obj[k],messages)},
      '@/i18n/routing': {Link:'a'},
      '@/utils/supabase/server': { createClient: async () => ({auth:{getUser:async () => ({data:{user:{id:'admin'}}})}}) },
      '@/lib/read-generation-diagnostics': {
        readRecentAppErrors: async () => null, readRecentAlerts: async () => null,
        readWritingLatency: async () => [{ operation:'evaluate',minutes:1440,outcome:'issues',samples:7,retry_samples:4,retries:1,reuses:0,p50_ms:17200 },
          { operation:'evaluate',minutes:60,outcome:'ok',samples:2,fresh_saves:1,reuses:1,fresh_ms:15900,reused_ms:430 }],
      },
    })
    const text = labels(await page({searchParams:Promise.resolve({})}))
    for (const label of [messages.latency.hour,messages.latency.day,messages.latency.issues,messages.latency.save,'430 ms','15.90 s','25.0% (1/4)','17.20 s']) assert.ok(text.includes(label))
    assert.ok(text.indexOf(messages.latency.issues) > text.indexOf(messages.latency.day))
  }
})
