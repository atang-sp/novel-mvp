const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { parseArgs } = require('node:util')
const { performance } = require('node:perf_hooks')
const samples = require('../../tests/fixtures/writing-cases.cjs')
const { decide, checks, hash, schedule } = require('./calibration.cjs')
const { applicationCommit, applicationRoot, cleanApplication, artifactDir, baseline, revision, sourceHash, writeJson } = require('./artifacts.cjs')
const { asChapter, createHarness, createSandbox, draftId, storyId, owner } = require('./sandbox.cjs')
const load = require(path.join(applicationRoot, 'tests/load-ts.cjs'))
const { resolveChapterInstructions } = load('src/lib/resolve-chapter-instructions.ts')
const { requirementChecklistVersion } = load('src/lib/author-requirements.ts')
const { status } = require('./provider.cjs')

const { values: options } = parseArgs({ options: {
  probe: { type: 'boolean' }, 'retry-probe': { type: 'boolean' }, live: { type: 'boolean' }, report: { type: 'boolean' },
  parallel: { type: 'string', default: '1' },
} })
const parallel = Number(options.parallel)
assert(Number.isInteger(parallel) && parallel > 0 && parallel <= 8, 'Use --parallel 1 through 8')
assert(cleanApplication(), 'A/B requires unmodified application sources')
execFileSync('git', ['diff', '--exit-code', '--quiet', baseline, '--', 'src', 'package-lock.json'], { cwd: applicationRoot })
const checkoutCommit = applicationCommit()
const model = 'deepseek-v4.1-flash'
const sampleHash = hash(JSON.stringify(samples))
const probes = schedule(samples.filter(sample => ['negative-1', 'ending-1'].includes(sample.id)), 1)
  .filter(job => job.task === 'write').map((job, index) => ({ ...job, arms: index ? ['low', 'off'] : ['off', 'low'] }))
const jobs = options.probe ? probes : schedule(samples, 3)
const output = artifactDir(options.probe ? 'ab-probe' : 'ab')
const file = path.join(output, 'checkpoint.json')
const experiment = { baseline, sourceHash: sourceHash(), sampleHash, model, protocol: 1 }
const checkpoint = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { experiment, rows: {}, interrupted: [] }
assert.deepEqual(checkpoint.experiment, experiment, 'Checkpoint belongs to different application inputs or fixture data')
const sampleById = new Map(samples.map(sample => [sample.id, sample]))
const retryable = new Set(['authentication', 'quota'])
const ids = Array.from({ length: 8 }, (_, i) => `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`)

function context(sample, editedText) {
  const snapshot = (requestId, text, start) => ({ request_id: requestId, story_id: storyId, draft_id: draftId, sequence: 1,
    mode: 'continuation', author_instruction: '', chapter_instruction: '', supplemental_instruction: text,
    is_default: false, history_incomplete: false, scope_start: start })
  const snapshotList = []
  const through = []
  const ranges = {}
  const paragraphs = sample.prefix.trimEnd().split('\n\n')
  for (const [i, entry] of (sample.history ?? []).entries()) {
    const start = entry.paragraph === 1 ? 0 : paragraphs[0].length + 2
    const end = entry.through ? editedText?.length ?? sample.prefix.trimEnd().length : start + paragraphs[entry.paragraph - 1].length
    if (entry.through) through.push(ids[i])
    ranges[ids[i]] = { start, end }
    snapshotList.push(snapshot(ids[i], entry.text, start))
  }
  if (editedText) {
    ranges[ids[3]] = { start: sample.prefix.length, end: editedText.length }
    snapshotList.push(snapshot(ids[3], sample.instruction, sample.prefix.length))
  }
  const instructionState = { ranges, continuationThroughEnd: through }
  const common = { storyId, draftId, sequence: 1, promptRequestIds: snapshotList.map(row => row.request_id), instructionState }
  const sandbox = createSandbox({ premise: sample.premise, snapshots: snapshotList,
    facts: sample.fact && sample.group === 'through' ? [{ key: 'established', value: sample.fact, evidence: { chapter: 1, quote: sample.fact } }] : [],
    // Advanced creation freezes the authored outline and uses no generated plan.
    settings: { creationMode: 'advanced', storyLength: 'short' } })
  return { common, sandbox }
}

