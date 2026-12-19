const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { createStreamSmoother } = loadTS('src/lib/use-smoothed-stream.ts')

test('createStreamSmoother preserves existing draft, never drops characters, and keeps surrogate pairs intact', () => {
  const smoother = createStreamSmoother({ baseCharsPerSec: 60, catchupWindowMs: 400 })
  const initial = '已有段落。'
  assert.equal(smoother.update(initial, false), initial)

  const added = '新段落🌱开始落笔，' + '文字流畅推进。'.repeat(6)
  const target = initial + added
  const first = smoother.update(target, true)
  assert.ok(first.startsWith(initial))
  assert.ok(first.length > initial.length && first.length < target.length)

  let t = 0
  let previous = first
  while (smoother.hasPending() && t < 5000) {
    t += 16
    const next = smoother.tick(t)
    assert.ok(next.startsWith(previous), 'output must grow monotonically')
    assert.ok(target.startsWith(next), 'output must be an exact prefix of target')
    // Ensure we never emit a lone high surrogate at the end.
    const lastCode = next.charCodeAt(next.length - 1)
    assert.ok(!(lastCode >= 0xd800 && lastCode <= 0xdbff), 'must not split surrogate pair')
    previous = next
  }
  assert.equal(previous, target)
  assert.equal(smoother.hasPending(), false)
})

test('createStreamSmoother accelerates when backlog is large', () => {
  const small = createStreamSmoother({ baseCharsPerSec: 50, catchupWindowMs: 400 })
  const large = createStreamSmoother({ baseCharsPerSec: 50, catchupWindowMs: 400 })
  small.update('', false)
  large.update('', false)

  small.update('一二三四五六七八九十', true)
  large.update('字'.repeat(200), true)

  const smallStep = small.tick(100).length
  const largeStep = large.tick(100).length
  assert.ok(largeStep > smallStep * 3, `expected large backlog to accelerate (${largeStep} vs ${smallStep})`)
})

test('createStreamSmoother flushes immediately on finish/stop/error or bypass (reduced-motion / hidden tab)', () => {
  const target = '已经到达的完整长文本。'.repeat(12)

  // Inactive flush (stream stop / finish / error)
  const s1 = createStreamSmoother()
  s1.update('', false)
  assert.ok(s1.update(target, true).length < target.length)
  assert.equal(s1.update(target, false), target)
  assert.equal(s1.hasPending(), false)

  // Bypass flush (prefers-reduced-motion or hidden tab)
  const s2 = createStreamSmoother()
  s2.update('', false)
  assert.ok(s2.update(target, true).length < target.length)
  assert.equal(s2.update(target, true, true), target)
  assert.equal(s2.hasPending(), false)
})
