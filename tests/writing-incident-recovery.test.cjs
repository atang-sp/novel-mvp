const assert = require('node:assert/strict')
const { test } = require('node:test')
const { NoObjectGeneratedError } = require('ai')
const loadTS = require('./load-ts.cjs')

const requestId = '00000000-0000-4000-8000-000000000001'
const storyId = '00000000-0000-4000-8000-000000000002'
const segmentId = '00000000-0000-4000-8000-000000000003'

function suggestionRoute(t, generate, { setupMs = 0 } = {}) {
  let now = 10_000
  t.mock.method(Date, 'now', () => now)
  const timeouts = new WeakMap()
  t.mock.method(AbortSignal, 'timeout', ms => {
    const signal = new AbortController().signal
    timeouts.set(signal, ms)
    return signal
  })
  const calls = []
  const settlements = []
  const logs = []
  let failure = null
  const query = {
    select: () => query,
    eq: () => query,
    single: async () => ({ data: { id: segmentId, content: '港口的最后一班船出发了。', stories: { settings: {} } } }),
  }
  const admin = { rpc: (name, values) => {
    if (['claim_plot_suggestion', 'claim_plot_suggestion_with_failure'].includes(name)) return { single: async () => ({ data: failure
      ? { state: 'failed', failure } : { state: 'claimed', token: 'claim' } }) }
    if (name === 'finish_plot_suggestion') {
      settlements.push(values)
      failure = values.p_failure ?? null
    }
    return Promise.resolve({ data: true })
  } }
  const route = loadTS('src/app/api/suggest-plot/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => { now += setupMs; return { data: { user: { id: storyId } } } } },
      from: () => query,
    }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/prompts': { getPromptProvider: () => ({ getSuggestPlotPrompt: ending => ending }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ provider: 'opencode', model: {}, modelName: 'fixture' }) },
    '@/lib/ai-throttle': {
      AiThrottleTimeoutError: class extends Error {},
      throttledGenerateObject: async ({ abortSignal, prompt }) => {
        const timeoutMs = timeouts.get(abortSignal)
        calls.push(timeoutMs)
        return generate(calls.length, () => { now += timeoutMs }, prompt)
      },
    },
    '@/lib/app-error-log': {
      ...loadTS('src/lib/error-classify.ts'),
      logAppError: async row => { logs.push(row) },
    },
  })
  const run = (id = requestId, source = { segmentId }) => route.POST(new Request('https://fixture.test/api/suggest-plot', {
    method: 'POST', headers: { 'X-Request-Id': id }, body: JSON.stringify({ storyId, ...source }),
  }))
  return { run, calls, settlements, logs }
}

test('a full first suggestion timeout leaves enough time for a second model call', async t => {
  const fixture = suggestionRoute(t, (attempt, elapse) => {
    if (attempt === 1) {
      elapse()
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    }
    return { object: { suggestions: ['检查船上的登记册'] } }
  }, { setupMs: 8_000 })
  const response = await fixture.run()
  assert.equal(fixture.calls.length, 2)
  assert.ok(fixture.calls[1] >= 15_000)
  assert.ok(8_000 + fixture.calls[0] + fixture.calls[1] <= 65_000)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('X-Request-Id'), requestId)
  assert.deepEqual(await response.json(), { status: 'complete', suggestions: ['检查船上的登记册'] })
  assert.deepEqual(fixture.settlements.map(call => call.p_success), [true])
})

test('two suggestion timeouts preserve their error code and release the claim', async t => {
  const fixture = suggestionRoute(t, (_attempt, elapse) => {
    elapse()
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  })
  assert.deepEqual(await (await fixture.run()).json(), { status: 'failed', error: 'GENERATION_TIMEOUT', requestId })
  assert.equal(fixture.calls.length, 2)
  assert.deepEqual(fixture.settlements.map(call => call.p_success), [false])
  assert.equal(fixture.logs[0].errorCode, 'GENERATION_TIMEOUT')
  assert.equal(fixture.logs[0].details.attempts, 2)
})

test('invalid plot suggestions receive corrective instructions and polling returns the original failure', async t => {
  const prompts = []
  const fixture = suggestionRoute(t, (_attempt, _elapse, prompt) => {
    prompts.push(prompt)
    throw new NoObjectGeneratedError({ text: '{"suggestions":[42]}', finishReason: 'stop' })
  })
  const expected = { status: 'failed', error: 'PROVIDER_BAD_RESPONSE', requestId }
  assert.deepEqual(await (await fixture.run()).json(), expected)
  assert.notEqual(prompts[0], prompts[1])
  assert.match(prompts[1], /JSON object.*suggestions.*strings/i)
  const poll = await fixture.run('00000000-0000-4000-8000-000000000004')
  assert.equal(poll.status, 503)
  assert.equal(poll.headers.get('X-Request-Id'), requestId)
  assert.deepEqual(await poll.json(), expected)
  assert.equal(fixture.calls.length, 2)
})

