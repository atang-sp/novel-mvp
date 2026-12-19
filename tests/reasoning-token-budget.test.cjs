const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')
const { chapterLengths, LOW_REASONING_TOKEN_RESERVE, outputTokenBudget, stageLengthTarget } = loadTS('src/lib/chapter-lengths.ts')
const { chapterStreamResponse, streamFinishErrorCode } = loadTS('src/lib/chapter-stream.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'

function createGenerateFixture({ parts, input = {} }) {
  const state = defaultSerialState('前章结尾', '设定')
  state.chapterPlans.push({ chapter: 1, objective: '推进', beats: ['第一步', '第二步'], requiredPayoffs: [] })
  const metrics = []
  const streamCalls = []
  const errorLogs = []
  const rpcCalls = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    from: table => {
      if (table === 'stories') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: storyId,
                    premise: '设定',
                    settings: { language: 'zh', serialState: state },
                    last_memory_sequence: 0,
                    chapter_visibility_revision: 0,
                  },
                  error: null,
                }),
              }),
              single: async () => ({ data: { chapter_visibility_revision: 0, review_context_version: null }, error: null }),
            }),
          }),
        }
      }
      if (table === 'story_segments') {
        return { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }
      }
      return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
    },
    rpc: async () => ({ data: null, error: null }),
  }
  const admin = {
    from: table => ({
      insert: row => {
        if (table === 'app_error_logs') errorLogs.push(row)
        return Promise.resolve({ error: null })
      },
    }),
    rpc: (name, args) => {
      rpcCalls.push({ name, args })
      const data = name === 'reserve_cancellable_generation'
        ? 'claimed'
        : name === 'settle_cancellable_generation'
          ? { ledgerStatus: 'refunded', cancelRequestedAt: null }
          : name === 'read_generation_cancellation'
            ? null
            : name === 'confirm_generation_prose'
              ? { confirmed: true }
              : true
      const result = Promise.resolve({ data, error: null })
      return Object.assign(result, { abortSignal: () => result })
    },
  }
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async opts => ({ model: opts, provider: 'opencode', modelName: 'deepseek-v4.1-flash' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => ({ ok: true, state }),
    },
    '@/lib/latency-metrics': { recordLatencyMetric: async metric => metrics.push(metric) },
    '@/lib/prompts': {
      getPromptProvider: () => ({
        formatChapterSegment: () => '',
        formatLoreCard: () => '',
        getVariantInstruction: () => '',
        getSystemPrompt: () => 'system',
        buildGenerationPrompt: params => JSON.stringify(params),
      }),
    },
    ai: {
      ...require('ai'),
      streamText: call => {
        streamCalls.push(call)
        return {
          fullStream: (async function* () {
            for (const part of (typeof parts === "function" ? parts(streamCalls.length) : parts)) yield part
          })(),
        }
      },
    },
  })
  const request = new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({
      requestId,
      storyId,
      instruction: '写第一章',
      length: 'initial',
      sequence: 1,
      ...input,
    }),
  })
  return { route, request, metrics, streamCalls, errorLogs, rpcCalls }
}

