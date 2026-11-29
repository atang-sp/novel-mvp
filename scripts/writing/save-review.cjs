const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { parseArgs } = require('node:util')
const samples = require('../../tests/fixtures/writing-cases.cjs')
const diagnostics = require('../../tests/fixtures/save-review-cases.cjs')
const { applicationRoot, applicationCommit, artifactDir, cleanApplication, sourceHash, writeJson } = require('./artifacts.cjs')
const { hash, schedule } = require('./calibration.cjs')
const { createHarness } = require('./sandbox.cjs')
const { createWritingDb } = require('./local-db.cjs')
const { frozenSave, model, reviewBudgetMs } = require('./save-review-run.cjs')

const baseline = '6d4feac56dfce0e4a17bf774d805c4620f08a5ab'
const priority = ['recall-3', 'recall-4', 'recall-5', 'recall-2']
const samplesById = new Map([...samples, ...diagnostics].map(sample => [sample.id, sample]))
const fixtureJobs = schedule(samples, 3).filter(job => job.task === 'review').map(({ arms, ...job }) => job)
fixtureJobs.sort((a, b) => (priority.indexOf(a.sample) + 5) % 5 - (priority.indexOf(b.sample) + 5) % 5)
const diagnosticJobs = [
  ['diagnostic-two-jars', 'bad'], ['diagnostic-two-jars', 'good'], ['diagnostic-two-jars', 'changed'],
  ['diagnostic-latch', 'good'],
].map(([sample, version]) => ({ id: `${sample}/1/review/${version}`, sample, round: 1, task: 'review', version }))
const { values: options } = parseArgs({ options: {
  arm: { type: 'string' }, report: { type: 'boolean' }, parallel: { type: 'string', default: '4' },
  only: { type: 'string' },
} })
const parallel = Number(options.parallel)
assert(Number.isInteger(parallel) && parallel > 0 && parallel <= 8, 'Use --parallel 1 through 8')
const output = artifactDir('save-review-v1.7.42-off')
const protocol = { version: 1, baseline, mode: 'off', model, parallel, reviewBudgetMs,
  corpusHash: hash(JSON.stringify(samples)), diagnosticHash: hash(JSON.stringify(diagnostics)) }
const checkpoints = ['baseline', 'candidate'].map(arm => path.join(output, `${arm}.checkpoint.json`))
const stopStatuses = new Set(['authentication', 'quota', 'rate-limit'])

function readCheckpoint(file) {
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(saved.protocol, protocol, 'Checkpoint uses a different corpus, budget, model or concurrency')
  return saved
}

function ratio(numerator, denominator) {
  return { numerator, denominator, rate: denominator ? numerator / denominator : null }
}

function percentile95(rows) {
  const timings = rows.map(row => row.reviewMs).filter(Number.isFinite).sort((a, b) => a - b)
  return { value: timings[Math.ceil(timings.length * 0.95) - 1] ?? null, denominator: timings.length }
}

function modeVerified(row) {
  return row && ((row.reviewMode === 'ok' && row.actualModels.length === 1 && row.actualModels[0] === model) ||
    (row.reviewMode === 'no-model-call' && row.review.errorCode === 'DETERMINISTIC_BLOCKED'))
}

function metrics(rows) {
  const valid = rows.filter(row => row.status === 'complete' && modeVerified(row))
  const bad = valid.filter(row => row.version === 'bad')
  const good = valid.filter(row => row.version === 'good')
  const allGood = rows.filter(row => row.version === 'good')
  const passed = row => row.receipt && row.actuallySaved
  return { attempts: rows.length, falseAllow: ratio(bad.filter(passed).length, bad.length),
    falseBlock: ratio(good.filter(row => !passed(row)).length, good.length),
    compliantActualPass: ratio(allGood.filter(row => valid.includes(row) && passed(row)).length, allGood.length),
    incomplete: ratio(rows.length - valid.length, rows.length),
    reviewP95Ms: percentile95(valid), attemptP95Ms: percentile95(rows),
    callCount: rows.reduce((total, row) => total + row.modelCalls, 0),
    callDistribution: Object.fromEntries(Object.entries(Object.groupBy(rows, row => row.modelCalls)).map(([key, group]) => [key, group.length])),
    commitErrors: Object.fromEntries(Object.entries(Object.groupBy(rows.filter(row => row.commit?.error), row => row.commit.error))
      .map(([key, group]) => [key, group.length])),
  }
}

