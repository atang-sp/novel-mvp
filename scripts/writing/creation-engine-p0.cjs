const assert = require('node:assert/strict')
const path = require('node:path')
const { redirect, recall } = require('../../tests/fixtures/creation-engine-p0.cjs')
const { createWritingDb } = require('./local-db.cjs')
const { createHarness } = require('./sandbox.cjs')
const { seedCase, generate, reviewGenerated } = require('./creation-engine-p0-run.cjs')
const { applicationCommit, artifactDir, sourceHash, writeJson } = require('./artifacts.cjs')

async function main() {
  const arm = process.argv[2]
  assert(['baseline', 'candidate'].includes(arm), 'Supply baseline or candidate')
  assert(process.env.OPENCODE_GO_API_KEY, 'Missing isolated model credential')
  const commit = applicationCommit()
  if (arm === 'baseline') assert.equal(commit.slice(0, 7), 'ebc8e8b')
  const output = path.join(artifactDir(process.env.WRITING_P0_ARTIFACTS || 'creation-engine-p0-live'), arm + '.json')
  const report = { arm, commit, sourceHash: sourceHash(), reasoning: 'off', rows: [] }
  const jobs = [redirect, recall].flatMap(sample => ['bad', 'good'].map(variant => ({ sample, variant })))
  for (const { sample, variant } of jobs) {
    assert.equal(sourceHash(), report.sourceHash, 'The application source changed during the comparison')
    console.log(arm, sample.id, variant, 'start')
    const database = await createWritingDb()
    const run = createHarness(async (url, init, row) => {
      assert.equal(row.body.model, 'deepseek-v4.1-flash')
      row.body.thinking = { type: 'disabled' }
      row.body.reasoning_effort = 'none'
      return fetch(url, { ...init, body: JSON.stringify(row.body) })
    })
    try {
      await seedCase(database, sample)
      const writing = await generate(run, database, sample)
      const row = { sample: sample.id, variant, writing }
      report.rows.push(row)
      writeJson(output, report)
      if (writing.calls.some(call => [401, 402, 403, 429].includes(call.http))) {
        console.error(arm, sample.id, writing.calls.map(call => [call.step, call.http, call.errorCode]))
        process.exitCode = 1
        break
      }
      if (writing.calls.some(call => call.step === 'write' && call.finishReason === 'stop')) {
        row.save = await reviewGenerated(run, database, sample, writing, sample[variant])
      }
      writeJson(output, report)
      console.log(arm, sample.id, variant, writing.http, row.save?.reviewStatus, row.save?.actuallySaved)
    } finally {
      await database.db.close()
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
