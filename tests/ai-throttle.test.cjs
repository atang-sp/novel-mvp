const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

test('a canceled queued generation releases its place so another request can proceed', { timeout: 3000 }, async () => {
  const previous = process.env.AI_MAX_CONCURRENT
  process.env.AI_MAX_CONCURRENT = '1'
  const { acquireAiSlot, aiThrottleQueueDepth } = loadTS('src/lib/ai-throttle.ts')
  if (previous === undefined) delete process.env.AI_MAX_CONCURRENT
  else process.env.AI_MAX_CONCURRENT = previous

  const release = await acquireAiSlot()
  const abort = new AbortController()
  const canceled = assert.rejects(acquireAiSlot(1000, abort.signal), { name: 'AbortError' })
  const next = acquireAiSlot(1000)
  assert.equal(aiThrottleQueueDepth(), 2)
  abort.abort()
  await canceled
  assert.equal(aiThrottleQueueDepth(), 1)
  release()
  const releaseNext = await next
  releaseNext()
  assert.equal(aiThrottleQueueDepth(), 0)
})
