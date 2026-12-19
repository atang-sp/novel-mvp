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
          eq: () => ({ single: async () => ({ data: { id: storyId, premise: options.premise ?? '设定', settings: { language: 'zh', serialState, opening: options.opening, ...options.settings }, last_memory_sequence: 0 }, error: null }),
            maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }),
  }
  const admin = { rpc: (name, args) => {
    calls.push({ name, args })
    const data = {
      reserve_cancellable_generation: options.requestStatus ?? 'claimed',
      read_generation_cancellation: null,
    confirm_generation_prose: { confirmed: true },
      settle_cancellable_generation: { ledgerStatus: 'succeeded', cancelRequestedAt: null },
    }
    const result = Promise.resolve({
      data: Object.hasOwn(data, name) ? data[name] : true,
      error: name === 'reserve_cancellable_generation' ? options.reserveError : name === 'record_generation_prompt_snapshot' ? options.snapshotError : null,
    })
    return Object.assign(result, { abortSignal: () => result })
  } }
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
    '@/lib/ai-provider': { getAiModel: async () => ({ model: options.model || {}, modelName: 'stage-fixture-model' }) },
    '@/lib/prompts': { getPromptProvider: () => ({ getSystemPrompt: () => 'system',
      formatLoreCard: name => `LORE:${name}`, buildMultiStagePrompt: ({ stage, loreText, instruction, activeDirections }) => `stage ${stage} ${loreText} ${instruction} ${activeDirections}` }) },
    ...(!options.model && { ai: { streamText: input => {
      calls.push({ name: 'streamText', args: input })
      return { fullStream: (async function* () { yield* parts })() }
    } } }),
  })
  return { route, calls }
}

function request(stage = 1, context = '', extra = {}) {
  return new Request('http://localhost/api/generate/stage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, storyId, stage, context, ...extra }),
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
  assert.equal(calls.some(call => call.name === 'reserve_cancellable_generation'), false)
})

test('a missing current chapter plan is created only after credit reservation and request claim', async () => {
  const serialState = defaultSerialState('我在这里', '设定')
  serialState.chapterPlans = serialState.chapterPlans.filter(plan => plan.chapter !== 1)
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '第一段' }, { type: 'finish', finishReason: 'stop' }], true, [], serialState)
  const response = await route.POST(request())
  assert.equal(response.status, 200)
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  const planIndex = calls.findIndex(call => call.name === 'ensureChapterPlan')
  const reserveIndex = calls.findIndex(call => call.name === 'reserve_cancellable_generation')
  assert.ok(reserveIndex >= 0 && planIndex > reserveIndex)
  assert.equal(calls.filter(call => call.name === 'reserve_cancellable_generation').length, 1)
  assert.deepEqual(events.slice(0, 2), [{ type: 'stage', stage: 'planning' }, { type: 'stage', stage: 'writing' }])
  assert.deepEqual(events.slice(2), [{ type: 'delta', text: '第一段' }, { type: 'finish' }])
})

