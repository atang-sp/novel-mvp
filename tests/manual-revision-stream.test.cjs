const assert = require('node:assert/strict')
const { test } = require('node:test')

process.env.OPENCODE_GO_API_KEY = 'manual-revision-fixture'
process.env.MANUAL_REVISION_IDLE_MS = '500'

const { createHarness, createSandbox, storyId } = require('../scripts/writing/sandbox.cjs')
const originalText = '档案员核对凭证，将原件收进柜中。\n\n她把登记表放回了椅子上。'
const content = originalText.replace('椅子上', '值班桌上')
const revisionInstruction = '只把最后一句的“椅子上”改成“值班桌上”。'

function reply(signal, text, finishReason) {
  const event = (delta, reason) => 'data: ' + JSON.stringify({ id: 'revision', model: 'deepseek-v4.1-flash',
    choices: [{ index: 0, delta: { content: delta }, finish_reason: reason }] }) + '\n\n'
  const encoder = new TextEncoder()
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(event(text, null)))
      if (finishReason) {
        controller.enqueue(encoder.encode(event('', finishReason) + 'data: [DONE]\n\n'))
        controller.close()
      } else {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
      }
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
}

async function revise(transport, signal) {
  const sandbox = createSandbox({ premise: '档案馆交接场景。', previous: originalText })
  const captures = []
  const audit = []
  const from = sandbox.client.from
  sandbox.client.from = table => table === 'app_error_logs' ? {
    insert: async row => { audit.push(row); return { error: null } },
  } : from(table)
  const run = createHarness((url, init, capture) => {
    assert.equal(capture.body.stream, true, 'provider must stream progress through the actual model adapter')
    assert.match(capture.body.messages.at(-1).content, new RegExp(revisionInstruction))
    return transport(url, init, capture)
  })
  const response = await run('refine', sandbox, {
    scope: 'chapter', storyId, replacementSegmentId: sandbox.segments[0].id, sequence: 1,
    originalText, revisionInstruction, feedback: '无额外质检建议',
  }, { captures, signal, headers: { 'X-Refine-Keepalive': '1' } })
  const result = await response.json()
  assert.equal(sandbox.segments[0].content, originalText)
  return { result, captures, audit }
}

test('an author-directed chapter revision recovers once after partial model output stalls', async () => {
  let attempts = 0
  const { result, captures } = await revise((_url, { signal }) => ++attempts === 1
    ? reply(signal, '模型交回了半句。')
    : reply(signal, content, 'stop'))
  assert.deepEqual(result, { content })
  assert.equal(captures.length, 2)
  assert.equal(captures[0].errorCode, 'aborted')
})

test('a stalled provider returns a timeout without a preview', async () => {
  const { result, captures, audit } = await revise((_url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
  assert.equal(result.error, 'REFINE_TIMEOUT')
  assert.equal(result.content, undefined)
  assert.equal(captures.length, 2)
  assert.deepEqual(captures.map(call => call.body.thinking.type), ['enabled', 'disabled'])
  const timeouts = audit.filter(row => row.error_code === 'REFINE_TIMEOUT')
  assert.equal(timeouts.length, 1)
  assert.equal(timeouts[0].provider, 'opencode')
  assert.equal(timeouts[0].details.model, 'deepseek-v4.1-flash')
  assert.equal(timeouts[0].details.timeoutKind, 'waiting_for_model')
  assert.equal(timeouts[0].details.firstProgressMs, null)
  assert.equal(timeouts[0].details.attempt, 2)
})

test('a revision cut off by the model length limit never reaches review', async () => {
  const { result, captures } = await revise((_url, { signal }) => reply(signal, content, 'length'))
  assert.equal(result.error, 'REFINE_TRUNCATED')
  assert.equal(result.content, undefined)
  assert.equal(captures.length, 1)
})

test('a transient upstream HTTP failure gets a single retry', async () => {
  let attempts = 0
  const { result, captures } = await revise((_url, { signal }) => ++attempts === 1
    ? Response.json({ error: { message: 'Temporary upstream failure' } }, { status: 503 })
    : reply(signal, content, 'stop'))
  assert.deepEqual(result, { content })
  assert.deepEqual(captures.map(call => call.http), [503, 200])
})

test('stopping a revision aborts the provider call without starting a retry', async () => {
  const controller = new AbortController()
  let providerAborted = false
  const { result, captures } = await revise((_url, { signal }) => {
    const response = reply(signal, '正在修订。')
    signal.addEventListener('abort', () => { providerAborted = true }, { once: true })
    // Cancel after the fake provider attaches its listener, even on a busy runner.
    queueMicrotask(() => controller.abort())
    return response
  }, controller.signal)
  assert.equal(result.error, 'REFINE_CANCELLED')
  assert.equal(result.content, undefined)
  assert.equal(captures.length, 1)
  assert.equal(providerAborted, true)
})
