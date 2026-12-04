const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const id = '00000000-0000-4000-8000-000000000001'
const params = { params: Promise.resolve({ id }) }

function client({ owner = true, published = true, ready = true, age = true } = {}) {
  const reads = []
  const selections = []
  const query = table => {
    const conditions = []
    const q = {
      select: fields => { selections.push([table, fields]); return q },
      eq: (key, value) => { conditions.push([key, value]); return q },
      gt: () => q, lt: () => q, order: () => q,
      limit: () => ({ ...q, then: resolve => resolve({ data: [{ id: 'chapter-1', sequence: 1, title: '', content: '正文' }], error: null }), maybeSingle: async () => ({ data: { sequence: 1 }, error: null }) }),
      maybeSingle: async () => ({ data: table === 'stories' && (conditions.some(([key]) => key === 'user_id') ? owner : published) ? { id, settings: { serialState: {} }, last_memory_sequence: 1 } : null, error: null }),
    }
    if (['story_segments', 'shared_story_segments'].includes(table)) reads.push(conditions)
    return q
  }
  const admin = { from: query }
  return { reads, selections, admin, privateClient: { auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from: query }, ready, age }
}

test('private chapter endpoint checks ownership and caps each batch at 200', async () => {
  const denied = client({ owner: false, published: false })
  const deniedRoute = loadTS('src/app/api/stories/[id]/chapters/route.ts', { '@/utils/supabase/server': { createClient: async () => denied.privateClient } })
  assert.equal((await deniedRoute.GET(new Request('http://localhost/api/stories/x/chapters?after=0&limit=1'), params)).status, 404)
  assert.equal(denied.reads.length, 0)
  const allowed = client()
  const route = loadTS('src/app/api/stories/[id]/chapters/route.ts', { '@/utils/supabase/server': { createClient: async () => allowed.privateClient } })
  assert.equal((await route.GET(new Request('http://localhost/api/stories/x/chapters?after=0&limit=201'), params)).status, 400)
  assert.equal((await route.GET(new Request('http://localhost/api/stories/x/chapters?after=0&limit=200'), params)).status, 200)
  assert.equal((await route.GET(new Request('http://localhost/api/stories/x/chapters?directory=1&before=1001'), params)).status, 200)
  assert.deepEqual(allowed.selections.at(-1), ['story_segments', 'id, sequence, title'])
})

test('public chapter endpoint checks age, publication and continuity before body reads', async () => {
  for (const options of [{ age: false }, { published: false }, { ready: false }]) {
    const fixture = client(options)
    const route = loadTS('src/app/api/share/[id]/chapters/route.ts', {
      'next/headers': { cookies: async () => ({ get: () => fixture.age ? { value: '1' } : undefined }) },
      '@/lib/supabase-admin': { getSupabaseAdmin: () => fixture.admin },
      '@/lib/serial-continuity': { isReviewedShareReady: () => fixture.ready },
    })
    const response = await route.GET(new Request('http://localhost/api/share/x/chapters?after=0&limit=1'), params)
    assert.equal(response.status, options.age === false ? 403 : 404)
    assert.equal(fixture.reads.length <= 1, true)
  }
  const fixture = client()
  const route = loadTS('src/app/api/share/[id]/chapters/route.ts', {
    'next/headers': { cookies: async () => ({ get: () => ({ value: '1' }) }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => fixture.admin },
    '@/lib/serial-continuity': { isReviewedShareReady: () => true },
  })
  assert.equal((await route.GET(new Request('http://localhost/api/share/x/chapters?after=0&limit=1'), params)).status, 200)
  assert.equal(fixture.reads.length, 2)
})
