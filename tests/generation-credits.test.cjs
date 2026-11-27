const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'

function fixture({ sequence = 1, reservationError = null, reservationStatus = 'reserved', claim = 'claimed', planOk = true, settlement = 'refunded', chunks = null, input = {}, snapshotError = null, settings = {}, premise = '设定' } = {}) {
  const calls = []
  const state = defaultSerialState('我在这里', '设定')
  state.chapterPlans = state.chapterPlans.filter(plan => plan.chapter !== 1)
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => table === 'stories'
      ? { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: storyId, premise, settings: { serialState: state, ...settings }, last_memory_sequence: 0 }, error: null }) }) }) }) }
      : table === 'story_segments'
        ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }
        : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
    rpc: async name => { calls.push(name); return name === 'consume_reserved_generation' ? { data: 'reserved', error: null } : name === 'reserve_generation' ? { data: [{ request_status: reservationStatus }], error: reservationError } : { data: null, error: null } },
  }
  const admin = { rpc: async (name, args) => {
    calls.push({ name, args })
    return { data: name === 'mark_generation_running' ? claim : name === 'settle_generation' ? settlement : true, error: name === 'record_generation_prompt_snapshot' ? snapshotError : null }
  } }
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'fixture-model' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => { calls.push('ensureChapterPlan'); return planOk ? { ok: true, state: { ...state, chapterPlans: [...state.chapterPlans, { chapter: 1, objective: '完成目标', beats: ['行动'], requiredPayoffs: [] }] } } : { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' } },
    },
    '@/lib/prompts': { getPromptProvider: () => ({ formatChapterSegment: () => '', formatLoreCard: () => '', getVariantInstruction: () => '', getSystemPrompt: () => 'system \n  exact', buildGenerationPrompt: params => JSON.stringify(params) }) },
    '@/lib/chapter-stream': { chapterStreamResponse: () => new Response('ok') },
    ai: { streamText: input => { calls.push('streamText', { name: 'providerInput', args: input }); if (chunks) {
      for (const text of chunks) input.onChunk({ chunk: { type: 'text-delta', text } })
      calls.push({ name: 'finishPromise', promise: input.onFinish({ finishReason: 'stop', usage: { outputTokens: 1 } }) })
    } return { fullStream: (async function* () {})() } } },
  })
  const request = new Request('http://localhost/api/generate', { method: 'POST', body: JSON.stringify({ requestId, storyId, instruction: '写第一章', length: 'short', sequence, ...input }) })
  return { route, request, calls }
}

test('advanced chapter continuation carries both the author brief and the current chapter directions', async () => {
  const brief = '用第一人称写海边灯塔的修复。'
  const chapterDirections = '仔细描写修理灯罩的过程。'
  const prose = '我推开了灯塔的大门。'
  const item = fixture({
    premise: brief,
    settings: { creationMode: 'advanced', background: '旧版设定', language: 'zh' },
    input: { instruction: chapterDirections, continuation: prose },
  })
  assert.equal((await item.route.POST(item.request)).status, 200)
  const { system, prompt } = item.calls.find(call => call.name === 'providerInput').args
  assert.match(system, /Follow the author's directions/)
  assert.ok(prompt.includes(`[Author's story brief]\n${brief}`))
  assert.ok(prompt.includes(`[Author's directions for this chapter]\n${chapterDirections}`))
  assert.ok(prompt.includes(`[Prose already written in this chapter]\n${prose}`))
  assert.doesNotMatch(prompt, /完成目标|旧版设定/)
  assert.ok(!item.calls.includes('ensureChapterPlan'))
  assert.doesNotMatch(prompt, /"pov"|"protagonist"|建立主要冲突与明确的短期目标/)
})

test('advanced generation can rely entirely on the author brief with an empty chapter instruction', async () => {
  const input = { instruction: '', isDefaultInstruction: true }
  const normal = fixture({ input })
  assert.equal((await normal.route.POST(normal.request)).status, 400)
  const advanced = fixture({ input, premise: '写一段没有事件发生的晨景。', settings: { creationMode: 'advanced' } })
  assert.equal((await advanced.route.POST(advanced.request)).status, 200)
  const { prompt } = advanced.calls.find(call => call.name === 'providerInput').args
  assert.match(prompt, /写一段没有事件发生的晨景/)
  assert.doesNotMatch(prompt, /Author's directions for this chapter/)
  assert.ok(!advanced.calls.includes('ensureChapterPlan'))
})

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

test('records the exact provider input before streaming for defaults, custom prompts, continuations and candidates', async () => {
  const { createHash, randomUUID } = require('node:crypto')
  const draftId = randomUUID()
  const previousRequestId = randomUUID()
  for (const [mode, input] of [
    ['chapter', { isDefaultInstruction: true }],
    ['chapter', { instruction: '写下旧账簿里的发现' }],
    ['continuation', { continuation: '已收到的正文', instruction: '原指令\n\n[续写补充指令] 重查凭证', supplementalInstruction: '重查凭证', previousRequestId }],
    ['continuation', { continuation: '旧草稿的正文', instruction: '旧指令\n\n[续写补充指令] 重查凭证', legacyInstruction: '旧指令', supplementalInstruction: '重查凭证' }],
    ['candidate', { variant: 'plot', reservationId: randomUUID() }],
  ]) {
    const item = fixture({ input: { draftId, ...input } })
    assert.equal((await item.route.POST(item.request)).status, 200)
    const writeIndex = item.calls.findIndex(call => call.name === 'record_generation_prompt_snapshot')
    assert.ok(writeIndex >= 0 && writeIndex < item.calls.indexOf('streamText'))
    const { p_snapshot: snapshot, p_previous_request_id: prior } = item.calls[writeIndex].args
    const provider = item.calls.find(call => call.name === 'providerInput').args
    assert.equal(snapshot.system_prompt, provider.system)
    assert.equal(snapshot.generation_prompt, provider.prompt)
    assert.equal(snapshot.system_version, createHash('sha256').update(provider.system).digest('hex'))
    assert.equal(snapshot.draft_id, draftId)
    assert.equal(snapshot.mode, mode)
    assert.equal(snapshot.model, 'fixture-model')
    assert.equal(snapshot.variant, input.variant ?? null)
    assert.equal(snapshot.is_default, Boolean(input.isDefaultInstruction))
    assert.equal(snapshot.supplemental_instruction, input.supplementalInstruction ?? '')
    assert.equal(snapshot.history_incomplete, Boolean(input.legacyInstruction))
    assert.equal(prior, input.previousRequestId ?? null)
    if (input.supplementalInstruction) {
      assert.match(provider.system, /latest continuation directions take precedence/)
      assert.ok(provider.prompt.endsWith(`[Latest author directions for the continuation]\n${input.supplementalInstruction}`))
    }
    if (input.legacyInstruction) assert.equal(snapshot.author_instruction, input.legacyInstruction)
  }
})

test('snapshot write failure refunds the request before streaming, including individual candidates', async () => {
  for (const input of [{}, { variant: 'action', reservationId: require('node:crypto').randomUUID() }]) {
    const item = fixture({ snapshotError: { code: '42P01', message: 'contents must stay private' }, input })
    const response = await item.route.POST(item.request)
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: 'PROMPT_SNAPSHOT_UNAVAILABLE', retryable: true })
    assert.equal(item.calls.includes('streamText'), false)
    const { args } = item.calls.find(call => call.name === 'settle_generation')
    assert.equal(args.p_had_output, false)
    assert.equal(args.p_error_code, 'PROMPT_SNAPSHOT_UNAVAILABLE')
  }
})