test('stage route returns stream headers before async ensureChapterPlan finishes and streams planning then writing', async () => {
  const serialState = defaultSerialState('我在这里', '设定')
  serialState.chapterPlans = serialState.chapterPlans.filter(plan => plan.chapter !== 1)
  const planGate = Promise.withResolvers()
  const calls = []
  const userClient = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => ({
      select: () => ({
        eq: () => table === 'lore_cards' ? Promise.resolve({ data: [], error: null }) : ({
          eq: () => ({
            single: async () => ({ data: { id: storyId, premise: '设定', settings: { language: 'zh', serialState }, last_memory_sequence: 0 }, error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
  }
  const admin = {
    rpc: (name, args) => {
      calls.push({ name, args })
      const data = {
        reserve_cancellable_generation: 'claimed',
        read_generation_cancellation: null,
        confirm_generation_prose: { confirmed: true },
        settle_cancellable_generation: { ledgerStatus: 'succeeded', cancelRequestedAt: null },
      }
      const result = Promise.resolve({ data: Object.hasOwn(data, name) ? data[name] : true, error: null })
      return Object.assign(result, { abortSignal: () => result })
    },
  }
  const route = loadTS('src/app/api/generate/stage/route.ts', {
    '@/utils/supabase/server': { createClient: async () => userClient },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => {
        await planGate.promise
        const state = structuredClone(serialState)
        state.chapterPlans.push({ chapter: 1, objective: '异步规划', beats: ['开篇', '冲突'], requiredPayoffs: [] })
        return { ok: true, state }
      },
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'stage-fixture-model' }) },
    '@/lib/prompts': { getPromptProvider: () => ({ getSystemPrompt: () => 'system', formatLoreCard: name => `LORE:${name}`, buildMultiStagePrompt: () => 'prompt' }) },
    ai: { streamText: () => ({ fullStream: (async function* () { yield { type: 'text-delta', text: '异步正文' }; yield { type: 'finish', finishReason: 'stop' } })() }) },
  })

  // Headers MUST return before planGate resolves.
  const response = await route.POST(request())
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const firstChunk = await reader.read()
  assert.equal(firstChunk.done, false)
  assert.deepEqual(JSON.parse(decoder.decode(firstChunk.value).trim()), { type: 'stage', stage: 'planning' })

  planGate.resolve()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    rest += decoder.decode(value, { stream: true })
  }
  const remainingEvents = rest.trim().split('\n').filter(Boolean).map(JSON.parse)
  assert.deepEqual(remainingEvents, [
    { type: 'stage', stage: 'writing' },
    { type: 'delta', text: '异步正文' },
    { type: 'finish' },
  ])
})

test('stage pre-model setup failure emits GENERATION_SETUP_FAILED, refunds zero output, and does not trip circuit breaker', async () => {
  const { recordCircuitSuccess, circuitBreakerMetrics } = loadTS('src/lib/ai-circuit-breaker.ts')
  recordCircuitSuccess()
  const beforeMetrics = circuitBreakerMetrics()
  const throttleMod = loadTS('src/lib/ai-throttle.ts')
  let circuitFailures = 0
  const state = defaultSerialState('我在这里', '设定')
  state.chapterPlans.push({ chapter: 1, objective: '推进', beats: ['第一步'], requiredPayoffs: [] })
  const calls = []
  const userClient = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => ({
      select: () => ({
        eq: () => table === 'lore_cards' ? Promise.resolve({ data: [], error: null }) : ({
          eq: () => ({
            single: async () => ({ data: { id: storyId, premise: '设定', settings: { language: 'zh', serialState: state }, last_memory_sequence: 0 }, error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
  }
  const admin = {
    rpc: (name, args) => {
      calls.push({ name, args })
      const data = {
        reserve_cancellable_generation: 'claimed',
        read_generation_cancellation: null,
        settle_cancellable_generation: { ledgerStatus: 'refunded', cancelRequestedAt: null },
      }
      const result = Promise.resolve({ data: Object.hasOwn(data, name) ? data[name] : true, error: null })
      return Object.assign(result, { abortSignal: () => result })
    },
  }
  const route = loadTS('src/app/api/generate/stage/route.ts', {
    '@/utils/supabase/server': { createClient: async () => userClient },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-throttle': { ...throttleMod, recordCircuitFailure: () => { circuitFailures++ } },
    '@/lib/chapter-planning': { checkChapterPlanLimit: async () => ({ ok: true, status: 200 }), ensureChapterPlan: async () => ({ ok: true, state }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'stage-fixture-model' }) },
    '@/lib/prompts': { getPromptProvider: () => { throw new Error('boom before model') } },
  })
  const res = await route.POST(request())
  assert.equal(res.status, 200)
  const events = (await res.text()).trim().split('\n').map(JSON.parse)
  assert.deepEqual(events.at(-1), { type: 'error', code: 'GENERATION_SETUP_FAILED', message: 'GENERATION_SETUP_FAILED' })
  assert.equal(circuitFailures, 0)
  assert.equal(circuitBreakerMetrics().state, beforeMetrics.state)
  assert.equal(circuitBreakerMetrics().consecutiveFailures, 0)
  const settle = calls.find(call => call.name === 'settle_cancellable_generation')
  assert.equal(settle.args.p_error_code, 'GENERATION_SETUP_FAILED')
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), false)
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
  const response = await failed.route.POST(request())
  assert.equal(response.status, 200)
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.deepEqual(events, [
    { type: 'stage', stage: 'planning' },
    { type: 'error', code: 'CHAPTER_PLAN_UNAVAILABLE', message: 'CHAPTER_PLAN_UNAVAILABLE' },
  ])
  assert.equal(failed.calls.some(call => call.name === 'streamText'), false)
  assert.equal(failed.calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(failed.calls.some(call => call.name === 'confirm_generation_prose'), false)
})

test('each stage streams text and signals success only after a normal finish', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '第一段' }, { type: 'finish', finishReason: 'stop' }])
  const response = await route.POST(request(2, '前序正文'))
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.deepEqual(events, [{ type: 'stage', stage: 'planning' }, { type: 'stage', stage: 'writing' }, { type: 'delta', text: '第一段' }, { type: 'finish' }])
  assert.equal(calls.filter(call => call.name === 'reserve_cancellable_generation').length, 1)
  assert.equal(calls.filter(call => call.name === 'confirm_generation_prose').length, 1)
  assert.equal(calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), true)
})

test('truncated stage retains text without a success event', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '已有正文' }, { type: 'finish', finishReason: 'length' }])
  const response = await route.POST(request())
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.equal(events.find(e => e.type === 'delta').text, '已有正文')
  assert.equal(events.at(-1).type, 'error')
  assert.ok(!events.some(event => event.type === 'finish'))
  assert.equal(calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), true)
})

test('a stage continuation retries a temporary provider rejection within the same reservation', async () => {
  const { createOpenAICompatible } = require('@ai-sdk/openai-compatible')
  let attempts = 0
  const model = createOpenAICompatible({
    name: 'fixture', baseURL: 'https://fixture.invalid',
    fetch: async () => {
      if (++attempts === 1) return Response.json({ error: { message: 'temporary', type: 'rate_limit' } }, { status: 429, headers: { 'retry-after': '0' } })
      const chunks = [
        { choices: [{ index: 0, delta: { content: '探员打开了门。' }, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]
      return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n')
    },
  })('fixture')
  const { route, calls } = makeRoute([], true, [], undefined, { model })
  const response = await route.POST(request(2, '前一阶段的正文。', { partial: '第二阶段已写好的部分。' }))
  assert.deepEqual((await response.text()).trim().split('\n').map(JSON.parse).at(-1), { type: 'finish' })
  assert.equal(attempts, 2)
  assert.equal(calls.filter(call => call.name === 'reserve_cancellable_generation').length, 1)
  assert.equal(calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), true)
})

test('a stage continuation respects the combined chapter capacity without breaking a character', async () => {
  const parts = [{ type: 'text-delta', text: '字🌱额外正文' }, { type: 'finish', finishReason: 'stop' }]
  const context = '前'.repeat(49995)
  const { route, calls } = makeRoute(parts)
  const response = await route.POST(request(2, context, { partial: '已写成' }))
  assert.deepEqual((await response.text()).trim().split('\n').map(JSON.parse), [
    { type: 'stage', stage: 'planning' },
    { type: 'stage', stage: 'writing' },
    { type: 'delta', text: '字' },
    { type: 'error', code: 'CHAPTER_LENGTH_LIMIT', message: 'CHAPTER_LENGTH_LIMIT' },
  ])
  assert.equal(calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), true)
})

test('whitespace-only output cannot complete a stage', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '  \n' }, { type: 'finish', finishReason: 'stop' }])
  const response = await route.POST(request())
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), false)
  assert.equal(calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), false)
  assert.equal(events.at(-1).type, 'error')
  assert.ok(!events.some(event => event.type === 'finish'))
})

