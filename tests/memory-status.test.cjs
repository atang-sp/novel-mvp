const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const savedContent = '第二章已经提交，并完成了凭证核验。'
const request = () => new Request(`http://localhost/api/memory?storyId=${storyId}&sequence=2`)

function route({ user = { id: 'owner' }, lastMemorySequence = 1, failedSequence = null, jobs = [], failingTable = null } = {}) {
  const makeClient = () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async name => { assert.equal(name, 'check_rate_limit'); return { data: true } },
    from(table) {
      const filters = {}
      const query = {
        select: () => query, eq: (field, value) => { filters[field] = value; return query }, lte: () => query,
        gte: (_field, value) => { filters.fromSequence = value; return query }, order: () => query, limit: () => query,
        then: resolve => resolve(table === failingTable
          ? { data: null, error: { message: 'Database unavailable' } }
          : { data: jobs.filter(job => job.sequence >= filters.fromSequence).sort((a, b) => a.sequence - b.sequence).slice(0, 2) }),
        single: async () => ({ data: table === 'stories' ? { last_memory_sequence: lastMemorySequence } : null }),
        maybeSingle: async () => {
          if (table === failingTable) return {data: null, error: {message: 'Database unavailable'}}
          if (table === 'stories') return {data: {last_memory_sequence: lastMemorySequence}}
          if (table === 'story_segments') return { data: { id: 'segment-2', content: savedContent } }
          if (table === 'memory_jobs') {
            if (filters.status === 'failed') return { data: failedSequence ? { sequence: failedSequence } : null }
            throw new Error('Unexpected single memory lookup')
          }
          return { data: null }
        },
      }
      return query
    },
  })
  return loadTS('src/app/api/memory/route.ts', {
    '@/utils/supabase/server': { createClient: async () => makeClient() },
  })
}

test('memory status is private to a signed-in user', async () => {
  assert.equal((await route({ user: null }).GET(request())).status, 401)
})

test('chapter stays committed while memory is pending or a prior job failed', async () => {
  const pending = await route().GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending' })
  const failed = await route({ lastMemorySequence: 0, jobs: [{ sequence: 1, status: 'failed' }] }).GET(request())
  assert.deepEqual(await failed.json(), { status: 'failed', failedSequence: 1 })
})

test('memory completion is reported separately from chapter insertion', async () => {
  const complete = await route({ lastMemorySequence: 2 }).GET(request())
  assert.deepEqual(await complete.json(), { status: 'complete' })
})

test('expired claim is reported on the blocking chapter before the requested chapter', async () => {
  const locked_at = new Date(Date.now() - 4 * 60 * 1000).toISOString()
  const stuck = await route({ lastMemorySequence: 0, jobs: [{ sequence: 1, status: 'running', locked_at }] }).GET(request())
  assert.deepEqual(await stuck.json(), { status: 'stuck', stuckSequence: 1, pendingSequence: 1, jobStatus: 'running' })
})

test('a fresh claim takes priority over a downstream job waiting since the rebuild started', async () => {
  const locked_at = new Date(Date.now() - 60 * 1000).toISOString()
  const next_attempt_at = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const pending = await route({ lastMemorySequence: 0, jobs: [
    { sequence: 1, status: 'running', locked_at }, { sequence: 2, status: 'retry', next_attempt_at },
  ] }).GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending', pendingSequence: 1, jobStatus: 'running' })
})

test('an old rebuild row just made eligible by the preceding commit is still queued', async () => {
  const next_attempt_at = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const updated_at = new Date(Date.now() - 10 * 1000).toISOString()
  const pending = await route({ jobs: [
    { sequence: 1, status: 'succeeded', updated_at },
    { sequence: 2, status: 'retry', attempts: 0, next_attempt_at },
  ] }).GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending', pendingSequence: 2, jobStatus: 'queued' })
})

test('overdue retry is reported on the blocking chapter', async () => {
  const next_attempt_at = new Date(Date.now() - 4 * 60 * 1000).toISOString()
  const stuck = await route({ jobs: [{ sequence: 2, status: 'retry', next_attempt_at }] }).GET(request())
  assert.deepEqual(await stuck.json(), { status: 'stuck', stuckSequence: 2, pendingSequence: 2, jobStatus: 'retry' })
})

test('retry inside its backoff window stays pending', async () => {
  const next_attempt_at = new Date(Date.now() + 5 * 60 * 1000).toISOString()
  const pending = await route({ jobs: [{ sequence: 2, status: 'retry', next_attempt_at }] }).GET(request())
  assert.deepEqual(await pending.json(), { status: 'pending', pendingSequence: 2, jobStatus: 'retry' })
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
