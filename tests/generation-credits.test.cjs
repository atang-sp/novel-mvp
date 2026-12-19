const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'

function fixture({ sequence = 1, reservationError = null, reservationStatus = 'claimed', claim = 'claimed', planOk = true, settlement = 'refunded', chunks = null, input = {}, snapshotError = null, settings = {}, premise = '设定', model, signal, settleDelay } = {}) {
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
    rpc: async name => { calls.push(name); return name === 'consume_reserved_generation' ? { data: 'reserved', error: null } : { data: null, error: null } },
  }
  const admin = { rpc: (name, args) => {
    calls.push({ name, args })
    const result = (async () => {
      if (name === 'reserve_cancellable_generation') return { data: reservationStatus, error: reservationError }
      if (name === 'confirm_generation_prose') return { data: { confirmed: true }, error: null }
      if (name === 'read_generation_cancellation') return { data: null, error: null }
      if (name === 'settle_cancellable_generation') {
        await settleDelay?.()
        return { data: { ledgerStatus: settlement, cancelRequestedAt: null }, error: null }
      }
      return { data: name === 'claim_gacha_candidate' ? claim : name === 'settle_generation' ? settlement : true, error: name === 'record_generation_prompt_snapshot' ? snapshotError : null }
    })()
    return Object.assign(result, { abortSignal: () => result })
  } }
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: model || {}, provider: 'test', modelName: 'fixture-model' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => { calls.push('ensureChapterPlan'); return planOk ? { ok: true, state: { ...state, chapterPlans: [...state.chapterPlans, { chapter: 1, objective: '完成目标', beats: ['行动'], requiredPayoffs: [] }] } } : { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' } },
    },
    '@/lib/prompts': { getPromptProvider: () => ({ formatChapterSegment: () => '', formatLoreCard: () => '', getVariantInstruction: () => '', getSystemPrompt: () => 'system \n  exact', buildGenerationPrompt: params => JSON.stringify(params) }) },
    ...(!model && {
      ai: { ...require('ai'), streamText: input => {
        calls.push('streamText', { name: 'providerInput', args: input })
        return { fullStream: (async function* () {
          for (const text of chunks ?? []) yield { type: 'text-delta', text }
          yield { type: 'finish', finishReason: 'stop', totalUsage: { outputTokens: 1 } }
        })() }
      } },
    }),
  })
  const request = new Request('http://localhost/api/generate', { method: 'POST', signal, body: JSON.stringify({ requestId, storyId, instruction: '写第一章', length: 'short', sequence, ...input }) })
  return { route, request, calls }
}

