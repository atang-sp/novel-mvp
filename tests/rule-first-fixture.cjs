const assert = require('node:assert/strict')
const { requirementCache, mockExtraction } = require('./requirement-fixture.cjs')
const loadTS = require('./load-ts.cjs')

const quote = '我核对了原始凭证'
const normalChapter = `${quote}，确认报表里的金额与银行流水一致。`
const styleChapter = `${normalChapter}\n\n雪松的冷香中，空气仿佛凝固。  \r\n桌上还留着一本**旧账簿**。\r\n\r\n我把账簿收进了抽屉。`
const povChapter = `${normalChapter}\n\n` + '她看向窗外。她走向门边。'.repeat(5)
const replayChapter = `${normalChapter}\n\n` + '他展开旧档案，照着扉页标记的日期将银行回执逐张对照，终于确认账目的差额来自上月作废的那笔付款。'.repeat(2)
const cases = [
  { name: 'normal', text: normalChapter },
  { name: 'style-markdown', text: styleChapter },
  { name: 'memory-pending', text: normalChapter, memorySequence: 0, lastReviewedChapter: 0 },
  { name: 'previous-chapter-missing', text: normalChapter, priorSequence: 0 },
  { name: 'plan-missing', text: normalChapter, missingPlan: true },
  { name: 'pov-advisory', text: povChapter },
  { name: 'exact-duplicate-block', text: replayChapter, repeated: true },
]

function createReviewFixture(options, load = loadTS) {
  const { initialSerialState } = load('src/lib/serial-continuity.ts')
  const { EDITORIAL_RULES } = load('src/lib/eval-judge.ts')
  const chapter = options.chapter || 2
  const plan = { chapter, objective: '核对原始凭证', beats: ['检查原始凭证'], requiredPayoffs: [] }
  const state = initialSerialState('first', '林晚', '结清旧账', Array.from({ length: 5 }, (_, index) =>
    index + 1 === chapter ? plan : { ...plan, chapter: index + 1, objective: `核对第${index + 1}份材料` }))
  if (options.missingPlan) state.chapterPlans = state.chapterPlans.filter(item => item.chapter !== chapter)
  state.lastReviewedChapter = options.lastReviewedChapter ?? chapter - 1
  const priorSequence = options.priorSequence ?? chapter - 1
  const stats = { providerLoads: 0, modelCalls: 0, guardCalls: 0, paragraphLookups: 0, receipts: [] }
  const cache = requirementCache()
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      if (table === 'author_requirement_extractions') return cache
      const data = table === 'stories' ? {
        premise: '', settings: { serialState: state }, last_memory_sequence: options.memorySequence ?? chapter - 1,
        review_context_version: 7,
      } : table === 'story_segments' && priorSequence > 0 ? [{ sequence: priorSequence, content: '前章记下了需要查明的账目。' }] : []
      const result = { data, error: null }
      const query = { then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) }
      for (const method of ['select', 'eq', 'lt', 'order', 'limit', 'maybeSingle']) query[method] = () => query
      return query
    },
    async rpc(name, args) {
      assert.equal(name, 'issue_story_review_receipt')
      stats.receipts.push(args)
      return { data: options.contextUnchanged !== false, error: null }
    },
  }
  const route = load('src/app/api/evaluate/route.ts', {
    ai: { Output: require('ai').Output, generateText: mockExtraction(), streamText: () => {
      stats.modelCalls++
      const output = JSON.stringify({
        final_score: 100, feedback: '核验完成。',
        evaluations: EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '符合要求', deduction: 0 })),
        literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
        plotEvidence: { quote, resolvedPromises: [] },
        planEvidence: { objectiveQuote: quote, beats: [{ beat: plan.beats[0], quote }], requiredPayoffs: [] },
        paragraphComments: [], requestAdherence: { followed: true, detail: '符合要求' },
      })
      return { finishReason: 'stop', text: options.modelDelayMs
        ? new Promise(resolve => setTimeout(() => resolve(output), options.modelDelayMs)) : output }
    } },
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => client },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async () => {
      stats.paragraphLookups++
      if (options.paragraphError) throw new Error('Summary lookup failed')
      return options.repeated === true
    } },
    '@/lib/ai-provider': { getAiModel: async () => { stats.providerLoads++; return { model: {} } } },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => { stats.guardCalls++; return { ok: true, release: async () => {} } } },
    '@/lib/ai-throttle': {
      acquireAiSlot: async () => () => {},
      AiThrottleTimeoutError: class extends Error {},
      recordCircuitSuccess: () => {},
      recordCircuitFailure: () => {},
      isProviderFailure: () => false,
      CircuitBreakerOpenError: class extends Error {},
    },
  })
  const storyId = '00000000-0000-4000-8000-000000000001'
  return {
    stats,
    async evaluate(purpose, text = options.text) {
      const response = await route.POST(new Request('http://localhost/api/evaluate', {
        method: 'POST', body: JSON.stringify({ purpose, storyId, sequence: chapter, draftId: '00000000-0000-4000-8000-000000000002', text }),
      }))
      assert.equal(response.status, 200)
      return response.json()
    },
  }
}

module.exports = { cases, createReviewFixture, normalChapter, styleChapter }