test('a suggestion keeps the real timeout when preflight consumes the retry budget', async t => {
  const fixture = suggestionRoute(t, (_attempt, elapse) => {
    elapse()
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  }, { setupMs: 49_000 })
  const response = await fixture.run()
  assert.equal(response.status, 503)
  assert.equal((await response.json()).error, 'GENERATION_TIMEOUT')
  assert.deepEqual(fixture.calls, [16_000])
  assert.deepEqual(fixture.settlements.map(call => call.p_success), [false])
})

test('a repeatedly missing webpack chunk triggers one automatic reload and retains a manual reload', t => {
  const path = `/zh/stories/${storyId}`
  const state = new Map()
  const reports = []
  const effects = []
  const reload = t.mock.fn()
  const storage = {
    getItem: key => state.get(key) ?? null,
    setItem: (key, value) => state.set(key, value),
    removeItem: key => state.delete(key),
  }
  globalThis.window = { location: { pathname: path, reload }, sessionStorage: storage }
  globalThis.sessionStorage = storage
  t.after(() => { delete globalThis.window; delete globalThis.sessionStorage })
  const { default: boundary } = loadTS('src/app/global-error.tsx', {
    react: { useEffect: effect => effects.push(effect), useState: () => [null, () => {}] },
    '@/lib/client-error-report': { reportClientError: input => reports.push(input) },
  })
  const reset = t.mock.fn()
  const render = () => {
    const tree = boundary({ error: new Error('Loading chunk 3011 failed. (error: https://fixture.test/page-old.js)'), reset })
    effects.shift()()
    return tree
  }
  render()
  render()
  const tree = render()
  assert.equal(reload.mock.callCount(), 1)
  assert.ok(reports.some(report => report.errorCode === 'CHUNK_LOAD_FAILED' && report.details.autoReload === true))
  assert.ok(reports.some(report => report.errorCode === 'CHUNK_LOAD_FAILED' && report.details.autoReload === false))
  const actions = tree.props.children.props.children.props.children.at(-1)
  actions.props.children[0].props.onClick()
  assert.equal(reload.mock.callCount(), 2)
  assert.equal(reset.mock.callCount(), 0)
})

test('reading error telemetry keeps its incident reference and only same-origin asset stack frames', t => {
  const reports = []
  globalThis.window = { location: { origin: 'https://fixture.test', pathname: '/zh/stories/test' }, navigator: { onLine: false } }
  t.after(() => { delete globalThis.window })
  const { reportBoundaryError } = loadTS('src/lib/chunk-load-recovery.ts', {
    '@/lib/client-error-report': { reportClientError: input => reports.push(input) },
  })
  const error = new TypeError('network error')
  error.stack = 'TypeError: network error\n    at load (https://fixture.test/_next/static/chunks/reader.js?token=private:5:7)\n    at other (https://external.test/_next/static/foreign.js:1:2)'
  const id = reportBoundaryError(error, 'route_error_boundary')
  assert.match(id, /^[a-f0-9-]{36}$/)
  assert.equal(reportBoundaryError(error, 'route_error_boundary'), id)
  assert.equal(reports.length, 1)
  assert.equal(reports[0].requestId, id)
  assert.equal(reports[0].details.errorName, 'TypeError')
  assert.equal(reports[0].details.operation, 'network')
  assert.equal(reports[0].details.online, false)
  reportBoundaryError(new TypeError("Cannot read properties of undefined (reading 'private-text')"), 'route_error_boundary')
  assert.equal(reports[1].details.errorKind, 'missing_value')
  assert.doesNotMatch(JSON.stringify(reports[1]), /private-text/)
  assert.equal(reports[0].details.stackFrames, '/_next/static/chunks/reader.js:5:7')
})

