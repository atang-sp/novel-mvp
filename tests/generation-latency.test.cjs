const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHarness, createSandbox, storyId, draftId } = require('../scripts/writing/sandbox.cjs')

test('owned story read overlaps access checks, reservation waits for both', async (t) => {
  const old = process.env.OPENCODE_GO_API_KEY
  process.env.OPENCODE_GO_API_KEY = 'fixture'
  t.after(() => {
    if (old) process.env.OPENCODE_GO_API_KEY = old
    else delete process.env.OPENCODE_GO_API_KEY
  })
  const run = createHarness(() => {
    throw Error('unexpected model')
  })
  for (const route of ['generate', 'stage']) {
    const sandbox = createSandbox({ premise: '海港' })
    let reading = false,
      checked = false,
      overlap = false
    const { rpc, from } = sandbox.client
    sandbox.client.from = (table) => {
      const query = from(table)
      if (table === 'stories') {
        const read = query.single
        query.single = async () => {
          reading = true
          return read()
        }
      }
      return query
    }
    sandbox.client.rpc = (name, args) => {
      if (name === 'ai_account_activated')
        return new Promise((resolve) =>
          setTimeout(() => {
            overlap = reading
            checked = true
            resolve({ data: false, error: null })
          }, 40),
        )
      if (name === 'reserve_cancellable_generation') assert.fail('must not charge denied requests')
      return rpc(name, args)
    }
    const response = await run(route, sandbox, {
      requestId: crypto.randomUUID(),
      storyId,
      draftId,
      stage: 1,
      context: '',
      sequence: 1,
      instruction: '过桥',
    })
    assert.equal(checked, true)
    assert.equal(response.status, 403)
    assert.equal(overlap, true, route)
  }
})

test('HTTP retries are separate from low to off rounds and whitespace is not prose', async (t) => {
  const load = require('./load-ts.cjs')
  const { generationTiming } = load('src/lib/generation-timing.ts')
  const { getAiModel } = load('src/lib/ai-provider.ts', {
    'server-only': {},
    '@/lib/config-db': { getSystemConfig: async () => null },
  })
  const { reasoningFallback } = load('src/lib/reasoning-fallback.ts', { '@/lib/ai-provider': { getAiModel } })
  const { streamText } = require('ai')
  const old = process.env.OPENCODE_GO_API_KEY,
    originalFetch = global.fetch,
    info = console.info
  process.env.OPENCODE_GO_API_KEY = 'isolated'
  let report,
    count = 0
  console.info = (tag, value) => {
    if (tag === '[generation.timing]') report = value
  }
  t.after(() => {
    global.fetch = originalFetch
    console.info = info
    if (old) process.env.OPENCODE_GO_API_KEY = old
    else delete process.env.OPENCODE_GO_API_KEY
  })
  global.fetch = async (_url, init) => {
    if (++count === 1)
      return Response.json(
        { error: { message: 'retry', type: 'rate_limit' } },
        { status: 429, headers: { 'retry-after': '0' } },
      )
    const { model, thinking } = JSON.parse(init.body)
    const low = thinking.type === 'enabled'
    const packet = (delta, finish_reason) =>
      'data: ' + JSON.stringify({ model, choices: [{ index: 0, delta, finish_reason }] }) + '\n\n'
    return new Response(
      packet({ content: low ? ' ' : '正文' }, null) + packet({}, low ? 'length' : 'stop') + 'data: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    )
  }
  const timing = generationTiming()
  const provider = await getAiModel({ reasoning: 'low' }, timing.http('write'))
  const result = reasoningFallback({
    provider,
    reasoning: 'low',
    timing,
    requestId: crypto.randomUUID(),
    deadlineAt: Date.now() + 200000,
    beforeModel: async () => {},
    open: (model, maxRetries) => streamText({ model, maxRetries, prompt: 'fixture' }).fullStream,
  })
  for await (const part of result.fullStream) if (part.type === 'error') throw part.error
  timing.report('test', 'chapter', 'finish:stop')
  assert.deepEqual(
    report.http.map((x) => [x.phase, x.status]),
    [
      ['write', 429],
      ['write', 200],
      ['fallback', 200],
    ],
  )
  assert.deepEqual(
    report.rounds.map((x) => [x.reasoning, x.outcome, x.firstDelta !== undefined]),
    [
      ['low', 'length', false],
      ['off', 'stop', true],
    ],
  )
})
