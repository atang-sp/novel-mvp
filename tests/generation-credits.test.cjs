const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'

function fixture({ sequence = 1, reservationError = null, reservationStatus = 'reserved', claim = 'claimed', planOk = true, settlement = 'refunded', chunks = null } = {}) {
  const calls = []
  const state = defaultSerialState('我在这里', '设定')
  state.chapterPlans = state.chapterPlans.filter(plan => plan.chapter !== 1)
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => table === 'stories'
      ? { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: storyId, premise: '设定', settings: { serialState: state }, last_memory_sequence: 0 }, error: null }) }) }) }) }
      : table === 'story_segments'
        ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }
        : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
    rpc: async name => { calls.push(name); return name === 'reserve_generation' ? { data: [{ request_status: reservationStatus }], error: reservationError } : { data: null, error: null } },
  }
  const admin = { rpc: async (name, args) => {
    calls.push({ name, args })
    return { data: name === 'mark_generation_running' ? claim : name === 'settle_generation' ? settlement : true, error: null }
  } }
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => { calls.push('ensureChapterPlan'); return planOk ? { ok: true, state: { ...state, chapterPlans: [...state.chapterPlans, { chapter: 1, objective: '完成目标', beats: ['行动'], requiredPayoffs: [] }] } } : { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' } },
    },
    '@/lib/prompts': { getPromptProvider: () => ({ formatChapterSegment: () => '', formatLoreCard: () => '', getVariantInstruction: () => '', getSystemPrompt: () => '', buildGenerationPrompt: () => '' }) },
    '@/lib/chapter-stream': { chapterStreamResponse: () => new Response('ok') },
    ai: { streamText: input => { calls.push('streamText'); if (chunks) {
      for (const text of chunks) input.onChunk({ chunk: { type: 'text-delta', text } })
      calls.push({ name: 'finishPromise', promise: input.onFinish({ finishReason: 'stop', usage: { outputTokens: 1 } }) })
    } return { fullStream: (async function* () {})() } } },
  })
  const request = new Request('http://localhost/api/generate', { method: 'POST', body: JSON.stringify({ requestId, storyId, instruction: '写第一章', length: 'short', sequence }) })
  return { route, request, calls }
}

test('zero credits and invalid chapter order never generate a free plan', async () => {
  const noCredits = fixture({ reservationError: { message: 'insufficient credits' } })
  assert.equal((await noCredits.route.POST(noCredits.request)).status, 402)
  assert.equal(noCredits.calls.includes('ensureChapterPlan'), false)
  const invalid = fixture({ sequence: 2 })
  assert.equal((await invalid.route.POST(invalid.request)).status, 409)
  assert.equal(invalid.calls.includes('reserve_generation'), false)
})

test('whitespace-only chapter output is marked as refundable', async () => {
  const item = fixture({ chunks: [' \n', '\t '] })
  assert.equal((await item.route.POST(item.request)).status, 200)
  await item.calls.find(call => call.name === 'finishPromise').promise
  assert.equal(item.calls.some(call => call.name === 'mark_generation_output'), false)
  assert.equal(item.calls.find(call => call.name === 'settle_generation').args.p_had_output, false)
})

test('a repeated request ID cannot claim another plan execution', async () => {
  const duplicate = fixture({ reservationStatus: 'running' })
  assert.equal((await duplicate.route.POST(duplicate.request)).status, 409)
  assert.equal(duplicate.calls.includes('ensureChapterPlan'), false)
  assert.equal(duplicate.calls.some(item => item.name === 'mark_generation_running'), false)
})

test('plan failure after claim settles zero output and leaves provider untouched', async () => {
  const failed = fixture({ planOk: false, settlement: 'refund_pending' })
  assert.equal((await failed.route.POST(failed.request)).status, 503)
  assert.equal(failed.calls.includes('streamText'), false)
  const reserve = failed.calls.indexOf('reserve_generation')
  const claim = failed.calls.findIndex(item => item.name === 'mark_generation_running')
  const plan = failed.calls.indexOf('ensureChapterPlan')
  assert.ok(reserve >= 0 && claim > reserve && plan > claim)
  const settle = failed.calls.find(item => item.name === 'settle_generation')
  assert.equal(settle.args.p_had_output, false)
  assert.equal(settle.args.p_error_code, 'CHAPTER_PLAN_UNAVAILABLE')
})

test('the existing worker retries a pending refund without running a memory job', async () => {
  const priorSecret = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'test-secret'
  try {
    const calls = []
    const admin = {
      from: () => ({ select: () => { let status = ''; const query = { eq: (key, value) => { if (key === 'status') status = value; return query }, lt: () => query, limit: async () => ({ data: status === 'refund_pending' ? [{ id: requestId }] : [] }) }; return query } }),
      rpc: (name, args) => {
        calls.push({ name, args })
        const response = Promise.resolve({ data: name === 'claim_memory_job' ? [] : 'refunded', error: null })
        return Object.assign(response, { abortSignal: () => response })
      },
    }
    const worker = loadTS('src/app/api/internal/memory-jobs/route.ts', {
      '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
      '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    })
    const response = await worker.POST(new Request('http://localhost/api/internal/memory-jobs', { method: 'POST', headers: { authorization: 'Bearer test-secret' } }))
    assert.equal(response.status, 200)
    assert.ok(calls.some(call => call.name === 'settle_generation' && call.args.p_request_id === requestId && call.args.p_had_output === false))
  } finally { if (priorSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = priorSecret }
})
