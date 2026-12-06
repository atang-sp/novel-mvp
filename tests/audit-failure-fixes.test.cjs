const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'
const segmentId = '00000000-0000-4000-8000-000000000004'

const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

function makeGenerateRoute(model, { stage = false } = {}) {
  const state = defaultSerialState('前章结尾', '设定')
  state.chapterPlans.push({ chapter: 1, objective: '推进', beats: ['第一步', '第二步'], requiredPayoffs: [] })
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
              single: async () => ({ data: { chapter_visibility_revision: 0, review_context_version: null }, error: null }),
            }),
          }),
        }
      }
      if (table === 'story_segments') {
        const query = {
          select: () => query,
          eq: () => query,
          order: () => query,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
        }
        return query
      }
      return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
    },
    rpc: async () => ({ data: null, error: null }),
  }
  const admin = {
    from: () => ({ insert: async () => ({ error: null }) }),
    rpc: (name, args) => {
      rpcCalls.push({ name, args })
      const data = name === 'reserve_cancellable_generation'
        ? 'claimed'
        : name === 'settle_cancellable_generation'
          ? { ledgerStatus: 'succeeded', cancelRequestedAt: null }
          : name === 'read_generation_cancellation'
            ? null
            : name === 'confirm_generation_prose'
              ? { confirmed: true }
              : true
      const result = Promise.resolve({ data, error: null })
      return Object.assign(result, { abortSignal: () => result })
    },
  }
  const route = loadTS(stage ? 'src/app/api/generate/stage/route.ts' : 'src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model, provider: 'opencode', modelName: 'deepseek-v4.1-flash' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true, status: 200 }),
      ensureChapterPlan: async () => ({ ok: true, state }),
    },
    '@/lib/prompts': {
      getPromptProvider: () => ({
        formatChapterSegment: () => '',
        formatLoreCard: () => '',
        getVariantInstruction: () => '',
        getSystemPrompt: () => 'system',
        buildGenerationPrompt: params => JSON.stringify(params),
        buildMultiStagePrompt: params => JSON.stringify(params),
      }),
    },
  })
  return { route, rpcCalls }
}

function providerFixture(fetch) {
  const { createOpenAICompatible } = require('@ai-sdk/openai-compatible')
  return createOpenAICompatible({ name: 'fixture', baseURL: 'https://fixture.invalid', fetch })('deepseek-v4.1-flash')
}