function createStageFixture({ parts, input = {} }) {
  const state = defaultSerialState('前章结尾', '设定')
  state.chapterPlans.push({ chapter: 1, objective: '推进', beats: ['第一步', '第二步'], requiredPayoffs: [] })
  const streamCalls = []
  const errorLogs = []
  const rpcCalls = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    from: table => {
      if (table === 'stories') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: storyId,
                    premise: '设定',
                    settings: { language: 'zh', serialState: state },
                    last_memory_sequence: 0,
                    last_allocated_sequence: 0,
                    chapter_visibility_revision: 0,
                  },
                  error: null,
                }),
              }),
              single: async () => ({ data: { chapter_visibility_revision: 0 }, error: null }),
            }),
          }),
        }
      }
      if (table === 'story_segments') {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
      }
      return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
    },
  }
  const admin = {
    from: table => ({
      insert: row => {
        if (table === 'app_error_logs') errorLogs.push(row)
        return Promise.resolve({ error: null })
      },
    }),
    rpc: (name, args) => {
      rpcCalls.push({ name, args })
      const data = name === 'reserve_cancellable_generation'
        ? 'claimed'
        : name === 'settle_cancellable_generation'
          ? { ledgerStatus: 'refunded', cancelRequestedAt: null }
          : name === 'read_generation_cancellation'
            ? null
            : name === 'confirm_generation_prose'
              ? { confirmed: true }
              : true
      const result = Promise.resolve({ data, error: null })
      return Object.assign(result, { abortSignal: () => result })
    },
  }
  const route = loadTS('src/app/api/generate/stage/route.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async opts => ({ model: opts, provider: 'opencode', modelName: 'deepseek-v4.1-flash' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => ({ ok: true, state }),
    },
    '@/lib/prompts': {
      getPromptProvider: () => ({
        getSystemPrompt: () => 'system',
        formatLoreCard: () => '',
        buildMultiStagePrompt: ({ stage, instruction }) => `stage ${stage} ${instruction}`,
      }),
    },
    ai: {
      ...require('ai'),
      streamText: call => {
        streamCalls.push(call)
        return {
          fullStream: (async function* () {
            for (const part of (typeof parts === "function" ? parts(streamCalls.length) : parts)) yield part
          })(),
        }
      },
    },
  })
  const request = new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({
      requestId,
      storyId,
      stage: 1,
      context: '',
      partial: '',
      length: 'initial',
      instruction: '写第一章',
      ...input,
    }),
  })
  return { route, request, streamCalls, errorLogs, rpcCalls }
}

test('outputTokenBudget reserves reasoning headroom only when low reasoning is enabled', () => {
  assert.equal(LOW_REASONING_TOKEN_RESERVE, 4096)
  assert.equal(outputTokenBudget(chapterLengths.initial.tokens, 'off'), 12288)
  assert.equal(outputTokenBudget(chapterLengths.initial.tokens, 'low'), 12288 + 4096)
})

test('streamFinishErrorCode distinguishes content-filter from empty prose and length truncation', async () => {
  assert.equal(streamFinishErrorCode(false, 'content-filter'), 'GENERATION_CONTENT_FILTERED')
  assert.equal(streamFinishErrorCode(true, 'content-filter'), 'GENERATION_CONTENT_FILTERED')
  assert.equal(streamFinishErrorCode(false, 'length'), 'GENERATION_NO_PROSE')
  assert.equal(streamFinishErrorCode(true, 'length'), 'GENERATION_OUTPUT_LIMIT')
  assert.equal(streamFinishErrorCode(true, 'other'), 'GENERATION_INCOMPLETE')
  assert.equal(streamFinishErrorCode(true, 'stop'), null)

  const filtered = await chapterStreamResponse(
    (async function* () {
      yield { type: 'finish', finishReason: 'content-filter' }
    })(),
  ).text()
  assert.match(filtered, /GENERATION_CONTENT_FILTERED/)
})

