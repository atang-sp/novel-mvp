const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const savedContent = '第二章已经提交，并完成了凭证核验。'
const request = () => new Request(`http://localhost/api/memory?storyId=${storyId}&sequence=2`)

function route({ user = { id: 'owner' }, lastMemorySequence = 1, failedSequence = null, stuckLockedAt = null, stuckJob = null, failingTable = null } = {}) {
  const makeClient = (isAdmin) => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from(table) {
      const query = {
        select: () => query, eq: () => query, lte: () => query, in: () => query, order: () => query, limit: () => query,
        single: async () => ({ data: table === 'stories' ? { last_memory_sequence: lastMemorySequence } : null }),
        maybeSingle: async () => {
          if (table === failingTable) return {data: null, error: {message: 'Database unavailable'}}
          if (table === 'stories') return {data: {last_memory_sequence: lastMemorySequence}}
          if (table === 'story_segments') return { data: { id: 'segment-2', content: savedContent } }
          if (table === 'memory_jobs' && isAdmin) return { data: stuckJob || (stuckLockedAt
            ? { sequence: 2, status: 'running', locked_at: stuckLockedAt, next_attempt_at: null }
            : null) }
          if (table === 'memory_jobs' && failedSequence) return { data: { sequence: failedSequence } }
          return { data: null }
        },
      }
      return query
    },
  })
  return loadTS('src/app/api/memory/route.ts', {
    '@/utils/supabase/server': { createClient: async () => makeClient(false) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => makeClient(true) },
  })
}

test('memory status is private to a signed-in user', async () => {
  assert.equal((await route({ user: null }).GET(request())).status, 401)
})

test('chapter stays committed while memory is pending or a prior job failed', async () => {
  const pending = await route().GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending' })
  const failed = await route({ failedSequence: 1 }).GET(request())
  assert.deepEqual(await failed.json(), { status: 'failed', failedSequence: 1 })
})

test('memory completion is reported separately from chapter insertion', async () => {
  const complete = await route({ lastMemorySequence: 2 }).GET(request())
  assert.deepEqual(await complete.json(), { status: 'complete' })
})

test('stuck running job is detected when locked_at exceeds threshold', async () => {
  const fourMinutesAgo = new Date(Date.now() - 4 * 60 * 1000).toISOString()
  const stuck = await route({ stuckLockedAt: fourMinutesAgo }).GET(request())
  assert.deepEqual(await stuck.json(), { status: 'stuck', stuckSequence: 2 })
})

test('recently locked running job is reported as pending', async () => {
  const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString()
  const pending = await route({ stuckLockedAt: oneMinuteAgo }).GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending' })
})

test('abandoned retry job whose backoff elapsed is reported as stuck', async () => {
  const nextAttempt = new Date(Date.now() - 11 * 60 * 1000).toISOString()
  const stuck = await route({ stuckJob: { sequence: 2, status: 'retry', locked_at: null, next_attempt_at: nextAttempt } }).GET(request())
  assert.deepEqual(await stuck.json(), { status: 'stuck', stuckSequence: 2 })
})

test('retry job inside its live backoff window stays pending', async () => {
  const nextAttempt = new Date(Date.now() + 5 * 60 * 1000).toISOString()
  const pending = await route({ stuckJob: { sequence: 2, status: 'retry', locked_at: null, next_attempt_at: nextAttempt } }).GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending' })
})

test('stuck job on a later chapter does not block the pending chapter report', async () => {
  const nextAttempt = new Date(Date.now() - 11 * 60 * 1000).toISOString()
  const pending = await route({ stuckJob: { sequence: 3, status: 'retry', locked_at: null, next_attempt_at: nextAttempt } }).GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending' })
})

for (const table of ['stories', 'story_segments', 'memory_jobs']) {
  test(`memory status returns a retryable error when ${table} cannot be read`, async () => {
    const response = await route({ failingTable: table }).GET(request())
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: 'MEMORY_STATUS_UNAVAILABLE' })
    assert.equal(response.headers.get('cache-control'), 'no-store')
  })
}


test('legacy memory POST reports the same failed state as polling GET', async () => {
  const response = await route({ failedSequence: 1 }).POST(new Request('http://localhost/api/memory', {
    method: 'POST', body: JSON.stringify({ storyId, sequence: 2, content: savedContent }),
  }))
  assert.deepEqual(await response.json(), { success: false, status: 'failed', failedSequence: 1 })
  assert.equal(response.headers.get('cache-control'), 'no-store')
})
