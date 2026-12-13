const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { chapterLengths, generationTarget, requestedLength, stageLengthTarget } = loadTS('src/lib/chapter-lengths.ts')

test('three length tiers produce distinct prose ranges and token budgets', () => {
  const initial = generationTarget('', 0, 'zh', 'initial')
  const standard = generationTarget('', 0, 'zh', 'standard')
  const short = generationTarget('', 0, 'zh', 'short')

  assert.equal(initial.range, '4000–5000 字')
  assert.equal(standard.range, '1200–2000 字')
  assert.equal(short.range, '600–900 字')
  assert.deepEqual([initial.tokens, standard.tokens, short.tokens], [12288, 6144, 2048])
  assert.equal(new Set([initial.tokens, standard.tokens, short.tokens]).size, 3)
  assert.equal(initial.useDefaultLength, true)
  assert.equal(standard.useDefaultLength, true)
  assert.equal(short.useDefaultLength, true)
})

test('an explicit direction length wins over the tier', () => {
  const shortTier = generationTarget('只写 300 字，慢慢谈', 0, 'zh', 'short')
  assert.equal(shortTier.range, '300 字')
  assert.equal(shortTier.useDefaultLength, false)

  const initialTier = generationTarget('写 800-1200 字', 0, 'zh', 'initial')
  assert.equal(initialTier.range, '800–1200 字')
  assert.equal(initialTier.useDefaultLength, false)
  assert.equal(initialTier.tokens, 3120)
})

test('requestedLength falls back to the supplied tier instead of initial', () => {
  assert.equal(requestedLength('', chapterLengths.short), chapterLengths.short)
  assert.equal(requestedLength('回到2020年', chapterLengths.standard), chapterLengths.standard)
  assert.deepEqual(requestedLength('写 300 字', chapterLengths.short), { min: 300, max: 300 })
})

test('short stage targets stay inside the 2048 token tier budget', () => {
  assert.ok(stageLengthTarget('short', 4, 0).tokens <= 2048)
  assert.equal(stageLengthTarget('short', 4, 0).range, '150–225')
  assert.equal(stageLengthTarget('short', 4, 1000).range, '80–120')
  assert.equal(stageLengthTarget('short', 4, 1000).tokens, 512)
})

test('near-limit continuation keeps the clamp instead of the full tier budget', () => {
  assert.deepEqual(generationTarget('', 48000, 'zh', 'initial'), {
    remaining: 2000,
    useDefaultLength: false,
    nearLimit: true,
    range: '1800 字',
    tokens: 4680,
  })
})