test('/api/generate expands maxOutputTokens for reasoning continuations and logs rich diagnostics on zero-prose finish', async () => {
  const normalRes = createGenerateFixture({
    parts: [{ type: 'text-delta', text: '正常输出。' }, { type: 'finish', finishReason: 'stop', totalUsage: { outputTokens: 5 } }],
  })
  const okResponse = await normalRes.route.POST(normalRes.request)
  assert.equal(okResponse.status, 200)
  await okResponse.text()
  const [metric] = normalRes.metrics
  assert.ok(metric.firstTextMs >= 0 && metric.firstTextMs <= metric.totalMs)
  assert.ok(metric.modelMs >= 0 && metric.modelMs <= metric.totalMs)
  assert.equal(normalRes.streamCalls[0].maxOutputTokens, chapterLengths.initial.tokens)

  const usage = { inputTokens: 1200, outputTokens: 2048, reasoningTokens: 2048, totalTokens: 3248, inputTokenDetails: { cacheReadTokens: 700, noCacheTokens: 500, cacheWriteTokens: 0 } }
  const continuation = createGenerateFixture({
    input: {
      continuation: '已有开头正文。',
      instruction: '写第一章\n\n[续写补充指令] 改成对话推进',
      supplementalInstruction: '改成对话推进',
    },
    parts: [
      { type: 'reasoning-delta', text: 'thinking' },
      { type: 'finish', finishReason: 'length', totalUsage: usage },
    ],
  })
  const response = await continuation.route.POST(continuation.request)
  assert.equal(response.status, 200)
  const body = await response.text()
  assert.match(body, /GENERATION_NO_PROSE/)
  assert.equal(continuation.metrics[0].firstTextMs, undefined)
  assert.equal(continuation.streamCalls[0].maxOutputTokens, chapterLengths.initial.tokens + LOW_REASONING_TOKEN_RESERVE)

  const settle = continuation.rpcCalls.find(c => c.name === 'settle_cancellable_generation')
  assert.equal(settle.args.p_error_code, 'finish:length')
  const streamErr = continuation.errorLogs.find(e => e.source === 'generate_stream')
  assert.ok(streamErr)
  assert.equal(streamErr.error_code, 'GENERATION_NO_PROSE')
  assert.equal(streamErr.details.finishReason, 'length')
  assert.equal(streamErr.details.model, 'deepseek-v4.1-flash')
  assert.equal(streamErr.details.reasoning, 'off')
  assert.deepEqual(streamErr.details.firstAttempt.usage, usage)
  assert.equal(streamErr.details.maxOutputTokens, chapterLengths.initial.tokens + LOW_REASONING_TOKEN_RESERVE)
  assert.deepEqual(streamErr.details.usage, usage)
  const usageCall = continuation.rpcCalls.find(c => c.name === 'record_generation_usage')
  assert.ok(usageCall)
  assert.equal(usageCall.args.p_request_id, requestId)
  assert.equal(usageCall.args.p_model, 'deepseek-v4.1-flash')
  assert.equal(usageCall.args.p_prompt_tokens, 2400)
  assert.equal(usageCall.args.p_completion_tokens, 4096)
  assert.equal(usageCall.args.p_cached_tokens, 1400)
})

test('/api/generate reports GENERATION_CONTENT_FILTERED when content-filter ends stream before prose', async () => {
  const filtered = createGenerateFixture({
    parts: [{ type: 'finish', finishReason: 'content-filter', totalUsage: { inputTokens: 500, outputTokens: 0 } }],
  })
  const response = await filtered.route.POST(filtered.request)
  const body = await response.text()
  assert.match(body, /GENERATION_CONTENT_FILTERED/)
  const streamErr = filtered.errorLogs.find(e => e.source === 'generate_stream')
  assert.equal(streamErr.error_code, 'GENERATION_CONTENT_FILTERED')
  assert.equal(streamErr.details.finishReason, 'content-filter')
})