async function runArm(run, sample, job, arm) {
  const text = sample.prefix + sample[job.version ?? 'bad']
  const { common, sandbox } = context(sample, job.task === 'write' ? undefined : text)
  const calls = []
  const started = performance.now()
  const signal = AbortSignal.timeout(235000)
  const send = (route, input) => run(route, sandbox, input, { arm, target: job.task, captures: calls, signal })
  let result = {}
  let outputText
  let failed
  try {
    if (job.task === 'write') {
      const response = await send('generate', {
        ...common, requestId: ids[4], previousRequestId: common.promptRequestIds.at(-1), legacyInstruction: '',
        instruction: sample.instruction, supplementalInstruction: sample.instruction, continuation: sample.prefix,
        isDefaultInstruction: false, length: 'short', refreshPlan: false,
      })
      const body = await response.text()
      if (!response.ok) result = JSON.parse(body)
      const deltas = body.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)))
      const continuation = deltas.filter(event => event.type === 'text-delta').map(event => event.delta).join('')
      if (continuation.trim()) outputText = sample.prefix + continuation
      if (!deltas.some(event => event.type === 'finish' && event.finishReason === 'stop')) failed = 'incomplete-output'
    } else if (job.task === 'refine') {
      const response = await send('refine', { ...common, originalText: text, scope: 'chapter',
        feedback: '按照明确要求修订指定部分，保留原章事实。', revisionInstruction: sample.revision, locale: 'zh' })
      result = await response.json()
      outputText = result.content
      if (!outputText) failed = 'revision-incomplete'
    } else {
      const input = { ...common, text, purpose: 'save', locale: 'zh' }
      const { sources } = await resolveChapterInstructions(sandbox.client, {
        prompt: '', prompt_request_ids: common.promptRequestIds, instruction_state: common.instructionState,
        storyId, chapterId: draftId, sequence: common.sequence, premise: sample.premise,
        settings: sandbox.story.settings, content: text,
      })
      const version = requirementChecklistVersion(sources, [owner, storyId, draftId, common.sequence, 0, 0])
      const items = sources.filter(source => source.kind === 'continuation').flatMap(source =>
        (source.text.match(/不要写“[^”]+”。|最后一句必须用“[^”]+”。|必须[^。]+。/g) ?? [])
          .map(quote => ({ sourceKey: source.key, quote })))
      result = await (await send('evaluate', { ...input, requirementConfirmation: { version, items } })).json()
      if (result.reviewStatus !== 'complete') failed = 'review-incomplete'
    }
  } catch (error) {
    failed = signal.aborted ? 'timeout' : error.name
  }
  const target = calls.filter(row => row.step === job.task)
  const state = status(target.length ? target : calls, arm)
  const first = target.at(-1)
  if (result.errorCode === 'REVIEW_TIMEOUT' || !first?.finishReason && first?.errorCode === 'aborted') failed = 'timeout'
  const literal = outputText === undefined ? null : checks(sample, outputText, job.task)
  const receipt = sandbox.receipts.some(item => asChapter(item, { id: draftId, sequence: common.sequence, content: text }))
  return {
    ...job, arm, status: state === 'ok' ? failed || 'ok' : state === 'no-model-call' ? failed || state : state,
    applicationBaseline: baseline, applicationCheckout: checkoutCommit, toolCommit: revision('HEAD'), parallel, actualModel: first?.actualModel, inputHash: target[0]?.inputHash,
    firstMs: job.task === 'write' ? first?.firstMs : undefined, totalMs: performance.now() - started,
    errorCode: result.errorCode || result.error || first?.errorCode,
    output: outputText, literal, ...(literal && { adhered: literal.passed ? (sample.rubric ? null : true) : false }),
    ...(job.task === 'review' && { saveReady: result.saveReviewReady === true, receipt, reviewStatus: result.reviewStatus,
      needsRevision: result.needsRevision, findings: result.requirementFindings, continuityIssues: result.continuityIssues }),
    calls: calls.map(({ output, ...call }) => ({ ...call, ...(call.step !== job.task && { output }) })),
  }
}