function writeReport() {
  const metadata = checkpoints.map(file => fs.existsSync(file) ? readCheckpoint(file) : undefined)
  const attempt = (checkpoint, job) => checkpoint?.rows[job.id]
  const pairs = jobs => jobs.map(job => ({ ...job, baseline: attempt(metadata[0], job), candidate: attempt(metadata[1], job) }))
  const evidence = pairs(fixtureJobs)
  const grouped = Object.groupBy(evidence, row => row.sample)
  const summarize = rows => Object.fromEntries(['baseline', 'candidate'].map(arm => [arm, metrics(rows.flatMap(row => row[arm] ?? []))]))
  const aggregate = summarize(evidence)
  const base = aggregate.baseline
  const candidate = aggregate.candidate
  const coverage = ratio(evidence.filter(pair => pair.baseline && pair.candidate &&
    !stopStatuses.has(pair.baseline.status) && !stopStatuses.has(pair.candidate.status)).length, evidence.length)
  const verifiedModeCoverage = ratio(evidence.filter(pair => modeVerified(pair.baseline) && modeVerified(pair.candidate)).length, evidence.length)
  const reviewP95DeltaMs = base.reviewP95Ms.value !== null && candidate.reviewP95Ms.value !== null
    ? candidate.reviewP95Ms.value - base.reviewP95Ms.value : null
  const attemptP95DeltaMs = base.attemptP95Ms.value !== null && candidate.attemptP95Ms.value !== null
    ? candidate.attemptP95Ms.value - base.attemptP95Ms.value : null
  const rates = [base, candidate].flatMap(result => ['falseAllow', 'falseBlock', 'compliantActualPass'].map(key => result[key].rate))
  const passed = coverage.rate === 1 && verifiedModeCoverage.rate === 1 && rates.every(rate => rate !== null) && candidate.falseAllow.rate < base.falseAllow.rate &&
    candidate.falseBlock.rate <= base.falseBlock.rate && candidate.compliantActualPass.rate >= base.compliantActualPass.rate &&
    candidate.attemptP95Ms.value < reviewBudgetMs
  const report = { protocol, commits: metadata.map(checkpoint => checkpoint?.application ?? null), checkpoints, coverage, verifiedModeCoverage,
    aggregate, reviewP95DeltaMs, attemptP95DeltaMs, acceptance: coverage.rate === 1 ? (passed ? 'passed' : 'failed') : 'pending',
    perSample: Object.fromEntries(Object.entries(grouped).map(([sample, rows]) => [sample, summarize(rows)])),
    evidence, diagnostics: pairs(diagnosticJobs), interrupted: metadata.map(checkpoint => checkpoint?.interrupted ?? []) }
  writeJson(path.join(output, 'report.json'), report)
  console.log(JSON.stringify({ coverage, verifiedModeCoverage, aggregate, reviewP95DeltaMs, attemptP95DeltaMs, acceptance: report.acceptance, output }, null, 2))
}

async function main() {
  if (options.report) return writeReport()
  const arm = options.arm
  assert(['baseline', 'candidate'].includes(arm), 'Select --arm baseline, --arm candidate, or --report')
  assert(cleanApplication(), 'Run the comparison against committed application sources')
  const commit = applicationCommit()
  if (arm === 'baseline') assert.equal(commit, baseline)
  else {
    assert.notEqual(commit, baseline)
    execFileSync('git', ['merge-base', '--is-ancestor', baseline, commit], { cwd: applicationRoot })
  }
  assert(process.env.OPENCODE_GO_API_KEY?.trim(), 'Set OPENCODE_GO_API_KEY for the real model run')
  process.env.REVIEW_BUDGET_MS = String(reviewBudgetMs)
  process.env.MIN_GENERATION_MS = '45000'
  const requested = options.only?.split(',')
  assert(!requested || requested.every(id => samplesById.has(id)), 'Unknown sample in --only')
  const jobs = [...fixtureJobs, ...diagnosticJobs].filter(job => !requested || requested.includes(job.sample))
  const application = { arm, commit, sourceHash: sourceHash() }
  const file = checkpoints[arm === 'baseline' ? 0 : 1]
  const lockPath = path.join(output, 'live.lock')
  const lock = fs.openSync(lockPath, 'wx', 0o600)
  fs.writeFileSync(lock, String(process.pid))
  let stopped = false
  process.once('SIGINT', () => { stopped = true })
  process.once('SIGTERM', () => { stopped = true })
  try {
    const checkpoint = fs.existsSync(file) ? readCheckpoint(file) : { protocol, application, rows: {}, interrupted: [] }
    assert.deepEqual(checkpoint.application, application, 'Checkpoint belongs to another application commit')
    const pending = jobs.filter(job => !checkpoint.rows[job.id] || stopStatuses.has(checkpoint.rows[job.id].status))
    const run = createHarness(fetch)
    await Promise.allSettled(Array.from({ length: Math.min(parallel, pending.length) }, async () => {
      const database = await createWritingDb()
      try {
        while (!stopped && pending.length) {
          const job = pending.shift()
          const previous = checkpoint.rows[job.id]
          if (previous) checkpoint.interrupted.push(previous)
          const row = await frozenSave(run, database, samplesById.get(job.sample), job.version)
          checkpoint.rows[job.id] = { ...job, ...row }
          writeJson(file, checkpoint)
          console.log(`[${arm}] ${job.id} ${row.status} receipt=${row.receipt} saved=${row.actuallySaved} calls=${row.modelCalls} elapsed=${Math.round(row.reviewMs)}ms`)
          if (stopStatuses.has(row.status)) stopped = true
        }
      } catch (error) {
        stopped = true
        throw error
      } finally { await database.db.close() }
    })).then(outcomes => {
      const failed = outcomes.find(outcome => outcome.status === 'rejected')
      if (failed) throw failed.reason
    })
    if (stopped) process.exitCode = 1
  } finally {
    fs.closeSync(lock)
    fs.unlinkSync(lockPath)
    writeReport()
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