test('/api/generate/stage expands maxOutputTokens for reasoning continuations and logs finish details on zero-prose finish', async () => {
  const usage = { inputTokens: 900, outputTokens: 512, reasoningTokens: 512 }
  const existingLength = '第一阶段正文。'.length + '第二阶段开头。'.length
  const staged = createStageFixture({
    input: {
      stage: 2,
      context: '第一阶段正文。',
      partial: '第二阶段开头。',
      supplementalInstruction: '改为加入情绪冲突',
    },
    parts: [
      { type: 'reasoning-delta', text: 'thinking' },
      { type: 'finish', finishReason: 'length', totalUsage: usage },
    ],
  })
  const response = await staged.route.POST(staged.request)
  assert.equal(response.status, 200)
  const text = await response.text()
  assert.match(text, /GENERATION_NO_PROSE/)
  assert.equal(
    staged.streamCalls[0].maxOutputTokens,
    stageLengthTarget('initial', 2, existingLength).tokens + LOW_REASONING_TOKEN_RESERVE,
  )

  const streamErr = staged.errorLogs.find(e => e.source === 'stage_stream')
  assert.ok(streamErr)
  assert.equal(streamErr.level, 'warn')
  assert.equal(streamErr.http_status, 200)
  assert.equal(streamErr.error_code, 'GENERATION_NO_PROSE')
  assert.equal(streamErr.details.finishReason, 'length')
  assert.equal(streamErr.details.reasoning, 'off')
  assert.deepEqual(streamErr.details.firstAttempt.usage, usage)
  assert.equal(streamErr.details.stage, 2)
  assert.deepEqual(streamErr.details.usage, usage)
  const usageCall = staged.rpcCalls.find(c => c.name === 'record_generation_usage')
  assert.ok(usageCall)
  assert.equal(usageCall.args.p_model, 'deepseek-v4.1-flash')
  assert.equal(usageCall.args.p_prompt_tokens, 1800)
  assert.equal(usageCall.args.p_completion_tokens, 1024)
  assert.equal(usageCall.args.p_cached_tokens, null)
})

test('/api/refine expands paragraph maxOutputTokens when revisionInstruction enables low reasoning', async () => {
  const calls = []
  const route = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'fixture', modelName: 'fixture' }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
    ai: {
      generateText: async input => {
        calls.push(input)
        return { text: JSON.stringify({ old: '她打开门走了进去。', replacement: '她迟疑片刻才推门走进去。' }), finishReason: 'stop' }
      },
    },
  })
  const originalText = '前情事实保持不变，她打开门走了进去。后续安排没有变化。'
  const baseRes = await route.POST(new Request('http://localhost/api/refine', {
    method: 'POST',
    body: JSON.stringify({ originalText, feedback: '润色动作' }),
  }))
  assert.equal(baseRes.status, 200)
  assert.equal(calls[0].maxOutputTokens, 5000)

  const guidedRes = await route.POST(new Request('http://localhost/api/refine', {
    method: 'POST',
    body: JSON.stringify({ originalText, feedback: '润色动作', revisionInstruction: '改为犹豫后再推门' }),
  }))
  assert.equal(guidedRes.status, 200)
  assert.equal(calls[1].maxOutputTokens, 5000 + LOW_REASONING_TOKEN_RESERVE)
})

test('legacy length hints cannot shorten a new chapter or subtract previous prose from a continuation', async () => {
  for (const input of [{continuationLength:'short'}, {continuationLength:'standard', continuation:'前文。'.repeat(5500)},
    {continuationLength:'long',instruction:'只写300字，慢慢谈'}]) {
    const f = createGenerateFixture({input,parts:[{type:'text-delta',text:'新正文。'},{type:'finish',finishReason:'stop'}]})
    const response = await f.route.POST(f.request)
    assert.equal(response.status,200)
    await response.text()
    const call = f.streamCalls[0]
    assert.match(call.prompt, input.instruction ? /"lengthRange":"300 字"/ : /4000–5000 字/)
    if (!input.instruction) assert.equal(call.maxOutputTokens,12288)
    assert.match(call.system,/行动.*后果/)
  }
})

test('long drafts leave room for a natural stop and staged openings share one target', () => {
  const {generationTarget} = loadTS('src/lib/chapter-lengths.ts')
  assert.deepEqual(generationTarget('', 48000, 'zh'), {remaining:2000,useDefaultLength:false,nearLimit:true,range:'1800 字',tokens:4680})
  assert.equal(generationTarget('只写300字', 48000, 'en').range,'300 characters')
  assert.equal(generationTarget('回到2020年', 20000, 'ja').range,'4000–5000 文字')
  assert.equal(stageLengthTarget('initial',3,0,'写900字').range,'300')
  assert.equal(stageLengthTarget('initial',2,400,'写900字').range,'250')
})