test('chapter transport distinguishes dropped headers, dropped body, and EOF without finish', async t => {
  const { requestChapter } = loadTS('src/lib/chapter-generation-client.ts')
  const signal = new AbortController().signal
  const failure = new TypeError('network error')
  const delta = 'data: {"type":"text-delta","id":"fixture","delta":"已收到的正文。"}\n\n'
  const received = []
  const check = (phase, status) => error => {
    assert.equal(error.code, 'GENERATION_CONNECTION_INTERRUPTED')
    assert.equal(error.requestId, requestId)
    assert.equal(error.transport?.phase, phase)
    assert.ok(error.transport.timing.clientElapsedMs >= 0)
    if (phase === 'stream_read') assert.ok(Number.isFinite(error.transport.timing.lastHeartbeatAgoMs))
    else assert.equal(error.transport.timing.lastHeartbeatAgoMs, null)
    assert.equal(error.status, status)
    return true
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw failure })
  await assert.rejects(requestChapter({ requestId }, signal, text => received.push(text)), check('response_headers', undefined))

  let pulled = false
  fetch.mock.mockImplementation(async () => new Response(new ReadableStream({
    pull(controller) {
      if (pulled) return new Promise(resolve => setImmediate(() => { controller.error(failure); resolve() }))
      pulled = true
      controller.enqueue(new TextEncoder().encode('data: {"type":"data-keepalive","data":null,"transient":true}\n\n' + delta))
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } }))
  await assert.rejects(requestChapter({ requestId }, signal, text => received.push(text)), check('stream_read', 200))
  assert.deepEqual(received, ['已收到的正文。'])

  fetch.mock.mockImplementation(async () => new Response(delta, { headers: { 'Content-Type': 'text/event-stream' } }))
  await assert.rejects(requestChapter({ requestId }, signal, text => received.push(text)), check('stream_eof', 200))
})

test('foreground reconciliation releases a pending browser stream read immediately', async () => {
  const { readWithIdleTimeout } = loadTS('src/lib/chapter-generation-client.ts')
  const controller = new AbortController()
  const reason = new Error('The original generation has settled')
  let timedOut = false
  const reading = readWithIdleTimeout(() => new Promise(() => {}), 100, () => { timedOut = true }, controller.signal)
  controller.abort(reason)
  await assert.rejects(reading, error => error === reason)
  assert.equal(timedOut, false)
})

test('running checkpoints and settled prose are owner-only, monotonic, and expire after seven days', async t => {
  const { createWritingDb } = require('../scripts/writing/local-db.cjs')
  const { createSandbox, owner, storyId: ownedStory } = require('../scripts/writing/sandbox.cjs')
  const local = await createWritingDb()
  t.after(() => local.db.close())
  const sandbox = createSandbox({ premise: '港口的登记册。' })
  await local.seed(sandbox.story)
  const id = crypto.randomUUID()
  const reserve = id => local.admin.rpc('reserve_cancellable_generation', {
    p_request_id: id, p_story_id: ownedStory, p_user_id: owner, p_max_duration: 240,
  })
  const confirm = (id, output) => ({ p_request_id: id, p_output: output })
  const checkpoint = (id, output) => local.admin.rpc('checkpoint_generation_output', confirm(id, output))
  const settle = (id, reason, output) => local.admin.rpc('settle_cancellable_generation', {
    p_request_id: id, p_error_code: reason, p_output: output,
  })
  const read = (id, story = ownedStory) => local.client.rpc('read_story_generation_output', { p_story_id: story, p_request_id: id })
  const cancel = id => local.admin.rpc('request_generation_cancellation', {
    p_request_id: id, p_story_id: ownedStory, p_user_id: owner,
  })

  assert.equal((await reserve(id)).data, 'claimed')
  assert.equal((await local.client.rpc('confirm_generation_prose', confirm(id, '伪造正文'))).error?.code, '42501')
  assert.equal((await local.client.rpc('checkpoint_generation_output', confirm(id, '伪造正文'))).error?.code, '42501')
  assert.equal((await checkpoint(id, '还没有首段。')).data, false)
  assert.equal((await local.admin.rpc('confirm_generation_prose', confirm(id, '第一段。'))).data.confirmed, true)
  assert.deepEqual((await read(id)).data, { content: '第一段。', complete: false })
  assert.equal((await checkpoint(id, '第一段。离线后的第二段。')).data, true)
  assert.equal((await checkpoint(id, '第一段。离线后的第二段。')).data, false)
  assert.equal((await checkpoint(id, '第一段。')).data, false)
  assert.equal((await checkpoint(id, '这是一份更长但属于另一笔写作尝试的正文。')).data, false)
  assert.deepEqual((await read(id)).data, { content: '第一段。离线后的第二段。', complete: false })
  await local.db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [crypto.randomUUID()])
    const result = await tx.query('select public.read_story_generation_output($1, $2) as output', [ownedStory, id])
    assert.equal(result.rows[0].output, null)
  })
  assert.equal((await settle(id, 'finish:stop', '第一段。离线后的第二段。')).data.ledgerStatus, 'succeeded')
  assert.equal((await settle(id, 'timeout', '第一段。')).data.ledgerStatus, 'succeeded')
  assert.equal((await checkpoint(id, '第一段。离线后的第二段。迟到的第三段。')).data, false)
  assert.deepEqual((await read(id)).data, { content: '第一段。离线后的第二段。', complete: true })
  assert.deepEqual(await read(id, crypto.randomUUID()), { data: null, error: null })

  const partialId = crypto.randomUUID()
  assert.equal((await reserve(partialId)).data, 'claimed')
  assert.equal((await local.admin.rpc('confirm_generation_prose', confirm(partialId, '取消前的正文。'))).data.confirmed, true)
  assert.equal((await checkpoint(partialId, '取消前的正文。第二段也已保存。')).data, true)
  assert.equal((await cancel(partialId)).data.result, 'requested')
  assert.equal((await settle(partialId, 'GENERATION_CANCELLED')).data.ledgerStatus, 'succeeded')
  assert.deepEqual((await read(partialId)).data, { content: '取消前的正文。第二段也已保存。', complete: false })

  const emptyId = crypto.randomUUID()
  assert.equal((await reserve(emptyId)).data, 'claimed')
  assert.equal((await cancel(emptyId)).data.result, 'requested')
  assert.equal((await local.admin.rpc('confirm_generation_prose', confirm(emptyId, '取消后抵达的正文。'))).data.confirmed, false)
  assert.equal((await settle(emptyId, 'GENERATION_CANCELLED')).data.ledgerStatus, 'refunded')
  assert.deepEqual(await read(emptyId), { data: null, error: null })

  const crashedId = crypto.randomUUID()
  assert.equal((await reserve(crashedId)).data, 'claimed')
  assert.equal((await local.admin.rpc('confirm_generation_prose', confirm(crashedId, '已写出的首段。'))).data.confirmed, true)
  const savedBeforeCrash = '已写出的首段。进程中止前保存的第二段。'
  assert.equal((await checkpoint(crashedId, savedBeforeCrash)).data, true)
  assert.equal((await local.admin.rpc('settle_generation', {
    p_request_id: crashedId, p_had_output: true, p_error_code: 'stale_stream_reconciled',
  })).data, 'succeeded')
  assert.deepEqual((await read(crashedId)).data, { content: savedBeforeCrash, complete: false })

  await local.db.query("update public.generation_outputs set updated_at = now() - interval '8 days' where request_id=$1", [id])
  assert.deepEqual(await read(id), { data: null, error: null })
  await local.db.exec('select public.cleanup_generation_outputs()')
  assert.deepEqual((await local.db.query('select request_id from public.generation_outputs')).rows.map(row => row.request_id).sort(),
    [partialId, crashedId].sort())
})

