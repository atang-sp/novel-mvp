const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const loadTS = require('./load-ts.cjs')

const id = randomUUID()
const segmentId = randomUUID()
const first = randomUUID()
const second = randomUUID()
const unused = randomUUID()
const foreignStory = randomUUID()

function fixture({ userId = 'owner', references = [first, second], legacy = 'Recorded legacy prompt',
  failDetail = false, failSummary = false } = {}) {
  const selections = []
  const stories = [{ id, user_id: 'owner' }, { id: foreignStory, user_id: 'owner' }]
  const chapter = { id: segmentId, story_id: id, sequence: 1, prompt_request_ids: references, prompt_used: legacy }
  const records = [second, unused, first].map((request_id, index) => ({
    request_id, index, story_id: id, draft_id: segmentId, sequence: 1, author_instruction: 'Original instructions',
    history_incomplete: false, mode: 'chapter', system_prompt: 'First line\n  second line', generation_prompt: 'Original private context\n\nLast line',
  }))
  if (legacy === 'upgraded draft') Object.assign(records.find(record => record.request_id === first), {
    mode: 'continuation', history_incomplete: true, author_instruction: 'Instructions from the old draft',
  })
  const tableData = { stories, story_segments: [chapter], generation_prompt_snapshots: records }
  const client = {
    rpc: async name => {
      assert.equal(name, 'list_withdrawn_chapters')
      return { data: [], error: null }
    },
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from: table => ({
      select: columns => {
        selections.push({ table, columns })
        let rows = tableData[table]
        const selected = () => rows.map(row => Object.fromEntries(columns.split(', ').map(column => [column, row[column]])))
        const query = {
          eq: (field, value) => { rows = rows.filter(row => row[field] === value); return query },
          in: (field, values) => { rows = rows.filter(row => values.includes(row[field])); return query },
          maybeSingle: async () => failDetail && columns.includes('system_prompt')
            ? { data: null, error: { code: 'TEST_READ_FAILURE' } } : { data: selected()[0] || null, error: null },
          then: resolve => resolve(failSummary && table === 'generation_prompt_snapshots'
            ? { data: null, error: { code: 'TEST_READ_FAILURE' } } : { data: selected(), error: null }),
        }
        return query
      },
    }),
  }
  const mocks = {
    '@/utils/supabase/server': { createClient: async () => client },
  }
  const { GET } = loadTS('src/app/api/stories/[id]/chapters/[segmentId]/prompts/route.ts', mocks)
  const { POST } = loadTS('src/app/api/stories/[id]/draft/prompts/route.ts', mocks)
  const get = (requestId, params = { id, segmentId }) => GET(
    new Request('https://example.test/prompts' + (requestId ? '?requestId=' + requestId : '')), { params: Promise.resolve(params) },
  )
  const post = (overrides = {}, requestId, storyId = id) => POST(
    new Request('https://example.test/prompts' + (requestId ? '?requestId=' + requestId : ''), {
      method: 'POST', body: JSON.stringify({ draftId: segmentId, sequence: 1, requestIds: [first, second], ...overrides }),
    }), { params: Promise.resolve({ id: storyId }) },
  )
  return { get, post, selections }
}

test('owners get only the adopted requests in draft order and load full input by request ID', async () => {
  const { get, selections } = fixture()
  const response = await get()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const { history } = await response.json()
  assert.deepEqual(history.requests.map(row => row.request_id), [first, second])
  assert.equal(history.legacyInstruction, null)
  assert.equal(selections.at(-1).columns.includes('generation_prompt'), false)
  assert.equal(selections.at(-1).columns.includes('system_prompt'), false)
  const detail = await get(second)
  assert.equal(detail.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await detail.json(), { detail: {
    system_prompt: 'First line\n  second line', generation_prompt: 'Original private context\n\nLast line',
  } })
  assert.equal((await get(unused)).status, 404)
})

