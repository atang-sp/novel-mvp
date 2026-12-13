const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000010'

const ch1 = { id: 'c1', sequence: 1, content: '张三推开门，冷风灌入走廊。他回头望了一眼，转身走进雨幕。', title: '开端' }
const ch2 = { id: 'c2', sequence: 2, content: '李四站在桥边等他，雨水顺着伞沿滑落。两人相视无言，只有河水在桥下涌动。', title: '相逢' }
const ch3 = { id: 'c3', sequence: 3, content: '天亮后一切恢复平静，街道上行人渐多。张三最终决定不再回头，向南走去。', title: '离别' }

function createFixture({ segments = [ch1, ch2, ch3], aiResult, aiThrow } = {}) {
  const generateCalls = []
  const errorLogs = []

  const supabaseChain = (data) => {
    const q = { select: () => q, eq: () => q, is: () => q, order: () => q, gt: () => q, maybeSingle: async () => ({ data, error: null }) }
    Object.defineProperty(q, 'then', {
      value: (resolve) => resolve({ data, error: null }),
    })
    return q
  }

  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    from(table) {
      if (table === 'stories') return supabaseChain({ id: storyId })
      if (table === 'story_segments') return supabaseChain(segments)
      return supabaseChain(null)
    },
  }

  const admin = {
    rpc: async () => ({ data: true, error: null }),
  }

  const route = loadTS('src/app/api/story-revision/suggest/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'fixture', modelName: 'fixture' }) },
    '@/lib/ai-throttle': {
      throttledGenerateText: async (opts) => {
        generateCalls.push(opts)
        if (aiThrow) throw aiThrow
        return { text: typeof aiResult === 'function' ? aiResult() : aiResult }
      },
    },
    '@/lib/app-error-log': {
      logAppError: async (input) => { errorLogs.push(input) },
      classifyAiProviderError: (err) => ({ code: 'SUGGEST_FAILED', upstreamStatus: null }),
    },
  })

  const post = (body = { storyId, locale: 'zh' }) =>
    route.POST(new Request('http://localhost/api/story-revision/suggest', {
      method: 'POST',
      body: JSON.stringify(body),
    }))

  return { post, generateCalls, errorLogs }
}

test('three-chapter text enters model prompt in sequence order', async () => {
  const { post, generateCalls } = createFixture({
    aiResult: JSON.stringify({
      suggestion: '第二章对话偏弱',
      quotes: [{ sequence: 2, text: '两人相视无言' }],
    }),
  })
  const res = await post()
  assert.equal(res.status, 200)
  assert.equal(generateCalls.length, 1)

  const prompt = generateCalls[0].prompt
  const idx1 = prompt.indexOf('第1章')
  const idx2 = prompt.indexOf('第2章')
  const idx3 = prompt.indexOf('第3章')
  assert.ok(idx1 >= 0, 'chapter 1 marker present')
  assert.ok(idx2 > idx1, 'chapter 2 after chapter 1')
  assert.ok(idx3 > idx2, 'chapter 3 after chapter 2')

  assert.ok(prompt.includes(ch1.content), 'chapter 1 full text in prompt')
  assert.ok(prompt.includes(ch2.content), 'chapter 2 full text in prompt')
  assert.ok(prompt.includes(ch3.content), 'chapter 3 full text in prompt')

  const body = await res.json()
  assert.equal(body.suggestion, '第二章对话偏弱')
  assert.equal(body.quotes.length, 1)
  assert.equal(body.quotes[0].sequence, 2)
})

test('wrong sequence quote is stripped, correct quote is kept', async () => {
  const { post, generateCalls, errorLogs } = createFixture({
    aiResult: JSON.stringify({
      suggestion: '张三在第一章的动作描写可以更细腻',
      quotes: [
        { sequence: 1, text: '冷风灌入走廊' },
        { sequence: 2, text: '这段文字根本不在第二章' },
        { sequence: 99, text: '不存在的章节' },
      ],
    }),
  })
  const res = await post()
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.suggestion, '张三在第一章的动作描写可以更细腻')
  assert.equal(body.quotes.length, 1)
  assert.equal(body.quotes[0].sequence, 1)
  assert.ok(body.quotes[0].text.includes('冷风灌入走廊'))
})

test('all quotes unverified still returns suggestion with empty quotes and logs warning', async () => {
  const { post, errorLogs } = createFixture({
    aiResult: JSON.stringify({
      suggestion: '整体节奏偏慢',
      quotes: [
        { sequence: 1, text: '完全不存在的引文' },
        { sequence: 2, text: '另一段不存在的引文' },
      ],
    }),
  })
  const res = await post()
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.suggestion, '整体节奏偏慢')
  assert.deepEqual(body.quotes, [])
  const warn = errorLogs.find(e => e.errorCode === 'SUGGEST_QUOTES_UNVERIFIED')
  assert.ok(warn, 'SUGGEST_QUOTES_UNVERIFIED logged')
  assert.equal(warn.details.quoteCount, 2)
  assert.ok(!warn.details.raw, 'no raw text in log')
})

test('CONTENT_TOO_LONG when totalChars exceeds limit — model not called', async () => {
  const longContent = '字'.repeat(20_000)
  const { post, generateCalls } = createFixture({
    segments: [
      { id: 'c1', sequence: 1, content: longContent, title: null },
      { id: 'c2', sequence: 2, content: longContent, title: null },
      { id: 'c3', sequence: 3, content: '短章。', title: null },
    ],
    aiResult: JSON.stringify({ noSuggestion: true }),
  })
  const res = await post()
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.equal(body.error, 'CONTENT_TOO_LONG')
  assert.equal(generateCalls.length, 0, 'model must not be called')
})

test('>= 1000 segments triggers CONTENT_TOO_LONG — model not called', async () => {
  const manySegments = Array.from({ length: 1000 }, (_, i) => ({
    id: `s${i}`, sequence: i + 1, content: `第${i + 1}章正文。`, title: null,
  }))
  const { post, generateCalls } = createFixture({
    segments: manySegments,
    aiResult: JSON.stringify({ noSuggestion: true }),
  })
  const res = await post()
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.equal(body.error, 'CONTENT_TOO_LONG')
  assert.equal(generateCalls.length, 0, 'model must not be called when >= 1000 segments')
})

test('parse failure logs outputLength, not raw text', async () => {
  const { post, errorLogs } = createFixture({
    aiResult: '这不是合法的 JSON，包含了小说正文片段',
  })
  const res = await post()
  assert.equal(res.status, 502)
  const parseErr = errorLogs.find(e => e.errorCode === 'SUGGEST_PARSE_FAILED')
  assert.ok(parseErr, 'SUGGEST_PARSE_FAILED logged')
  assert.equal(parseErr.details.outputLength, '这不是合法的 JSON，包含了小说正文片段'.length)
  assert.ok(!parseErr.details.raw, 'no raw text in error log')
})