test('pinned lore is injected into first-person staged prose without a name match', async () => {
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '正文' }, { type: 'finish', finishReason: 'stop' }], true,
    [{ name: '沈见微', aliases: [], category: 'character', content: '冷静', entity_state: {}, pinned: true }])
  await (await route.POST(request())).text()
  assert.match(calls.find(call => call.name === 'streamText').args.prompt, /LORE:沈见微/)
})

test('stage and resume snapshots record the opening from settings and both exact model inputs', async () => {
  const { randomUUID } = require('node:crypto')
  const opening = '作者的开篇要求\n保留空行'
  const draftId = randomUUID()
  for (const [stage, context, partial, previousRequestId] of [
    [1, '', '', undefined],
    [2, '前序正文', '', randomUUID()],
    [2, '前序正文', '已完成的半句话', randomUUID()],
    [3, '升级前已完成的正文', '', undefined],
  ]) {
    const { route, calls } = makeRoute([{ type: 'text-delta', text: '正文' }, { type: 'finish', finishReason: 'stop' }], true, [], undefined, { opening })
    await (await route.POST(request(stage, context, { draftId, partial, previousRequestId }))).text()
    const write = calls.findIndex(call => call.name === 'record_generation_prompt_snapshot')
    const send = calls.findIndex(call => call.name === 'streamText')
    assert.ok(write >= 0 && write < send)
    const { p_snapshot: snapshot, p_previous_request_id: prior } = calls[write].args
    assert.equal(snapshot.author_instruction, opening)
    assert.equal(snapshot.is_default, false)
    assert.equal(snapshot.stage, stage)
    assert.equal(snapshot.mode, partial ? 'stage_continuation' : 'stage')
    assert.equal(snapshot.history_incomplete, stage === 3)
    assert.equal(snapshot.draft_id, draftId)
    assert.equal(prior, previousRequestId ?? null)
    assert.equal(snapshot.system_prompt, calls[send].args.system)
    assert.equal(snapshot.generation_prompt, calls[send].args.prompt)
  }
})

