const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

function mockAdmin(rpcResult, insertedAlerts = []) {
  return {
    getSupabaseAdmin: () => ({
      rpc(name, params) {
        assert.equal(name, 'check_error_rate_thresholds')
        return {
          ...rpcResult,
          abortSignal() { return rpcResult },
        }
      },
      from(table) {
        assert.equal(table, 'app_alerts')
        return {
          insert(row) {
            insertedAlerts.push(row)
            return { abortSignal() { return { error: null } } }
          },
        }
      },
    }),
  }
}

test('checkAndRecordAlerts returns 0 when no thresholds exceeded', async () => {
  const { checkAndRecordAlerts } = loadTS('src/lib/error-rate-alert.ts', {
    '@/lib/supabase-admin': mockAdmin({ data: [], error: null }),
  })

  const result = await checkAndRecordAlerts()
  assert.equal(result, 0)
})

test('checkAndRecordAlerts returns 0 on RPC error', async () => {
  const { checkAndRecordAlerts } = loadTS('src/lib/error-rate-alert.ts', {
    '@/lib/supabase-admin': mockAdmin({ data: null, error: { code: 'err' } }),
  })

  const result = await checkAndRecordAlerts()
  assert.equal(result, 0)
})

test('checkAndRecordAlerts inserts alerts and returns count', async () => {
  const alerts = [
    {
      alert_type: 'error_rate_spike',
      error_code: 'PROVIDER_UNAVAILABLE',
      source: 'generate_stream',
      hit_count: 15,
      sample_request_id: 'req-1',
      sample_story_id: null,
    },
    {
      alert_type: 'error_volume_spike',
      error_code: null,
      source: null,
      hit_count: 60,
      sample_request_id: 'req-2',
      sample_story_id: null,
    },
  ]
  const inserted = []
  const { checkAndRecordAlerts } = loadTS('src/lib/error-rate-alert.ts', {
    '@/lib/supabase-admin': mockAdmin({ data: alerts, error: null }, inserted),
  })

  const result = await checkAndRecordAlerts()
  assert.equal(result, 2)
  assert.equal(inserted.length, 2)
  assert.equal(inserted[0].alert_type, 'error_rate_spike')
  assert.equal(inserted[0].error_code, 'PROVIDER_UNAVAILABLE')
  assert.equal(inserted[0].hit_count, 15)
  assert.equal(inserted[1].alert_type, 'error_volume_spike')
  assert.equal(inserted[1].hit_count, 60)
})

test('checkAndRecordAlerts uses correct threshold for volume vs rate alerts', async () => {
  const alerts = [
    {
      alert_type: 'error_volume_spike',
      error_code: null,
      source: null,
      hit_count: 100,
      sample_request_id: 'req-1',
      sample_story_id: null,
    },
  ]
  const inserted = []
  const { checkAndRecordAlerts } = loadTS('src/lib/error-rate-alert.ts', {
    '@/lib/supabase-admin': mockAdmin({ data: alerts, error: null }, inserted),
  })

  await checkAndRecordAlerts()
  // ALERT_TOTAL_THRESHOLD default is 50
  assert.equal(inserted[0].threshold, 50)
})

test('checkAndRecordAlerts swallows thrown exceptions', async () => {
  const { checkAndRecordAlerts } = loadTS('src/lib/error-rate-alert.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => { throw new Error('DB connection failed') },
    },
  })

  const result = await checkAndRecordAlerts()
  assert.equal(result, 0)
})

test('checkAndRecordAlerts returns 0 for non-array data', async () => {
  const { checkAndRecordAlerts } = loadTS('src/lib/error-rate-alert.ts', {
    '@/lib/supabase-admin': mockAdmin({ data: 'not_an_array', error: null }),
  })

  const result = await checkAndRecordAlerts()
  assert.equal(result, 0)
})
