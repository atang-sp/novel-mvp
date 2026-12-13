// Read only the synthetic --live run. Keep prompts, prose and credentials out of reports.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

function read(folder) {
  const root = path.resolve(__dirname, '../../.test-artifacts/writing', folder)
  return fs.readdirSync(root).filter(name => name.endsWith('.json')).map(name =>
    JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')))
}

const lengths = read('flow-length')
const repairs = read('flow-repair')
const calls = rows => rows.flatMap(row => row.captures.filter(call => !call.replayed))
function usage(rows) {
  const sent = calls(rows)
  const sum = key => sent.reduce((total, call) => total + (call[key] ?? 0), 0)
  return { calls: sent.length, finished: sent.filter(call => call.finishReason === 'stop').length,
    unknownUsage: sent.filter(call => call.inputTokens == null || call.outputTokens == null).length,
    input: sum('inputTokens'), output: sum('outputTokens') }
}
function p95(times) {
  return times.sort((a,b) => a-b)[Math.ceil(times.length * .95) - 1]
}

for (const arm of new Set(lengths.map(row => row.summary.arm))) {
  const rows = lengths.filter(row => row.summary.arm === arm)
  const characters = rows.map(({summary}) => summary.finished ? summary.chars : null)
  console.log(arm, { ...usage(rows), characters, target: characters.filter(n => n >= 4000 && n <= 5000).length,
    operations: rows.length, p95ms: p95(rows.map(row => row.summary.elapsedMs)) })
}
for (const arm of new Set(repairs.map(row => row.summary.arm))) {
  const group = repairs.filter(row => row.summary.arm === arm)
  for (const stage of new Set(group.map(row => row.summary.stage))) {
    const rows = group.filter(row => row.summary.stage === stage)
    // A manually retried connection failure is part of the same author's wait.
    const times = new Map()
    for (const {summary, result, input} of rows) {
      times.set(summary.id, (times.get(summary.id) || 0) + summary.elapsedMs)
      if (stage === 'repair' && result.old) {
        assert.equal(input.originalText.slice(result.start, result.end), result.old)
        assert.notEqual(result.old.trim(), result.replacement.trim())
        const candidate = input.originalText.slice(0, result.start) + result.replacement + input.originalText.slice(result.end)
        const recheck = group.find(row => row.summary.stage === 'recheck' && row.summary.id === summary.id)
        assert.equal(recheck?.input.text, candidate, 'recheck must contain the exact patch and original surroundings')
      }
    }
    console.log(arm, stage, { ...usage(rows), attempts: rows.length, operations: times.size,
      receipts: rows.filter(row => row.summary.receipt).length,
      errors: rows.flatMap(row => row.summary.error || []),
      p95ms: rows.some(row => row.captures.some(call => call.replayed)) ? 'replay' : p95([...times.values()]) })
  }
}
console.log('generation', usage(lengths))
console.log('checks and patches', usage(repairs))