test('stage snapshot failure refunds without invoking the model', async () => {
  const { route, calls } = makeRoute([], true, [], undefined, { snapshotError: { code: '42P01' } })
  const response = await route.POST(request(2, '已保留的第一阶段', { partial: '第二阶段的已有正文' }))
  assert.equal(response.status, 200)
  const events = (await response.text()).trim().split('\n').map(JSON.parse)
  assert.deepEqual(events, [
    { type: 'stage', stage: 'planning' },
    { type: 'error', code: 'PROMPT_SNAPSHOT_UNAVAILABLE', message: 'PROMPT_SNAPSHOT_UNAVAILABLE' },
  ])
  assert.equal(calls.some(call => call.name === 'streamText'), false)
  assert.equal(calls.filter(call => call.name === 'settle_cancellable_generation').length, 1)
  assert.equal(calls.some(call => call.name === 'confirm_generation_prose'), false)
})

test('legacy advanced draft recovery uses the full brief and completes the chapter in one request', async () => {
  const brief = `用第一人称写海边灯塔的修复。\n\n${'背景只涉及灯塔维护。'.repeat(900)}\n最后才让雾笛回应。`
  const state = defaultSerialState('', brief, true)
  for (const [stage, context, partial] of [
    [1, '', '我拧开了灯罩。'],
    [2, '我拧开了灯罩。', '旧灯丝仍在发光。'],
    [3, '我拧开了灯罩。旧灯丝仍在发光。', ''],
  ]) {
    const { route, calls } = makeRoute([{ type: 'text-delta', text: '正文' }, { type: 'finish', finishReason: 'stop' }], true, [], state, {
      premise: `[基本设定]\n${brief}\n[开场要求]`,
      settings: { creationMode: 'advanced', background: brief, opening: '' },
    })
    const response = await route.POST(request(stage, context, { partial }))
    assert.equal(response.status, 200)
    await response.text()
    const { system, prompt } = calls.find(call => call.name === 'streamText').args
    assert.match(system, /以作者的全部设定、文风、人称、格式与篇幅要求为最高准则/)
    assert.match(system, /简体中文/)
    assert.doesNotMatch(system, /SP \/ 训诫题材专项技法指引|Follow the author's directions|keep depictions of harm non-instructional/)
    assert.ok(prompt.startsWith(`[作者全书设定与创作简报]\n${brief}\n\n`))
    assert.match(prompt, /请严格按照作者设定与当前指示推进第一章/)
    assert.doesNotMatch(prompt, /"pov"|"protagonist"|建立主要冲突与明确的短期目标|stage [123]/)
    if (context || partial) assert.ok(prompt.includes(`[本章已生成正文（作为续写基底）]\n${context}${partial}`))
    assert.equal(calls.some(call => call.name === 'ensureChapterPlan'), false)
    const { p_snapshot: snapshot } = calls.find(call => call.name === 'record_generation_prompt_snapshot').args
    assert.equal(snapshot.author_instruction, brief)
    assert.equal(snapshot.is_default, false)
    assert.equal(snapshot.generation_prompt, prompt)
  }
})

test('advanced stories from the older form retain the character cards and opening instructions', async () => {
  const background = '修复岛上的旧灯塔'
  const characterCards = '程澜是灯塔维修员'
  const opening = '第一段从低潮时抵达岛上开始'
  const premise = `[基本设定]\n${background}\n[角色卡原文]\n${characterCards}\n[开场要求]\n${opening}`
  const { route, calls } = makeRoute([{ type: 'text-delta', text: '正文' }, { type: 'finish', finishReason: 'stop' }], true, [], undefined, {
    premise, settings: { creationMode: 'advanced', background, characterCards, opening, storyLength: 'short' },
  })
  await (await route.POST(request())).text()
  const { prompt } = calls.find(call => call.name === 'streamText').args
  assert.ok(prompt.startsWith(`[作者全书设定与创作简报]\n${premise}\n\n`))
  assert.match(prompt, /请严格按照作者设定与当前指示推进第一章/)
})

test('a hand-entered first chapter direction reaches all three stages and the new plan', async () => {
  const input = '整章用第三人称，结尾保留原句“灯灭了。”'
  const opening = '让人物在深夜守候。'
  for (const stage of [1, 2, 3]) {
    const { route, calls } = makeRoute([{ type: 'text-delta', text: '正文' }, { type: 'finish', finishReason: 'stop' }], true, [], undefined, { opening })
    const context = stage > 1 ? '前一阶段已完成。' : ''
    const partial = stage === 2 ? '当前阶段写了一部分。' : ''
    await (await route.POST(request(stage, context, { instruction: input, partial }))).text()
    const { p_snapshot: snapshot } = calls.find(call => call.name === 'record_generation_prompt_snapshot').args
    const model = calls.find(call => call.name === 'streamText').args
    assert.equal(snapshot.author_instruction, input)
    assert.equal(snapshot.chapter_instruction, input)
    assert.equal(snapshot.stage_offset, context.length)
    assert.equal(snapshot.scope_start, context.length + partial.length)
    assert.match(model.prompt, /让人物在深夜守候|深夜守候/)
    assert.ok(model.prompt.includes(input))
    assert.ok(calls.find(call => call.name === 'ensureChapterPlan').args.directions.includes(input))
  }
})
