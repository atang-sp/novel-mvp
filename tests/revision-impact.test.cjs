const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '11111111-1111-4111-8111-111111111111'
const segmentId = '22222222-2222-4222-8222-222222222222'
const original = '林晚从叔父那里拿到了库房唯一的钥匙。'
const revised = '叔父把库房唯一的钥匙留在了老宅。'
const laterQuote = '林晚掏出叔父给她的钥匙，打开了库房。'
const finding = { chapter: 7, originalQuote: original, revisedQuote: revised, laterQuote, detail: '修订后林晚没有拿到钥匙，第 7 章仍写她用它开门。' }

function fixture({ owner = true, allowed = true, user = { id: 'author' }, later = [{ sequence: 7, content: laterQuote }], findings = [finding] } = {}) {
  const queries = []
  const modelRequests = []
  const supabase = {
    auth: { getUser: async () => ({ data: { user } }) },
    from: table => {
      const filters = {}
      const query = {
        select: () => query,
        eq: (key, value) => { filters[key] = value; return query },
        gt: (key, value) => { filters[key] = value; return query },
        order: (key) => { filters.order = key; return query },
        maybeSingle: async () => {
          queries.push({ table, filters })
          return { data: table === 'stories' ? (owner && { id: storyId }) : { sequence: 3, content: original } }
        },
        limit: async limit => {
          queries.push({ table, filters, limit })
          return { data: later.slice(0, limit) }
        },
      }
      return query
    },
  }
  const { POST } = loadTS('src/app/api/revision-impact/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: async name => ({
      data: name === 'ai_account_activated' || name === 'ai_terms_accepted' ? true : allowed,
    }) }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: 'fixture' }) },
    '@/lib/ai-throttle': { throttledGenerateText: async options => {
      modelRequests.push(JSON.parse(options.prompt))
      const checks = findings.map(item => ({ relation: 'depends_on_original', ...item }))
      return { text: JSON.stringify({ checks }), finishReason: 'stop' }
    } },
  })
  const check = (overrides = {}) => POST(new Request('http://localhost/api/revision-impact', {
    method: 'POST',
    body: JSON.stringify({ storyId, segmentId, expectedContent: original, text: revised, locale: 'zh', ...overrides }),
  }))
  return { check, queries, modelRequests }
}

test('revision impact reports only excerpts verified against the right versions and later chapter', async () => {
  const { check, queries, modelRequests } = fixture({ findings: [
    finding, finding,
    { ...finding, laterQuote: '林晚凭空变出了一把钥匙。' },
    { ...finding, chapter: 8 },
    { ...finding, revisedQuote: null, originalQuote: '库房唯一的钥匙' },
    { ...finding, revisedQuote: '原文里没有这句话' },
  ] })
  const response = await check()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { findings: [finding], checked: 1, through: 7, partial: false })
  assert.deepEqual(queries, [
    { table: 'stories', filters: { id: storyId, user_id: 'author' } },
    { table: 'story_segments', filters: { story_id: storyId, id: segmentId } },
    { table: 'story_segments', filters: { story_id: storyId, sequence: 3, order: 'sequence' }, limit: 13 },
  ])
  assert.deepEqual(modelRequests, [{
    locale: 'zh', chapter: 3, original, revised, later: [{ sequence: 7, content: laterQuote }],
  }])
})

test('revision impact skips model calls without access, current source, changes or later chapters', async () => {
  for (const [options, overrides, status, queryCount] of [
    [{ user: null }, {}, 401, 0],
    [{ owner: false }, {}, 404, 1],
    [{}, { expectedContent: '旧的版本。' }, 409, 2],
    [{}, { text: original }, 200, 2],
    [{ later: [] }, {}, 200, 3],
    [{ allowed: false }, {}, 429, 0],
  ]) {
    const { check, queries, modelRequests } = fixture(options)
    assert.equal((await check(overrides)).status, status)
    assert.equal(queries.length, queryCount)
    assert.equal(modelRequests.length, 0)
  }
})

test('revision impact reports its actual coverage and distinguishes unverified evidence from no findings', async () => {
  const longChapters = Array.from({ length: 3 }, (_, index) => ({ sequence: 4 + index, content: '后续内容'.repeat(8_000) }))
  const byLength = fixture({ findings: [], later: longChapters })
  assert.deepEqual(await (await byLength.check()).json(), { findings: [], checked: 1, through: 4, partial: true })
  assert.deepEqual(byLength.modelRequests[0].later, [longChapters[0]])

  const manyChapters = Array.from({ length: 14 }, (_, index) => ({ sequence: 4 + index, content: laterQuote }))
  const byCount = fixture({ findings: [], later: manyChapters })
  assert.deepEqual(await (await byCount.check()).json(), { findings: [], checked: 12, through: 15, partial: true })

  const compatible = fixture({ findings: [{ ...finding, relation: 'compatible', detail: '后文重新交接了钥匙。' }] })
  assert.deepEqual((await (await compatible.check()).json()).findings, [])

  const invalid = fixture({ findings: [{ ...finding, originalQuote: null, revisedQuote: null }] })
  assert.equal((await invalid.check()).status, 502)
})