function providerSse(delta, finishReason) {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`
}

test('slow-reasoning /api/generate and /api/generate/stage complete past the old 110s deadline', async t => {
  // Simulate the old (maxDuration=120 -> 110s) deadline firing while slow thinking + streaming is active.
  t.mock.method(AbortSignal, 'timeout', ms => ms === 110_000
    ? AbortSignal.abort(new DOMException('Old 110s deadline fired', 'TimeoutError'))
    : new AbortController().signal)

  for (const stage of [false, true]) {
    const model = providerFixture(async (_url, { signal }) => {
      signal.throwIfAborted()
      return new Response(providerSse({ content: '她低头看着地面。' }, null) + providerSse({}, 'stop') + 'data: [DONE]\n\n')
    })
    const { route, rpcCalls } = makeGenerateRoute(model, { stage })
    const body = stage
      ? { requestId, storyId, stage: 1, context: '', partial: '', length: 'standard', instruction: '写第一章' }
      : { requestId, storyId, instruction: '写第一章', length: 'standard', sequence: 1, continuation: '已有正文。', supplementalInstruction: '更多心理描写' }
    const res = await route.POST(new Request('http://localhost/api/generate', { method: 'POST', body: JSON.stringify(body) }))
    const text = await res.text()
    assert.ok(route.maxDuration >= 240, `expected maxDuration >= 240 for stage=${stage}, got ${route.maxDuration}`)
    assert.match(text, /她低头看着地面。/)
    assert.doesNotMatch(text, /GENERATION_TIMEOUT/)
    const settle = rpcCalls.find(call => call.name === 'settle_cancellable_generation')
    assert.equal(settle.args.p_error_code, 'finish:stop')
  }
})

test('chapterStreamResponse emits keepalive chunks during slow reasoning so client idle timeout does not abort', async () => {
  const { chapterStreamResponse } = loadTS('src/lib/chapter-stream.ts')
  const { readWithIdleTimeout } = loadTS('src/lib/chapter-generation-client.ts')
  const { parseJsonEventStream, uiMessageChunkSchema } = require('ai')

  async function* slowReasoningParts() {
    yield { type: 'reasoning-delta', text: 'private thinking' }
    await new Promise(resolve => setTimeout(resolve, 140))
    yield { type: 'text-delta', text: '迟到但完整的正文。' }
    yield { type: 'finish', finishReason: 'stop' }
  }

  const response = chapterStreamResponse(slowReasoningParts(), { requestId, keepaliveMs: 30 })
  const reader = parseJsonEventStream({ stream: response.body, schema: uiMessageChunkSchema }).getReader()
  let receivedText = ''
  let finished = false
  for (;;) {
    const { done, value } = await readWithIdleTimeout(() => reader.read(), 75, () => {})
    if (done) break
    assert.equal(value.success, true)
    const chunk = value.value
    if (chunk.type === 'text-delta') receivedText += chunk.delta
    if (chunk.type === 'finish' && chunk.finishReason === 'stop') finished = true
  }
  assert.equal(receivedText, '迟到但完整的正文。')
  assert.equal(finished, true)
})

test('/api/generate/stage emits NDJSON ping keepalives during slow reasoning before prose arrives', async t => {
  const prevKeepalive = process.env.STAGE_STREAM_KEEPALIVE_MS
  process.env.STAGE_STREAM_KEEPALIVE_MS = '30'
  t.after(() => {
    if (prevKeepalive === undefined) delete process.env.STAGE_STREAM_KEEPALIVE_MS
    else process.env.STAGE_STREAM_KEEPALIVE_MS = prevKeepalive
  })

  const model = providerFixture(async (_url, { signal }) => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(providerSse({ reasoning_content: 'thinking slowly...' }, null)))
        setTimeout(() => {
          if (signal.aborted) return
          controller.enqueue(encoder.encode(providerSse({ content: '阶段一慢思考后输出的正文。' }, null)))
          controller.enqueue(encoder.encode(providerSse({}, 'stop')))
          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          controller.close()
        }, 95)
      },
    })
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
  })

  const { route } = makeGenerateRoute(model, { stage: true })
  const res = await route.POST(new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({ requestId, storyId, stage: 1, context: '', partial: '', length: 'standard', instruction: '写第一章' }),
  }))
  const events = (await res.text())
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))

  const pingIndex = events.findIndex(event => event.type === 'ping')
  const deltaIndex = events.findIndex(event => event.type === 'delta')
  const finishIndex = events.findIndex(event => event.type === 'finish')
  assert.ok(pingIndex >= 0, `expected ping keepalive event, got ${JSON.stringify(events)}`)
  assert.ok(deltaIndex > pingIndex, `expected ping before prose delta, got ${JSON.stringify(events)}`)
  assert.ok(finishIndex > deltaIndex, `expected finish event after delta, got ${JSON.stringify(events)}`)
})

test('paragraph evaluation in /api/evaluate survives past 55s and recovers once on idle stall', async t => {
  process.env.REVIEW_BUDGET_MS = '3000'
  process.env.MIN_GENERATION_MS = '200'
  process.env.REVIEW_STREAM_IDLE_MS = '120'

  // Case 1: old hardcoded 55000ms timeout must not kill paragraph review.
  t.mock.method(AbortSignal, 'timeout', ms => ms === 55000
    ? AbortSignal.abort(new DOMException('Old 55s paragraph timeout fired', 'TimeoutError'))
    : new AbortController().signal)

  const chapter = '第一段正文。\n\n第二段正文。\n\n第三段正文。'
  const before = { literaryScores: { prose: 80, continuity: 80, plotProgress: 80 }, feedback: '完整段落评价。', blocking: [] }
  const after = { literaryScores: { prose: 88, continuity: 85, plotProgress: 88 }, feedback: '修订后更清楚。', blocking: [] }
  let attempts = 0

  const state = defaultSerialState('first', '林晚')
  state.lastReviewedChapter = 0
  state.chapterPlans.push({ chapter: 1, objective: '推进', beats: ['第一步'], requiredPayoffs: [] })

  const { requirementCache, mockExtraction } = require('./requirement-fixture.cjs')
  const cache = requirementCache()
  const route = loadTS('src/app/api/evaluate/route.ts', {
    ai: {
      ...require('ai'),
      generateText: mockExtraction(),
      streamText: ({ abortSignal }) => {
        attempts++
        if (abortSignal.aborted) {
          return {
            text: Promise.reject(abortSignal.reason),
            finishReason: Promise.resolve('stop'),
            usage: Promise.resolve({}),
          }
        }
        if (attempts === 1) {
          // Simulate attempt 1 stalling until the idle timer aborts it.
          return {
            text: new Promise((_, reject) => abortSignal.addEventListener('abort', () => reject(abortSignal.reason), { once: true })),
            finishReason: new Promise(() => {}),
            usage: Promise.resolve({}),
          }
        }
        return {
          text: Promise.resolve(JSON.stringify({ before, after, comparison: '改进明显。', instructionMet: true, introducedBlocking: false })),
          finishReason: Promise.resolve('stop'),
          usage: Promise.resolve({}),
        }
      },
    },
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
        from: name => {
          if (name === 'author_requirement_extractions') return cache
          const result = {
            data: name === 'stories'
              ? { premise: '', settings: { serialState: state }, last_memory_sequence: 0, review_context_version: 1, review_preferences: '', review_preferences_version: 1 }
              : [],
            error: null,
          }
          const q = { then: r => Promise.resolve(result).then(r) }
          for (const m of ['select', 'eq', 'lt', 'order', 'limit', 'single', 'maybeSingle']) q[m] = () => q
          return q
        },
      }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'opencode', modelName: 'deepseek-v4.1-flash' }) },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        from: table => table === 'author_requirement_extractions'
          ? cache
          : { insert: async () => ({ error: null }) },
        rpc: async () => ({ data: true, error: null }),
      }),
    },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async () => false },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
  })

  const res = await route.POST(new Request('http://localhost/api/evaluate', {
    method: 'POST',
    body: JSON.stringify({
      purpose: 'paragraph',
      storyId,
      sequence: 1,
      text: chapter,
      paragraph: { number: 2, replacement: '修改后的第二段正文。', revisionInstruction: '增强细节' },
    }),
  }))
  assert.equal(res.status, 200)
  const payload = await res.json()
  assert.equal(payload.after.score, 87)
  assert.equal(attempts, 2)
})

test('/api/revision-impact normalizes line endings and retries once when initial quotes are unverified', async () => {
  const original = '第一行。\r\n林晚从叔父那里拿到了库房唯一的钥匙。'
  const revised = '第一行。\r\n叔父把库房唯一的钥匙留在了老宅。'
  const later = '第七章开头。\r\n林晚掏出叔父给她的钥匙，打开了库房。'
  const calls = []

  const route = loadTS('src/app/api/revision-impact/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
        from: table => {
          const q = {
            select: () => q, eq: () => q, gt: () => q, order: () => q,
            maybeSingle: async () => ({ data: table === 'stories' ? { id: storyId } : { sequence: 3, content: original } }),
            limit: async () => ({ data: [{ sequence: 7, content: later }] }),
          }
          return q
        },
      }),
    },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: async () => ({ data: true }),
        from: () => ({ insert: async () => ({ error: null }) }),
      }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'opencode' }) },
    '@/lib/ai-throttle': {
      throttledGenerateText: async opts => {
        calls.push(opts)
        if (calls.length === 1) {
          // Attempt 1 returns an unverified paraphrased quote (like quotes_unverified in prod).
          return {
            text: JSON.stringify({
              checks: [{
                relation: 'depends_on_original',
                chapter: 7,
                originalQuote: '林晚拿了钥匙',
                revisedQuote: '钥匙留在了老宅',
                laterQuote: '她掏出钥匙开门',
                detail: '第7章依赖第3章拿到钥匙。',
              }],
            }),
            finishReason: 'stop',
          }
        }
        // Attempt 2 returns exact text using LF newlines against CRLF stored chapters.
        return {
          text: JSON.stringify({
            checks: [{
              relation: 'depends_on_original',
              chapter: 7,
              originalQuote: '第一行。\n林晚从叔父那里拿到了库房唯一的钥匙。',
              revisedQuote: '第一行。\n叔父把库房唯一的钥匙留在了老宅。',
              laterQuote: '第七章开头。\n林晚掏出叔父给她的钥匙，打开了库房。',
              detail: '修订后林晚没有拿到钥匙。',
            }],
          }),
          finishReason: 'stop',
        }
      },
      AiThrottleTimeoutError: class extends Error {},
    },
  })

  const res = await route.POST(new Request('http://localhost/api/revision-impact', {
    method: 'POST',
    body: JSON.stringify({ storyId, segmentId, expectedContent: original, text: revised, locale: 'zh' }),
  }))
  assert.equal(res.status, 200)
  const json = await res.json()
  assert.equal(json.findings.length, 1)
  assert.equal(calls.length, 2)
})

test('/api/internal/memory-jobs retries once when claim_memory_job hits a transient timeout', async () => {
  const prevSecret = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'memory-claim-retry-test'
  let claimCalls = 0
  const logged = []
  try {
    const admin = {
      rpc: name => ({
        abortSignal: async () => {
          if (name === 'claim_memory_job') {
            claimCalls++
            if (claimCalls === 1) {
              return { data: null, error: Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }) }
            }
            return { data: [], error: null }
          }
          return { data: [], error: null }
        },
      }),
      from: table => {
        if (table === 'app_error_logs') {
          return { insert: row => { logged.push(row); return { abortSignal: async () => ({ error: null }) } } }
        }
        const q = {
          select: () => q, eq: () => q, is: () => q, lt: () => q,
          limit: async () => ({ data: [] }),
        }
        return q
      },
    }
    const worker = loadTS('src/app/api/internal/memory-jobs/route.ts', {
      '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
      '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    })
    const res = await worker.POST(new Request('http://localhost/api/internal/memory-jobs', {
      method: 'POST',
      headers: { authorization: 'Bearer memory-claim-retry-test' },
    }))
    assert.equal(res.status, 200)
    assert.equal(claimCalls, 2)
    assert.equal(logged.length, 0)
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = prevSecret
  }
})

test('/api/refine retries once when chapter revision returns unchanged text', async () => {
  const originalText = '林晚走进办公室，核对了桌上的每一份凭证，确认日期和金额完全一致。'
  const revisedText = '林晚推开办公室的门，指尖微颤地核对完桌上的每一份凭证，确认日期和金额完全一致。'
  const prompts = []
  const route = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'opencode', modelName: 'deepseek-v4.1-flash' }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
    '@/lib/ai-throttle': {
      throttledGenerateText: async opts => {
        prompts.push(opts.prompt)
        return { text: prompts.length === 1 ? originalText : revisedText, finishReason: 'stop', usage: {} }
      },
      AiThrottleTimeoutError: class extends Error {},
      recordCircuitSuccess: () => {},
      recordCircuitFailure: () => {},
      isProviderFailure: () => false,
      CircuitBreakerOpenError: class extends Error {},
    },
  })

  const res = await route.POST(new Request('http://localhost/api/refine', {
    method: 'POST',
    body: JSON.stringify({ scope: 'chapter', originalText, feedback: '强化神态与动作细节' }),
  }))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { content: revisedText })
  assert.equal(prompts.length, 2)
})
