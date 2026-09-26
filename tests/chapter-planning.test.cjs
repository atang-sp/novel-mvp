const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

function fixture({ generated = { objective: 'resolve the missing payment', beats: ['locate the source ledger', 'compare the recorded transfer'], requiredPayoffs: ['identify who approved the payment'] }, persistError = null, persistStatus = 'stored', persistedState = null } = {}) {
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
    ai: { generateText: async () => ({ text: JSON.stringify(generated) }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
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
