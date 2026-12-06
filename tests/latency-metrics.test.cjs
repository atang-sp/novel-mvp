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
