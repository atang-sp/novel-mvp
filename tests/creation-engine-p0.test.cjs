const assert = require('node:assert/strict')
const { beforeEach, afterEach, test } = require('node:test')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { seedCase, generate, reviewGenerated, fixtureRun, promptOf } = require('../scripts/writing/creation-engine-p0-run.cjs')
const { oldPlan, replacement, due, redirect, brassFact, recall } = require('./fixtures/creation-engine-p0.cjs')

let database
const originalKey = process.env.OPENCODE_GO_API_KEY
beforeEach(async () => {
  process.env.OPENCODE_GO_API_KEY = 'creation-engine-p0-fixture'
  database = await createWritingDb()
})
afterEach(async () => {
  if (originalKey === undefined) delete process.env.OPENCODE_GO_API_KEY
  else process.env.OPENCODE_GO_API_KEY = originalKey
  await database?.db.close()
})

test('natural chapter remainder redirects the real planning, writing and ordinary save requests', async () => {
  await seedCase(database, redirect)
  const run = fixtureRun(redirect)
  const writing = await generate(run, database, redirect)
  assert.equal(writing.http, 200)
  const review = await reviewGenerated(run, database, redirect, writing, redirect.good)
  const writer = promptOf(writing.calls.find(call => call.step === 'write'))
  const reviewer = promptOf(review.calls.find(call => call.step === 'review'))
  assert.deepEqual({
    planned: writing.calls.some(call => call.step === 'plan'),
    writingOldBeat: writer.includes(oldPlan.beats[1]),
    reviewingOldBeat: reviewer.includes(oldPlan.beats[1]),
    writingNewBeat: writer.includes(replacement.beats[0]),
    reviewingNewBeat: reviewer.includes(JSON.stringify(replacement.beats[0])),
    writingCompleted: writer.includes(redirect.prefix.trim()),
    retainedPayoff: reviewer.includes(oldPlan.requiredPayoffs[0]),
    independentPromise: reviewer.includes(due.description),
    saved: review.actuallySaved,
  }, {
    planned: true, writingOldBeat: false, reviewingOldBeat: false, writingNewBeat: true, reviewingNewBeat: true,
    writingCompleted: true, retainedPayoff: true, independentPromise: true, saved: true,
  })
})

test('the actual ordinary save request receives the same early brass-key fact as generation', async () => {
  await seedCase(database, recall)
  const run = fixtureRun(recall)
  const writing = await generate(run, database, recall)
  assert.equal(writing.http, 200)
  const review = await reviewGenerated(run, database, recall, writing, recall.good)
  assert.deepEqual({
    generationFact: promptOf(writing.calls.find(call => call.step === 'write')).includes(brassFact),
    reviewFact: promptOf(review.calls.find(call => call.step === 'review')).includes(brassFact),
    receipt: review.receipt,
    persisted: review.stored?.content ?? null,
  }, { generationFact: true, reviewFact: true, receipt: true, persisted: recall.prefix + recall.good })
})
