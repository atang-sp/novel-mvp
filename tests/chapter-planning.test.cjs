const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

function fixture({ generated = { objective: 'resolve the missing payment', beats: ['locate the source ledger', 'compare the recorded transfer'], requiredPayoffs: ['identify who approved the payment'] }, persistError = null, persistStatus = 'stored', persistedState = null, model } = {}) {
  const calls = []
  const state = defaultSerialState('I found the discrepancy.', 'A payment audit')
  const admin = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      if (persistError) return { data: null, error: { message: persistError } }
      return { data: [{ status: persistStatus, serial_state: persistedState || { ...state, chapterPlans: [...state.chapterPlans, args.p_plan] } }], error: null }
    },
  }
  const module = loadTS('src/lib/chapter-planning.ts', {
    ...(model ? {} : { ai: { generateText: async () => ({ text: JSON.stringify(generated) }) } }),
    '@/lib/ai-provider': { getAiModel: async () => ({ model: model || {} }) },
  })
  return { ...module, calls, state, admin }
}

test('missing plan is generated, validated, and atomically persisted before generation can reserve credits', async () => {
  const testCase = fixture()
  const result = await testCase.ensureChapterPlan({
    admin: testCase.admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: 'Audit story', outline: 'Previous findings', settings: { serialState: testCase.state },
    recentSegments: [{ sequence: 5, content: 'The fifth chapter ended with a signed receipt.' }],
  })
  assert.equal(result.ok, true)
  assert.equal(result.state.chapterPlans.at(-1).chapter, 6)
  assert.equal(testCase.calls.length, 1)
  assert.equal(testCase.calls[0].name, 'persist_story_chapter_plan')
  assert.equal(testCase.calls[0].args.p_chapter, 6)
  assert.equal(testCase.calls[0].args.p_expected_state, testCase.state)
})

test('preparing the next chapter recovers from a transient provider rejection and stores one plan', async () => {
  const { createOpenAICompatible } = require('@ai-sdk/openai-compatible')
  const plan = { objective: 'Resolve the missing payment', beats: ['Locate the source ledger', 'Compare the recorded transfer'], requiredPayoffs: [] }
  let attempts = 0
  const model = createOpenAICompatible({
    name: 'fixture',
    baseURL: 'https://fixture.invalid',
    fetch: async () => {
      if (++attempts === 1) return Response.json({ error: { message: 'temporary', type: 'rate_limit' } }, { status: 429, headers: { 'retry-after': '0' } })
      return Response.json({ choices: [{ message: { role: 'assistant', content: JSON.stringify(plan) }, finish_reason: 'stop' }] })
    },
  })('fixture-model')
  const { ensureChapterPlan, admin, state, calls } = fixture({ model })
  const result = await ensureChapterPlan({
    admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: 'Audit story', settings: { serialState: state }, recentSegments: [],
  })
  assert.equal(result.ok, true)
  assert.equal(attempts, 2)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args.p_plan, { ...plan, chapter: 6 })
})

test('invalid generated plans and persistence failures return retryable unavailability without claiming success', async () => {
  const invalid = fixture({ generated: { objective: 'too short', beats: ['one beat'], requiredPayoffs: [] } })
  const invalidResult = await invalid.ensureChapterPlan({
    admin: invalid.admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: 'Audit story', settings: { serialState: invalid.state }, recentSegments: [],
  })
  assert.deepEqual(invalidResult, { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' })
  assert.equal(invalid.calls.length, 0)

  const failed = fixture({ persistError: 'database unavailable' })
  const failedResult = await failed.ensureChapterPlan({
    admin: failed.admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: 'Audit story', settings: { serialState: failed.state }, recentSegments: [],
  })
  assert.deepEqual(failedResult, { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' })
})

test('a concurrent plan write is accepted after the atomic RPC reports a stale snapshot', async () => {
  const state = defaultSerialState('I found the discrepancy.', 'A payment audit')
  const winningPlan = { chapter: 6, objective: 'resolve the missing payment', beats: ['locate the source ledger', 'compare the recorded transfer'], requiredPayoffs: ['identify who approved the payment'] }
  const testCase = fixture({ persistStatus: 'stale', persistedState: { ...state, chapterPlans: [...state.chapterPlans, winningPlan] } })
  const result = await testCase.ensureChapterPlan({
    admin: testCase.admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: 'Audit story', settings: { serialState: state }, recentSegments: [],
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.state.chapterPlans.at(-1), winningPlan)
})

test('plan generation retries when every-frequency theme directive is not covered in beats', async () => {
  const state = defaultSerialState('我因为犯错被管教。', '训诫与管教的故事')
  state.themeDirectives = [{ id: 'discipline-scene', description: '每章须包含训诫情节', frequency: 'every' }]
  const noSPPlan = { objective: 'investigate documents', beats: ['review the ledger', 'compare signatures'], requiredPayoffs: [] }
  const withSPPlan = { objective: 'investigate and face punishment', beats: ['review the ledger', '因隐瞒证据受到惩罚'], requiredPayoffs: [] }
  let attempt = 0
  const calls = []
  const admin = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      return { data: [{ status: 'stored', serial_state: { ...state, chapterPlans: [...state.chapterPlans, args.p_plan] } }], error: null }
    },
  }
  const module = loadTS('src/lib/chapter-planning.ts', {
    ai: { generateText: async (opts) => {
      attempt++
      return { text: JSON.stringify(attempt === 1 ? noSPPlan : withSPPlan), finishReason: 'stop', usage: {} }
    } },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test' }) },
  })
  const result = await module.ensureChapterPlan({
    admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: '训诫与管教的故事', settings: { serialState: state }, recentSegments: [],
  })
  assert.equal(attempt, 2)
  assert.equal(result.ok, true)
  assert.ok(result.state.chapterPlans.at(-1).beats.some(b => b.includes('惩')))
})

test('plan generation accepts first attempt when theme directive is covered', async () => {
  const state = defaultSerialState('我因为犯错被管教。', '训诫与管教的故事')
  state.themeDirectives = [{ id: 'discipline-scene', description: '每章须包含训诫情节', frequency: 'every' }]
  const withSPPlan = { objective: 'face consequences', beats: ['受到严厉惩罚', 'reflect on mistakes'], requiredPayoffs: [] }
  let attempt = 0
  const admin = {
    rpc: async (name, args) => {
      return { data: [{ status: 'stored', serial_state: { ...state, chapterPlans: [...state.chapterPlans, args.p_plan] } }], error: null }
    },
  }
  const module = loadTS('src/lib/chapter-planning.ts', {
    ai: { generateText: async () => { attempt++; return { text: JSON.stringify(withSPPlan), finishReason: 'stop', usage: {} } } },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test' }) },
  })
  const result = await module.ensureChapterPlan({
    admin, storyId: 'story-1', userId: 'user-1', sequence: 6,
    premise: '训诫与管教的故事', settings: { serialState: state }, recentSegments: [],
  })
  assert.equal(attempt, 1)
  assert.equal(result.ok, true)
})
