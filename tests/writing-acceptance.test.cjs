const { test } = require('node:test')
const assert = require('node:assert/strict')
const samples = require('./fixtures/writing-cases.cjs')
const { checks, schedule, decide } = require('../scripts/writing/calibration.cjs')

test('the frozen corpus has the agreed distribution and opposing prose labels', () => {
  const groups = Object.groupBy(samples, sample => sample.group)
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([group, rows]) => [group, rows.length])),
    { multi: 5, negative: 4, ending: 4, through: 5, recall: 6 })
  assert.equal(new Set(samples.map(sample => sample.id)).size, 24)
  assert.deepEqual(Object.values(Object.groupBy(groups.recall, sample => sample.kind)).map(items => items.length), [2, 2, 2])
  for (const [group, rows] of Object.entries(groups)) assert.equal(rows.filter(row => row.revision).length, group === 'recall' ? 0 : 1)
  for (const row of samples) {
    assert.equal(checks(row, row.prefix + row.good).passed, true, row.id)
    if (row.checks) assert.equal(checks(row, row.prefix + row.bad).passed, false, row.id)
    assert.equal(checks(row, row.good).passed, false, row.id)
  }
})

test('three rounds pair the same operations and alternate the starting arm per sample and operation', () => {
  const jobs = schedule(samples, 3)
  assert.equal(jobs.length, (24 * 3 + 4) * 3)
  for (const group of Object.values(Object.groupBy(jobs, job => [job.sample, job.task, job.version].join('/')))) {
    assert.equal(group[0].arms[0], group[2].arms[0])
    assert.notEqual(group[0].arms[0], group[1].arms[0])
  }
  assert.equal(jobs.filter(job => job.task === 'review' && job.version === 'bad').length, 72)
})

test('adoption requires confirmed, reproducible benefits, unchanged bad outcomes and latency within budget', () => {
  const rows = Array.from({ length: 3 }, (_, i) => ['one', 'two'].map(sample => ({
    sample, round: i + 1, off: { status: 'ok', adhered: false, totalMs: 10, firstMs: 5 },
    low: { status: 'ok', adhered: i > 0, totalMs: 12, firstMs: 6 },
  }))).flat()
  assert.equal(decide(rows, 'write').enable, true)
  assert.equal(decide(rows.map((row, i) => i ? row : { ...row, low: { status: 'mode-undetermined' } }), 'write').enable, false)
  assert.equal(decide(rows.map(row => ({ ...row, low: { ...row.low, firstMs: 7 } })), 'write').enable, false)
})

test('a verbatim final sentence has its own boundary and an explicit ending revision preserves the original', () => {
  const example = samples.find(sample => sample.id === 'ending-1')
  assert.equal(checks(example, example.prefix + '她说' + example.checks.end).passed, false)
  assert.equal(checks(example, example.prefix + '她回头。' + example.checks.end, 'refine').passed, false)
  assert.equal(checks(example, example.prefix + example.good, 'refine').passed, true)
})