test('draft inspiration uses the unsaved ending and never writes to a chapter cache', async t => {
  const fixture = suggestionRoute(t, (_, __, prompt) => {
    assert.match(prompt, /旧友拿出信封/)
    return { object: { suggestions: ['先看看邮戳'] } }
  })
  const draftTail = '旧友拿出信封'
  const response = await fixture.run(requestId, { draftTail })
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).suggestions, ['先看看邮戳'])
  assert.deepEqual(fixture.settlements, [])
  assert.equal((await fixture.run(requestId, { draftTail, segmentId })).status, 400)
})

test('admin incident list correlates final ledger and memory outcomes without changing the original error', async () => {
  const jobId = '00000000-0000-4000-8000-000000000099'
  const rows = [
    { source: 'memory_worker', story_id: storyId, details: { jobId } },
    { source: 'client:chapter_generation', story_id: storyId, request_id: requestId, error_code: 'GENERATION_CONNECTION_INTERRUPTED' },
    { source: 'client:chapter_generation', story_id: 'other', request_id: requestId },
  ]
  let excluded
  const admin = { from: table => ({
    select() { return this }, order() { return this }, limit() { return this },
    neq(key, value) { excluded = [key, value]; return this },
    data: rows,
    in: async (_, ids) => ({ data: table === 'memory_jobs'
      ? [{ id: ids[0], story_id: storyId, status: 'succeeded' }]
      : [{ id: ids[0], story_id: storyId, status: 'succeeded', error_code: 'finish:stop' }] }),
  }) }
  const { readRecentAppErrors } = loadTS('src/lib/read-generation-diagnostics.ts', {
    '@/lib/admin-auth': { isAdminUser: () => true },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
  })
  const result = await readRecentAppErrors({ id: 'admin' })
  assert.deepEqual(excluded, ['error_code', 'GENERATION_CANCELLED'])
  assert.deepEqual(result.rows.map(row => row.resolution), ['memoryRecovered', 'generationFinished', undefined])
  assert.equal(result.rows[1].error_code, 'GENERATION_CONNECTION_INTERRUPTED')
})
