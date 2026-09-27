const { test } = require('node:test')
const assert = require('node:assert/strict')
const { listChapterDirectory } = require('./load-ts.cjs')('src/lib/chapter-pages.ts')

test('chapter directory bounds initial metadata and supports cursor windows', async () => {
  const all = Array.from({ length: 1201 }, (_, index) => ({ id: `chapter-${index + 1}`, sequence: index + 1, title: null }))
  const calls = []
  const client = { from: () => {
    let after = 0, before = Infinity, ascending = true
    const query = { select: () => query, eq: () => query, gt: (_, value) => { after = value; return query }, lt: (_, value) => { before = value; return query }, order: (_, options) => { ascending = options.ascending; return query },
      limit: async count => { calls.push([after, before, count]); const matching = all.filter(item => item.sequence > after && item.sequence < before); return { data: (ascending ? matching : matching.reverse()).slice(0, count), error: null } } }
    return query
  } }
  const directory = await listChapterDirectory(client, 'story-id')
  assert.equal(directory.length, 200)
  assert.equal(directory.at(-1).sequence, 200)
  const latest = await listChapterDirectory(client, 'story-id', { before: 1202 })
  assert.equal(latest.length, 200)
  assert.equal(latest[0].sequence, 1002)
  assert.equal(latest.at(-1).sequence, 1201)
  const middle = await listChapterDirectory(client, 'story-id', { after: 900 })
  assert.equal(middle[0].sequence, 901)
  assert.equal(middle.at(-1).sequence, 1100)
  assert.deepEqual(calls, [[0, Infinity, 200], [0, 1202, 200], [900, Infinity, 200]])
})