test('authentication and ownership checks protect summary and detail, including cross-story IDs', async () => {
  const guest = await fixture({ userId: null }).get()
  assert.equal(guest.status, 401)
  assert.equal(guest.headers.get('cache-control'), 'private, no-store')
  for (const requestId of [undefined, first]) {
    assert.equal((await fixture({ userId: 'other account' }).get(requestId)).status, 404)
    assert.equal((await fixture().get(requestId, { id: foreignStory, segmentId })).status, 404)
  }
})

test('old chapter markers are hidden and mixed old and new draft records show their original instructions', async () => {
  for (const legacy of [null, '', 'MULTI_STAGE:2:25', '[Multi-stage auto generation]', '[private reviewed trial import]']) {
    const { history } = await (await fixture({ references: [], legacy }).get()).json()
    assert.deepEqual(history, { requests: [], incomplete: false, legacyInstruction: null })
  }
  const legacy = await (await fixture({ references: [] }).get()).json()
  assert.equal(legacy.history.legacyInstruction, 'Recorded legacy prompt')
  const upgraded = await (await fixture({ legacy: 'upgraded draft' }).get()).json()
  assert.equal(upgraded.history.incomplete, true)
  assert.equal(upgraded.history.legacyInstruction, 'Instructions from the old draft')
  assert.equal(upgraded.history.requests.length, 2)
})

test('a temporarily unavailable detail produces a private retryable error', async () => {
  const { get } = fixture({ failDetail: true })
  assert.equal((await get()).status, 200)
  const response = await get(first)
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { error: 'PROMPT_SNAPSHOT_UNAVAILABLE', retryable: true })
})

test('missing snapshots keep the available records and their original positions', async () => {
  const missing = randomUUID()
  const references = [missing, second]
  const { get, post } = fixture({ references })
  for (const response of [await get(), await post({ requestIds: references })]) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const { history } = await response.json()
    assert.equal(history.incomplete, true)
    assert.deepEqual(history.requests.map(row => row.request_id), [second])
    assert.deepEqual(history.requestPositions, [2])
  }
  for (const response of [await get(missing), await post({ requestIds: references }, missing)]) {
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await response.json(), { error: 'PROMPT_SNAPSHOT_MISSING' })
  }
  const envelope = await (await fixture({ references: [missing] }).get()).json()
  assert.deepEqual(envelope.history, {
    requests: [], requestPositions: [], incomplete: true, legacyInstruction: 'Recorded legacy prompt',
  })
  const failed = await fixture({ references, failSummary: true }).get()
  assert.equal(failed.status, 503)
  assert.equal(failed.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await failed.json(), { error: 'PROMPT_SNAPSHOT_UNAVAILABLE', retryable: true })
})

test('draft history reads the current device references before cloud sync', async () => {
  const { post, selections } = fixture({ references: [] })
  const response = await post({ requestIds: [second, first] })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const { history } = await response.json()
  assert.deepEqual(history.requests.map(row => row.request_id), [second, first])
  assert.equal(history.legacyInstruction, null)
  assert.deepEqual(selections.map(selection => selection.table), ['stories', 'generation_prompt_snapshots'])
  assert.equal(selections.at(-1).columns.includes('generation_prompt'), false)
  const detail = await post({}, second)
  assert.equal(detail.headers.get('cache-control'), 'private, no-store')
  assert.equal((await detail.json()).detail.generation_prompt, 'Original private context\n\nLast line')
  assert.equal((await post({}, unused)).status, 404)
})

test('draft prompt snapshots are scoped to the owner, story, draft and chapter number', async () => {
  assert.equal((await fixture({ userId: null }).post()).status, 401)
  assert.equal((await fixture({ userId: 'other account' }).post({}, first)).status, 404)
  const { post } = fixture()
  for (const response of [await post({ draftId: randomUUID() }), await post({}, undefined, foreignStory)]) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await response.json(), { history: {
      requests: [], requestPositions: [], incomplete: true, legacyInstruction: null,
    } })
  }
  for (const response of [await post({ sequence: 2 }, first), await post({}, first, foreignStory)]) {
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(await response.json(), { error: 'PROMPT_SNAPSHOT_MISSING' })
  }
})
