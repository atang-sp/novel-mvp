const assert = require('node:assert/strict')
const { test } = require('node:test')

process.env.OPENCODE_GO_API_KEY = 'review-stream-fixture'
process.env.REVIEW_BUDGET_MS = '1800'
process.env.MIN_GENERATION_MS = '200'
process.env.REVIEW_STREAM_IDLE_MS = '300'

const { createHarness, createSandbox, storyId, draftId } = require('../scripts/writing/sandbox.cjs')
const chapter = '档案员核对了凭证，将签收单夹进登记册。'
const report = JSON.stringify({
  feedback: '交接过程清楚。',
  literaryScores: { prose: 85, continuity: 85, plotProgress: 85 },
  plotEvidence: { quote: chapter, resolvedPromises: [] },
  evaluations: [],
  paragraphComments: [],
})

function event(content, finishReason = null) {
  return 'data: ' + JSON.stringify({ id: 'review', model: 'deepseek-v4.1-flash', choices: [
    { index: 0, delta: { content }, finish_reason: finishReason },
  ] }) + '\n\n'
}

function stream(signal, chunks, { finish = true, pace = 0 } = {}) {
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      let timer
      const abort = () => {
        clearTimeout(timer)
        controller.error(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      let index = 0
      function push() {
        controller.enqueue(encoder.encode(event(chunks[index++])))
        if (index < chunks.length) timer = setTimeout(push, pace)
        else if (finish) {
          signal.removeEventListener('abort', abort)
          controller.enqueue(encoder.encode(event('', 'stop') + 'data: [DONE]\n\n'))
          controller.close()
        }
      }
      push()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

const cases = {
  'wait for HTTP headers': signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }),
  'stall after emitting part of the JSON': signal => stream(signal, ['{"feedback":'], { finish: false }),
}

async function review(transport, options) {
  const sandbox = createSandbox({ premise: '', settings: { creationMode: 'advanced' } })
  const captures = []
  const run = createHarness(transport)
  const response = await run('evaluate', sandbox, { purpose: 'save', storyId, draftId, sequence: 1, text: chapter },
    { captures, ...options })
  return { result: await response.json(), captures, receipts: sandbox.receipts }
}

for (const [label, stalled] of Object.entries(cases)) {
  test('a chapter review recovers when the first attempt must ' + label, async () => {
    let attempts = 0
    const { result, captures, receipts } = await review((_url, { signal }) =>
      ++attempts === 1 ? stalled(signal) : stream(signal, [report]))
    assert.equal(result.errorCode, undefined)
    assert.equal(result.saveReviewReady, true)
    assert.equal(captures.length, 2)
    assert.equal(captures[0].errorCode, 'aborted')
    assert.equal(receipts.length, 1)
    assert.equal(receipts[0].p_decision, 'passed')
  })
}

test('continuously progressing reports can take longer than the idle limit', async () => {
  const chunks = report.match(/.{1,15}/gu)
  const { result, captures } = await review((_url, { signal }) => stream(signal, chunks, { pace: 40 }))
  assert.equal(result.saveReviewReady, true)
  assert.equal(captures.length, 1)
  assert.ok(captures[0].totalMs > Number(process.env.REVIEW_STREAM_IDLE_MS))
})

test('a stalled stream is retried at most once and never signs a partial report', async () => {
  const { result, captures, receipts } = await review((_url, { signal }) =>
    stream(signal, [report], { finish: false }))
  assert.equal(result.errorCode, 'REVIEW_TIMEOUT')
  assert.equal(result.reviewStatus, 'incomplete')
  assert.equal(result.saveReviewReady, undefined)
  assert.equal(captures.length, 2)
  assert.equal(receipts.length, 0)
})

test('a disconnected author does not start another model call', async () => {
  const client = new AbortController()
  const { captures, receipts } = await review((_url, { signal }) => {
    setTimeout(() => client.abort(), 25)
    return stream(signal, ['{"feedback":'], { finish: false })
  }, { signal: client.signal })
  assert.equal(captures.length, 1)
  assert.equal(receipts.length, 0)
})

test('a transient upstream HTTP failure can recover within the same review', async () => {
  let attempts = 0
  const { result, captures } = await review((_url, { signal }) => ++attempts === 1
    ? Response.json({ error: { message: 'upstream unavailable' } }, { status: 503 })
    : stream(signal, [report]))
  assert.equal(result.saveReviewReady, true)
  assert.deepEqual(captures.map(call => call.http), [503, 200])
})

test('a save review recovers non-verbatim quotes and malformed extraction JSON before signing', async t => {
  for (const [label, malformed] of [['retry only the non-verbatim quote’s source', false], ['retry an unreadable extraction batch', true]]) {
    await t.test(label, () => reviewAfterExtractionFailure(malformed))
  }
})

async function reviewAfterExtractionFailure(malformed) {
  const sandbox = createSandbox({ premise: '这是一座档案馆。', settings: { creationMode: 'advanced' } })
  const calls = []
  const run = createHarness((_url, { signal }, capture) => {
    if (capture.body.stream) return stream(signal, [JSON.stringify({ ...JSON.parse(report), unlistedRequirements: [] })])
    const sources = JSON.parse(capture.body.messages.at(-1).content)
    calls.push(sources)
    const output = sources.map((source, index) => ({ version: source.version,
      requirements: calls.length === 1 && index === 1 ? [{ quote: '篡改过的引用。' }] : [],
    }))
    return Response.json({ id: 'extraction', model: 'deepseek-v4.1-flash', choices: [{ index: 0,
      message: { role: 'assistant', content: malformed && calls.length === 1 ? '{"sources":[' : JSON.stringify({ sources: output }) }, finish_reason: 'stop',
    }] })
  })
  const response = await run('evaluate', sandbox, {
    purpose: 'save', storyId, draftId, sequence: 1, text: chapter, instruction: '语气可以自然些。',
  }, { captures: [] })
  const result = await response.json()
  assert.equal(result.saveReviewReady, true)
  assert.equal(sandbox.receipts[0]?.p_decision, 'passed')
  assert.equal(calls[0].length, 2)
  assert.deepEqual(calls[1], malformed ? calls[0] : [calls[0][1]])
}