test('empty length finish retries once without thinking inside one reservation', async () => {
  const fixture = createGenerateFixture({
    input: { continuation: '开头。', supplementalInstruction: '改成对白推进' },
    parts: n => n === 1 ? [{ type: 'finish', finishReason: 'length', totalUsage: { outputTokens: 16384 } }]
      : [{ type: 'text-delta', text: '他开口了。' }, { type: 'finish', finishReason: 'stop', totalUsage: { outputTokens: 8 } }],
  })
  const body = await (await fixture.route.POST(fixture.request)).text()
  assert.match(body, /他开口了/)
  assert.doesNotMatch(body, /GENERATION_NO_PROSE/)
  const [initial, retry] = fixture.streamCalls
  assert.equal(retry.model.reasoning, 'off')
  assert.equal(retry.maxRetries, 0)
  assert.equal(initial.prompt, retry.prompt)
  assert.equal(initial.system, retry.system)
  for (const name of ['reserve_cancellable_generation', 'settle_cancellable_generation', 'confirm_generation_prose']) {
    assert.equal(fixture.rpcCalls.filter(c => c.name === name).length, 1)
  }
  assert.equal(fixture.rpcCalls.find(c => c.name === 'record_generation_usage').args.p_completion_tokens, 16392)
  assert.equal(fixture.metrics[0].retried, true)
})

test('no fallback after prose, cancellation, short deadline, disabled thinking or filtered output', async () => {
  for (const scenario of ['partial', 'cancelled', 'late', 'off', 'filtered']) {
    const provider = { provider: 'opencode', modelName: 'fixture', model: {} }
    const { reasoningFallback } = loadTS('src/lib/reasoning-fallback.ts', {
      '@/lib/ai-provider': { getAiModel: async () => provider },
    })
    let calls = 0
    const result = reasoningFallback({
      provider, reasoning: scenario === 'off' ? 'off' : 'low', requestId,
      deadlineAt: Date.now() + (scenario === 'late' ? 5000 : 200000),
      beforeModel: async () => { if (scenario === 'cancelled') throw Error('cancelled') },
      open: async function* () {
        calls++
        if (scenario === 'partial') yield { type: 'text-delta', text: '已生成' }
        yield { type: 'finish', finishReason: scenario === 'filtered' ? 'content-filter' : 'length' }
      },
    })
    if (scenario === 'cancelled') await assert.rejects(Array.fromAsync(result.fullStream), /cancelled/)
    else assert.equal((await Array.fromAsync(result.fullStream)).at(-1).finishReason, scenario === 'filtered' ? 'content-filter' : 'length')
    assert.equal(calls, 1)
    assert.equal(result.retried, false)
  }
})

test('staged generation suppresses the first empty finish and delivers the retry once', async () => {
  const fixture = createStageFixture({
    input: { stage: 2, context: '前一段。', partial: '半途。', supplementalInstruction: '改成对白。' },
    parts: n => n === 1 ? [{ type: 'finish', finishReason: 'length', totalUsage: { outputTokens: 8192 } }]
      : [{ type: 'text-delta', text: '下一段。' }, { type: 'finish', finishReason: 'stop', totalUsage: { outputTokens: 6 } }],
  })
  const body = await (await fixture.route.POST(fixture.request)).text()
  const events = body.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(events, [{ type: 'stage', stage: 'planning' }, { type: 'stage', stage: 'writing' }, { type: 'delta', text: '下一段。' }, { type: 'finish' }])
  assert.equal(fixture.streamCalls.length, 2)
  assert.equal(fixture.streamCalls[1].model.reasoning, 'off')
  assert.equal(fixture.rpcCalls.filter(c => c.name === 'settle_cancellable_generation').length, 1)
})