function report() {
  const labelsFile = path.join(output, 'blind-labels.json')
  const labels = fs.existsSync(labelsFile) ? JSON.parse(fs.readFileSync(labelsFile, 'utf8')) : {}
  const blind = []
  const evidence = jobs.map(job => {
    const { off, low } = checkpoint.rows[job.id] ?? {}
    const sample = sampleById.get(job.sample)
    const labeled = [off, low].map(row => {
      if (row?.output) {
        const literal = checks(sample, row.output, job.task)
        row = { ...row, literal, adhered: literal.passed ? (sample.rubric ? null : true) : false }
      }
      if (row?.status !== 'ok' || !sample.rubric || row.literal?.passed !== true) return row
      const id = hash(JSON.stringify([sample.id, row.output])).slice(0, 24)
      if (!blind.some(item => item.id === id)) blind.push({ id, sample: sample.id, rubric: sample.rubric,
        text: row.output.slice(sample.prefix.length), ...(job.task === 'refine' && { revision: sample.revision, original: sample.bad }) })
      const label = labels[id]
      const valid = typeof label?.passed === 'boolean' && typeof label.quote === 'string' && label.quote.trim() &&
        row.output.includes(label.quote) && typeof label.reason === 'string' && label.reason.trim()
      return { ...row, blindId: id, adhered: valid ? label.passed : null, ...(valid && { blindEvidence: label }) }
    })
    return { ...job, off: labeled[0], low: labeled[1] }
  })
  writeJson(path.join(output, 'blind.json'), blind.sort((a, b) => a.id.localeCompare(b.id)))
  const decisions = {}
  for (const task of ['write', 'refine', 'review']) {
    const matching = evidence.filter(row => row.task === task)
    if (!matching.length) continue
    decisions[task] = { all: decide(matching, task), scenes: Object.fromEntries(
      Object.entries(Object.groupBy(matching, row => sampleById.get(row.sample).group))
        .map(([group, rows]) => [group, decide(rows, task)])) }
  }
  const status = evidence.flatMap(row => [row.off, row.low]).filter(Boolean)
  const recall = samples.filter(sample => sample.group === 'recall').map(sample => {
    const attempts = evidence.filter(pair => pair.task === 'write' && pair.sample === sample.id)
      .flatMap(pair => [pair.off, pair.low]).filter(Boolean).map(row => ({
        arm: row.arm, round: row.round, status: row.status, adherence: row.adhered,
        presentInProviderInput: row.calls.filter(call => call.step === 'write')
          .some(call => call.body.messages.some(message => message.content.includes(sample.fact))),
        ...(row.blindEvidence && { outputEvidence: row.blindEvidence }),
      }))
    return { sample: sample.id, group: sample.kind, fact: sample.fact, attempts }
  })
  const result = { ...experiment, toolCommit: revision('HEAD'), actualModels: [...new Set(status.flatMap(row => row.actualModel ?? []))],
    applicationCommit: baseline, applicationCheckout: checkoutCommit, parallelByAttempt: [...new Set(status.map(row => row.parallel ?? checkpoint.parallel ?? null))],
    plannedPairs: jobs.length, attemptedArms: status.length, blindPending: evidence.flatMap(row => [row.off, row.low]).filter(row => row?.blindId && row.adhered === null).length,
    modeEvidence: 'Requested effort is recorded. Response reasoning tokens or text distinguish off from thinking; the response does not echo a numeric effort tier.',
    decisions, evidence, recall, interrupted: checkpoint.interrupted }
  writeJson(path.join(output, 'report.json'), result)
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), plannedPairs: jobs.length,
    attemptedArms: result.attemptedArms, actualModels: result.actualModels, blindPending: result.blindPending,
    statuses: Object.fromEntries(Object.entries(Object.groupBy(status, row => row.status)).map(([key, rows]) => [key, rows.length])),
  }, null, 2))
}

async function main() {
  if (options.report) return report()
  assert(options.live, 'Use --live to spend model quota, --probe --live for the two-case probe, or --report to summarize')
  if (!options.probe) {
    const probeFile = path.join(artifactDir('ab-probe'), 'checkpoint.json')
    const probe = fs.existsSync(probeFile) && JSON.parse(fs.readFileSync(probeFile, 'utf8'))
    assert(probe && JSON.stringify(probe.experiment) === JSON.stringify(experiment) &&
      probes.every(job => job.arms.every(arm => probe.rows[job.id]?.[arm]?.status === 'ok')) &&
      probes.every(job => probe.rows[job.id].off.inputHash === probe.rows[job.id].low.inputHash),
    'Both live probe pairs must return prose from the same confirmed model and identical inputs before the full run')
  }
  const lockFile = path.join(output, 'run.lock')
  const lock = fs.openSync(lockFile, 'wx', 0o600)
  fs.writeFileSync(lock, String(process.pid))
  checkpoint.parallel ??= parallel
  for (const job of jobs) {
    const pair = checkpoint.rows[job.id]
    if (!pair || Object.values(pair).every(row => row.arms[0] === job.arms[0])) continue
    checkpoint.interrupted.push(...Object.values(pair).map(row => ({ ...row, supersededBy: 'corrected-pair-order' })))
    delete checkpoint.rows[job.id]
  }
  writeJson(file, checkpoint)
  let interrupted = false
  let cursor = 0
  const onSignal = () => { interrupted = true }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  try {
    const run = createHarness(fetch)
    let stop
    await Promise.all(Array.from({ length: parallel }, async () => {
      while (!stop && !interrupted && cursor < jobs.length) {
        const job = jobs[cursor++]
        const pair = checkpoint.rows[job.id] ??= {}
        for (const arm of job.arms) {
          if (stop || interrupted) break
          if (pair[arm] && !retryable.has(pair[arm].status) && !(options.probe && options['retry-probe'] && pair[arm].status !== 'ok')) continue
          if (pair[arm]) checkpoint.interrupted.push(pair[arm])
          const row = await runArm(run, sampleById.get(job.sample), job, arm)
          pair[arm] = row
          writeJson(file, checkpoint)
          console.log(`${job.id} ${arm} ${row.status}${row.errorCode ? ' ' + row.errorCode : ''}`)
          if (retryable.has(row.status)) stop = row.status
        }
      }
    }))
    report()
    if (stop || interrupted || options.probe && probes.some(job => job.arms.some(arm => checkpoint.rows[job.id]?.[arm]?.status !== 'ok'))) {
      process.exitCode = 1
    }
  } finally {
    fs.closeSync(lock)
    fs.unlinkSync(lockFile)
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
