const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const request = () => new Request(`http://localhost/api/memory?storyId=${storyId}&sequence=2`)

function route({ user = { id: 'owner' }, lastMemorySequence = 1, failedSequence = null, stuckLockedAt = null } = {}) {
  const makeClient = (isAdmin) => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from(table) {
      const query = {
        select: () => query, eq: () => query, lte: () => query, in: () => query, order: () => query, limit: () => query,
        single: async () => ({ data: table === 'stories' ? { last_memory_sequence: lastMemorySequence } : null }),
        maybeSingle: async () => {
          if (table === 'story_segments') return { data: { id: 'segment-2' } }
          if (table === 'memory_jobs' && isAdmin) return { data: stuckLockedAt ? { sequence: 2, locked_at: stuckLockedAt } : null }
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
