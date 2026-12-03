const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-ts.cjs')

const id = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const user = { id: '00000000-0000-4000-8000-000000000003' }
const params = { params: Promise.resolve({ id }) }

test('story status is uncached and distinguishes a missing story from a ledger read failure', async () => {
  let result = { data: null }
  const { GET } = load('src/app/api/stories/[id]/generation-status/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user } }) },
      rpc: async (name, args) => {
        assert.equal(name, 'story_generation_status')
        assert.deepEqual(args, { p_story_id: id, p_request_id: requestId })
        return result
      },
    }) },
  })
  const generate = () => GET(new Request(`http://localhost/generation-status?requestId=${requestId}`), params)
  const missing = await generate()
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('Cache-Control'), /no-store/)
  result = { error: { code: '57014' } }
  const failure = await generate()
  assert.equal(failure.status, 503)
  assert.deepEqual(await failure.json(), { error: 'GENERATION_STATUS_UNAVAILABLE', requestId })
  result = { data: { active: null, attempt: { id: requestId, status: 'refunded' } } }
  const success = await generate()
  assert.equal(success.status, 200)
  assert.deepEqual(await success.json(), result.data)
  assert.match(success.headers.get('Cache-Control'), /no-store/)
})

test('only the owner can report allowlisted events tied to the story and request', async () => {
  let owner = false
  let signedIn = false
  let association = false
  let writes = 0
  const { POST } = load('src/app/api/stories/[id]/generation-events/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: signedIn ? user : null } }) },
      from: () => {
        const query = { select: () => query, eq: () => query,
          maybeSingle: async () => ({ data: owner ? { id } : null }) }
        return query
      },
    }) },
    '@/lib/generation-diagnostics': {
      recordGenerationDiagnostic: async (scope, event) => {
        writes++
        assert.deepEqual(scope, { requestId, storyId: id, userId: user.id })
        assert.equal(event, 'browser_left')
        return association ? 'recorded' : 'unassociated'
      },
    },
  })
  const send = (event = 'browser_left', origin = 'http://localhost', headers = {}) => POST(new Request('http://localhost/generation-events', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ requestId, event, observedAt: new Date().toISOString() }),
  }), params)
  assert.equal((await send('browser_left', 'http://other.test')).status, 403)
  assert.equal((await send('settlement')).status, 400)
  assert.equal((await send()).status, 401)
  signedIn = true
  assert.equal((await send()).status, 404)
  assert.equal(writes, 0)
  owner = true
  assert.equal((await send()).status, 409)
  association = true
  assert.equal((await send()).status, 204)
  const proxyHeaders = { Host: 'preview.example.test', 'X-Forwarded-Proto': 'https' }
  assert.equal((await send('browser_left', 'https://preview.example.test', proxyHeaders)).status, 204)
  assert.equal((await send('browser_left', 'https://preview.example.test', { ...proxyHeaders, 'Sec-Fetch-Site': 'cross-site' })).status, 403)
  assert.equal(writes, 3)
})
