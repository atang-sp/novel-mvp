const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'

function makeRoute(parts, authenticated = true, loreCards = [], serialState = defaultSerialState('我在这里', '设定'), options = {}) {
  const calls = []
  const userClient = {
    auth: { getUser: async () => ({ data: { user: authenticated ? { id: 'owner' } : null }, error: null }) },
    from: table => ({
      select: () => ({
        eq: () => table === 'lore_cards' ? Promise.resolve({ data: loreCards, error: null }) : ({
          eq: () => ({ single: async () => ({ data: { id: storyId, premise: '设定', settings: { language: 'zh', serialState }, last_memory_sequence: 0 }, error: null }),
            maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }),
    rpc: async (name, args) => { calls.push({ name, args }); return name === 'reserve_generation' ? { data: [{ request_status: options.requestStatus || 'reserved' }], error: options.reserveError || null } : { data: null, error: null } },
  }
  const admin = { rpc: async (name, args) => { calls.push({ name, args }); return { data: name === 'mark_generation_running' ? 'claimed' : 'settled', error: null } } }
  const route = loadTS('src/app/api/generate/stage/route.ts', {
    '@/utils/supabase/server': { createClient: async () => userClient },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/chapter-planning': { checkChapterPlanLimit: async () => ({ ok: true, status: 200 }), ensureChapterPlan: async input => {
      calls.push({ name: 'ensureChapterPlan', args: input })
      if (options.planOk === false) return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
      if (!input.settings.serialState) return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
      const state = structuredClone(input.settings.serialState)
      if (!state.chapterPlans.some(plan => plan.chapter === input.sequence)) state.chapterPlans.push({ chapter: input.sequence, objective: '补齐当前章节的目标', beats: ['查明关键事实', '形成可核对的结果'], requiredPayoffs: [] })
      return { ok: true, state }
    } },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/prompts': { getPromptProvider: () => ({ getSystemPrompt: () => 'system',
      formatLoreCard: name => `LORE:${name}`, buildMultiStagePrompt: ({ stage, loreText }) => `stage ${stage} ${loreText}` }) },
    ai: { streamText: input => { calls.push({ name: 'streamText', args: input }); return { fullStream: (async function* () { yield* parts })() } } },
  })
  return { route, calls }
}

function request(stage = 1, context = '') {
  return new Request('http://localhost/api/generate/stage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, storyId, stage, context }),
  })
}

test('stage route checks ownership before charging', async () => {
  const { route, calls } = makeRoute([], false)
  const response = await route.POST(request())
  assert.equal(response.status, 401)
  assert.equal(calls.length, 0)
})

test('unavailable continuity state returns a retryable service error before reserving a credit', async () => {
  const { route, calls } = makeRoute([], true, [], null)
  const response = await route.POST(request())
  assert.equal(response.status, 503)
  assert.equal(calls.some(call => call.name === 'reserve_generation'), false)
})

test('a missing current chapter plan is created only after credit reservation and request claim', async () => {
  const serialState = defaultSerialState('我在这里', '设定')
  serialState.chapterPlans = serialState.chapterPlans.filter(plan => plan.chapter !== 1)
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '第一段' }, { type: 'finish', finishReason: 'stop' }], true, [], serialState)
  const response = await route.POST(request())
  assert.equal(response.status, 200)
  const planIndex = calls.findIndex(call => call.name === 'ensureChapterPlan')
  const reserveIndex = calls.findIndex(call => call.name === 'reserve_generation')
  const claimIndex = calls.findIndex(call => call.name === 'mark_generation_running')
  assert.ok(reserveIndex >= 0 && claimIndex > reserveIndex && planIndex > claimIndex)
  assert.equal(calls.filter(call => call.name === 'reserve_generation').length, 1)
})

test('stage generation cannot create a plan with zero credits or a repeated request ID', async () => {
  const missing = defaultSerialState('我在这里', '设定')
  missing.chapterPlans = missing.chapterPlans.filter(plan => plan.chapter !== 1)
  const noCredits = makeRoute([], true, [], missing, { reserveError: { message: 'insufficient credits' } })
  assert.equal((await noCredits.route.POST(request())).status, 402)
  assert.equal(noCredits.calls.some(call => call.name === 'ensureChapterPlan'), false)
  const repeated = makeRoute([], true, [], missing, { requestStatus: 'running' })
  assert.equal((await repeated.route.POST(request())).status, 409)
  assert.equal(repeated.calls.some(call => call.name === 'ensureChapterPlan'), false)
})

test('stage plan failure refunds zero output after claim', async () => {
  const missing = defaultSerialState('我在这里', '设定')
  missing.chapterPlans = missing.chapterPlans.filter(plan => plan.chapter !== 1)
  const failed = makeRoute([], true, [], missing, { planOk: false })
  assert.equal((await failed.route.POST(request())).status, 503)
  assert.equal(failed.calls.some(call => call.name === 'streamText'), false)
  assert.equal(failed.calls.find(call => call.name === 'settle_generation').args.p_had_output, false)
})

test('each stage streams text and signals success only after a normal finish', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '第一段' }, { type: 'finish', finishReason: 'stop' }])
  const response = await route.POST(request(2, '前序正文'))
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.deepEqual(events, [{ type: 'delta', text: '第一段' }, { type: 'finish' }])
  assert.equal(calls.filter(call => call.name === 'reserve_generation').length, 1)
  assert.equal(calls.filter(call => call.name === 'mark_generation_output').length, 1)
  assert.equal(calls.find(call => call.name === 'settle_generation').args.p_had_output, true)
})

test('truncated stage retains text without a success event', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '已有正文' }, { type: 'finish', finishReason: 'length' }])
  const response = await route.POST(request())
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.equal(events[0].text, '已有正文')
  assert.equal(events.at(-1).type, 'error')
  assert.ok(!events.some(event => event.type === 'finish'))
  assert.equal(calls.find(call => call.name === 'settle_generation').args.p_had_output, true)
})

test('whitespace-only output cannot complete a stage', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '  \n' }, { type: 'finish', finishReason: 'stop' }])
  const response = await route.POST(request())
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.equal(calls.some(call => call.name === 'mark_generation_output'), false)
  assert.equal(calls.find(call => call.name === 'settle_generation').args.p_had_output, false)
  assert.equal(events.at(-1).type, 'error')
  assert.ok(!events.some(event => event.type === 'finish'))
})

test('pinned lore is injected into first-person staged prose without a name match', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '正文' }, { type: 'finish', finishReason: 'stop' }], true,
    [{ name: '沈见微', aliases: [], category: 'character', content: '冷静', entity_state: {}, pinned: true }])
  await (await route.POST(request())).text()
  assert.match(calls.find(call => call.name === 'streamText').args.prompt, /LORE:沈见微/)
})