function providerSse(delta, finishReason) {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`
}

function providerFixture(fetch) {
  const { createOpenAICompatible } = require('@ai-sdk/openai-compatible')
  return createOpenAICompatible({ name: 'fixture', baseURL: 'https://fixture.invalid', fetch })('fixture-model')
}

test('a transient provider rejection before prose does not fail a continuation or reserve again', async () => {
  let attempts = 0
  const model = providerFixture(async () => {
    if (++attempts === 1) return Response.json({ error: { message: 'temporary', type: 'rate_limit' } }, { status: 429, headers: { 'retry-after': '0' } })
    return new Response(providerSse({ content: '她重新打开日记。' }, null) + providerSse({}, 'stop') + 'data: [DONE]\n\n')
  })
  const item = fixture({ model, input: { continuation: '她合上日记。' } })
  const response = await item.route.POST(item.request)
  const body = await response.text()
  assert.match(body, /她重新打开日记。/)
  assert.match(body, /"finishReason":"stop"/)
  assert.equal(attempts, 2)
  assert.equal(item.calls.filter(call => call.name === 'reserve_cancellable_generation').length, 1)
  assert.equal(item.calls.filter(call => call.name === 'record_generation_prompt_snapshot').length, 1)
  assert.equal(item.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(item.calls.filter(call => call.name === 'confirm_generation_prose').length, 1)
})

test('expired credentials and provider errors after prose do not replay the model', async () => {
  const prose = '她重新打开日记。'
  const error = { error: { message: 'upstream details', type: 'fixture_error' } }
  for (const hadOutput of [false, true]) {
    let attempts = 0
    const model = providerFixture(async () => {
      attempts++
      return hadOutput
        ? new Response(providerSse({ content: prose }, null) + `data: ${JSON.stringify(error)}\n\n`)
        : Response.json(error, { status: 401 })
    })
    const item = fixture({ model, input: { continuation: '她合上日记。' } })
    const body = await (await item.route.POST(item.request)).text()
    assert.equal(attempts, 1)
    assert.equal(body.includes(prose), hadOutput)
    assert.match(body, /"type":"error"/)
    assert.doesNotMatch(body, /"type":"finish"|upstream details/)
    assert.equal(item.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
    assert.equal(item.calls.some(call => call.name === 'confirm_generation_prose'), hadOutput)
  }
})

test('continuation stops at the chapter capacity and a full draft cannot reserve another request', async () => {
  const continuation = '旧'.repeat(49996)
  const model = providerFixture(async () =>
    new Response(providerSse({ content: '新🌱字更多内容' }, null) + providerSse({}, 'stop') + 'data: [DONE]\n\n'))
  const item = fixture({ model, input: { continuation } })
  const body = await (await item.route.POST(item.request)).text()
  assert.match(body, /"delta":"新🌱字"/)
  assert.match(body, /CHAPTER_LENGTH_LIMIT/)
  assert.doesNotMatch(body, /更多内容|"type":"finish"/)
  assert.equal(item.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(item.calls.filter(call => call.name === 'confirm_generation_prose').length, 1)

  const full = fixture({ model, input: { continuation: continuation + '新🌱字' } })
  const response = await full.route.POST(full.request)
  assert.equal(response.status, 409)
  assert.equal((await response.json()).error, 'CHAPTER_LENGTH_LIMIT')
  assert.ok(!full.calls.some(call => call.name === 'reserve_cancellable_generation'))
  const oversized = fixture({ model, input: { continuation: '旧'.repeat(50001) } })
  assert.equal((await oversized.route.POST(oversized.request)).status, 400)
  assert.ok(!oversized.calls.some(call => call.name === 'reserve_cancellable_generation'))
})

test('the chapter cap never sends a lone high surrogate to the draft', async () => {
  const model = providerFixture(async () =>
    new Response(providerSse({ content: '\ud83c' }, null) + providerSse({ content: '\udf31' }, null) + providerSse({}, 'stop')))
  const item = fixture({ model, input: { continuation: '旧'.repeat(49999) } })
  const body = await (await item.route.POST(item.request)).text()
  assert.match(body, /CHAPTER_LENGTH_LIMIT/)
  assert.doesNotMatch(body, /"type":"text-delta"/)
  assert.equal(item.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(item.calls.some(call => call.name === 'confirm_generation_prose'), false)
})

test('slow continuation can complete beyond the previous 55-second model timeout', async t => {
  // Advance the provider clock past 55 seconds without a wall-clock wait.
  t.mock.method(AbortSignal, 'timeout', ms => ms === 55000
    ? AbortSignal.abort(new DOMException('Provider still writing', 'TimeoutError'))
    : new AbortController().signal)
  const model = providerFixture(async (_url, { signal }) => {
    signal.throwIfAborted()
    return new Response(providerSse({ content: '她读完了日记。' }, null) + providerSse({}, 'stop') + 'data: [DONE]\n\n')
  })
  const item = fixture({ model, input: { continuation: '她打开日记。' } })
  const response = await item.route.POST(item.request)
  assert.match(await response.text(), /"finishReason":"stop"/)
  assert.ok(item.route.maxDuration > 60)
})

test('an aborted continuation settles its partial output before closing the response', async () => {
  const abort = new AbortController()
  const settlement = Promise.withResolvers()
  const settleStarted = Promise.withResolvers()
  const model = providerFixture(async (_url, { signal }) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(providerSse({ content: '她打开日记。' }, null)))
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
    },
  })))
  const item = fixture({ model, signal: abort.signal, settleDelay: () => {
    settleStarted.resolve()
    return settlement.promise
  }, input: { continuation: '她拿起日记。' } })
  const response = await item.route.POST(item.request)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    assert.equal(done, false, 'expected partial prose before aborting')
    if (decoder.decode(value).includes('她打开日记。')) break
  }
  abort.abort()
  await settleStarted.promise
  const completion = (async () => { while (!(await reader.read()).done) {} })()
  try {
    const closed = await Promise.race([completion.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 30))])
    assert.equal(closed, false)
  } finally {
    settlement.resolve()
    await completion
  }
  assert.equal(item.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(item.calls.filter(call => call.name === 'confirm_generation_prose').length, 1)
})

test('advanced chapter continuation carries both the author brief and the current chapter directions', async () => {
  const brief = '用第一人称写海边灯塔的修复。'
  const chapterDirections = '仔细描写修理灯罩的过程。'
  const prose = '我推开了灯塔的大门。'
  const item = fixture({
    premise: brief,
    settings: { creationMode: 'advanced', background: '旧版设定', language: 'zh' },
    input: { instruction: chapterDirections, continuation: prose },
  })
  const res = await item.route.POST(item.request)
  assert.equal(res.status, 200)
  await res.text()
  const { system, prompt } = item.calls.find(call => call.name === 'providerInput').args
  assert.match(system, /以作者的全部设定、文风、人称、格式与篇幅要求为最高准则/)
  assert.doesNotMatch(system, /Follow the author's directions|keep depictions of harm non-instructional/)
  assert.ok(prompt.includes(`[作者全书设定与创作简报]\n${brief}`))
  assert.ok(prompt.includes(`【当前仍需继续完成的本章推进目标——最高优先级（请从断点衔接推进，不重复已写完部分）】\n${chapterDirections}`))
  assert.ok(prompt.includes(`[本章已生成正文（作为续写基底）]\n${prose}`))
  assert.match(system, /严格遵循作者本次续写要求（包括场景切换、时间推进或剧情转向）.*不要输出任何章节标题或“第X章”字样/)
  assert.doesNotMatch(system, /even if the author requests a different scene, time, or direction/)
  assert.match(prompt, /\[本次写作任务\]\n严格遵循作者本次续写要求/)
  assert.doesNotMatch(prompt, /完成目标|旧版设定/)
  assert.ok(!item.calls.includes('ensureChapterPlan'))
  assert.doesNotMatch(prompt, /"pov"|"protagonist"|建立主要冲突与明确的短期目标/)
})

test('advanced generation can rely entirely on the author brief with an empty chapter instruction', async () => {
  const input = { instruction: '', isDefaultInstruction: true }
  const normal = fixture({ input })
  assert.equal((await normal.route.POST(normal.request)).status, 400)
  const advanced = fixture({ input, premise: '写一段没有事件发生的晨景。', settings: { creationMode: 'advanced' } })
  const res = await advanced.route.POST(advanced.request)
  assert.equal(res.status, 200)
  await res.text()
  const { prompt } = advanced.calls.find(call => call.name === 'providerInput').args
  assert.match(prompt, /写一段没有事件发生的晨景/)
  assert.doesNotMatch(prompt, /作者本章要求/)
  assert.ok(!advanced.calls.includes('ensureChapterPlan'))
})

test('zero credits and invalid chapter order never generate a free plan', async () => {
  const noCredits = fixture({ reservationError: { message: 'insufficient credits' } })
  assert.equal((await noCredits.route.POST(noCredits.request)).status, 402)
  assert.equal(noCredits.calls.includes('ensureChapterPlan'), false)
  const invalid = fixture({ sequence: 2 })
  assert.equal((await invalid.route.POST(invalid.request)).status, 409)
  assert.equal(invalid.calls.some(call => call.name === 'reserve_cancellable_generation'), false)
})

test('whitespace-only chapter output is marked as refundable', async () => {
  const item = fixture({ chunks: [' \n', '\t '] })
  const response = await item.route.POST(item.request)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /GENERATION_NO_PROSE/)
  assert.equal(item.calls.some(call => call.name === 'confirm_generation_prose'), false)
  assert.equal(item.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
})

test('a repeated request ID cannot claim another plan execution', async () => {
  const duplicate = fixture({ reservationStatus: 'running' })
  assert.equal((await duplicate.route.POST(duplicate.request)).status, 409)
  assert.equal(duplicate.calls.includes('ensureChapterPlan'), false)
  assert.equal(duplicate.calls.some(item => item.name === 'claim_gacha_candidate'), false)
})

test('a competing chapter request returns a traceable 409 before claiming or starting the model', async () => {
  const item = fixture({ reservationError: { message: 'chapter generation already running' } })
  const response = await item.route.POST(item.request)
  assert.equal(response.status, 409)
  assert.deepEqual(await response.json(), { requestId, error: 'GENERATION_IN_PROGRESS' })
  assert.equal(item.calls.includes('streamText'), false)
  assert.equal(item.calls.some(call => call.name === 'claim_gacha_candidate' || call.name === 'settle_cancellable_generation'), false)
  const events = item.calls.filter(call => call.name === 'record_generation_diagnostic')
  assert.deepEqual(events.map(call => [call.args.p_request_id, call.args.p_event, call.args.p_http_status, call.args.p_code]), [
    [requestId, 'server_received', null, null], [requestId, 'preflight_rejected', 409, 'GENERATION_IN_PROGRESS'],
  ])
})

test('plan failure after claim settles zero output and leaves provider untouched', async () => {
  const failed = fixture({ planOk: false, settlement: 'refund_pending' })
  const res = await failed.route.POST(failed.request)
  assert.equal(res.status, 200)
  const raw = await res.text()
  assert.match(raw, /CHAPTER_PLAN_UNAVAILABLE/)
  assert.equal(failed.calls.includes('streamText'), false)
  const claim = failed.calls.findIndex(item => item.name === 'reserve_cancellable_generation')
  const plan = failed.calls.indexOf('ensureChapterPlan')
  assert.ok(claim >= 0 && plan > claim)
  const settle = failed.calls.find(item => item.name === 'settle_cancellable_generation')
  assert.equal(failed.calls.some(call => call.name === 'confirm_generation_prose'), false)
  assert.equal(settle.args.p_error_code, 'CHAPTER_PLAN_UNAVAILABLE')
})

test('the existing worker retries a pending refund without running a memory job', async () => {
  const priorSecret = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'test-secret'
  try {
    const calls = []
    const admin = {
      from: () => ({ select: () => { let status = ''; const query = { eq: (key, value) => { if (key === 'status') status = value; return query }, is: () => query, lt: () => query, limit: async () => ({ data: status === 'refund_pending' ? [{ id: requestId }] : [] }) }; return query } }),
      rpc: (name, args) => {
        calls.push({ name, args })
        const response = Promise.resolve({ data: ['claim_memory_job', 'due_generation_cancellations'].includes(name) ? [] : 'refunded', error: null })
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
    const res = await item.route.POST(item.request)
    assert.equal(res.status, 200)
    await res.text()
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
      assert.match(provider.system, /在同章续写中，作者最新的续写指令高于冲突的旧章初衷/)
      assert.doesNotMatch(provider.system, /even if the author requests a different scene, time, or direction/)
      assert.ok(provider.prompt.includes(`[本次续写补充指令]\n${input.supplementalInstruction}`))
      assert.match(provider.prompt, /严格遵循作者本次续写要求（包括场景切换、时间推进或剧情转向）/)
      assert.match(provider.system, /不要输出任何章节标题或“第X章”字样/)
    } else {
      assert.doesNotMatch(provider.system, /Only the application can start a new chapter/)
    }
    if (input.legacyInstruction) assert.equal(snapshot.author_instruction, input.legacyInstruction)
  }
})

test('snapshot write failure refunds the request before streaming, including individual candidates', async () => {
  for (const input of [{}, { variant: 'action', reservationId: require('node:crypto').randomUUID() }]) {
    const item = fixture({ snapshotError: { code: '42P01', message: 'contents must stay private' }, input })
    const response = await item.route.POST(item.request)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('X-Request-Id'), requestId)
    const body = await response.text()
    assert.match(body, /PROMPT_SNAPSHOT_UNAVAILABLE/)
    assert.equal(item.calls.includes('streamText'), false)
    const { args } = item.calls.find(call => call.name === (input.variant ? 'settle_generation' : 'settle_cancellable_generation'))
    if (input.variant) assert.equal(args.p_had_output, false)
    assert.equal(item.calls.some(call => call.name === 'confirm_generation_prose'), false)
    assert.equal(args.p_error_code, 'PROMPT_SNAPSHOT_UNAVAILABLE')
  }
})

test('gacha claims bind the round input and reject a busy sibling before generation', async () => {
  const reservationId = require('node:crypto').randomUUID()
  async function attempt(variant, instruction) {
    const input = { reservationId, requestId: require('node:crypto').randomUUID(), variant, instruction }
    const item = fixture({ input, claim: 'sibling_running' })
    const response = await item.route.POST(item.request)
    assert.equal(response.status, 409)
    assert.equal((await response.json()).error, 'GACHA_CANDIDATE_BUSY')
    assert.ok(!item.calls.includes('streamText'))
    const claim = item.calls.find(call => call.name === 'claim_gacha_candidate').args
    assert.equal(claim.p_batch_id, reservationId)
    assert.equal(claim.p_request_id, input.requestId)
    assert.match(claim.p_input_hash, /^[0-9a-f]{64}$/)
    return claim.p_input_hash
  }
  const first = await attempt('psychology', '写第一章')
  assert.equal(await attempt('action', '写第一章'), first)
  assert.notEqual(await attempt('plot', '换一个故事'), first)
})
