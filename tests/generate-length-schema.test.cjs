const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const requestId = '00000000-0000-4000-8000-000000000001'
const storyId = '00000000-0000-4000-8000-000000000002'

const route = loadTS('src/lib/generate-request-schema.ts')

const base = { requestId, storyId, instruction: '写一章', sequence: 1 }

test('/api/generate accepts every length tier without rewriting it', () => {
  for (const tier of ['initial', 'serial', 'standard', 'short']) {
    assert.equal(route.requestSchema.parse({ ...base, length: tier }).length, tier)
  }
})

test('/api/generate defaults to initial only when length is omitted', () => {
  assert.equal(route.requestSchema.parse(base).length, 'initial')
  assert.equal(route.requestSchema.safeParse({ ...base, length: 'long' }).success, false)
})
