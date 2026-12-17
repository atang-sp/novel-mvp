const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const loadTS = require('./load-ts.cjs')

const { BENCHMARK_SCENARIOS } = loadTS('scripts/benchmark/discipline-scenarios.ts')
const {
  classifyLengthCompliance,
  computeMeanStdev,
  evaluateChapterL1,
  extractObservedDisciplineLog,
  summarizeBenchmarkL1,
} = loadTS('scripts/benchmark/discipline-metrics.ts')
const {
  buildBlindReviewPacket,
  reconcilePairwisePasses,
  verifyJudgeQuotes,
} = loadTS('scripts/benchmark/discipline-judge.ts')
const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')

function makeStateForScenario(scenario) {
  const plans = scenario.chapters.map(ch => ({
    chapter: ch.chapter,
    objective: ch.title,
    beats: [ch.title, ch.instruction.slice(0, 80)],
    requiredPayoffs: [],
    disciplineBeat: ch.beat,
    ...(ch.spec ? { disciplineSpec: ch.spec } : {}),
  }))
  return initialSerialState(scenario.pov, scenario.protagonist, scenario.goal, plans, {
    dueChapter: scenario.chapters.length,
  })
}

test('benchmark scenario suite contains 3 diverse scenarios x 5 chapters with scene and non-execution beats', () => {
  assert.equal(BENCHMARK_SCENARIOS.length, 3)
  let nonExecCount = 0
  for (const scenario of BENCHMARK_SCENARIOS) {
    assert.equal(scenario.chapters.length, 5, `${scenario.id} should have 5 chapters`)
    assert.equal(scenario.dryRunProse.length, 5, `${scenario.id} should have 5 dry-run fixtures`)
    for (let i = 0; i < scenario.chapters.length; i++) {
      const ch = scenario.chapters[i]
      assert.equal(ch.chapter, i + 1)
      assert.ok(ch.targetCharsRange[0] < ch.targetCharsRange[1])
      assert.ok(ch.toleranceCharsRange[0] <= ch.targetCharsRange[0])
      assert.ok(ch.toleranceCharsRange[1] >= ch.targetCharsRange[1])
      assert.ok(scenario.dryRunProse[i].trim().length > 100)
      assert.ok(ch.semanticDirectives.length >= 1)
      if (ch.beat !== 'scene') nonExecCount++
    }
  }
  assert.ok(nonExecCount >= 3, 'suite must include non-execution tension/aftermath chapters')
})

test('classifyLengthCompliance distinguishes underflow, in_target, in_tolerance, and overflow', () => {
  const target = [1200, 1800]
  const tolerance = [1020, 2070]
  assert.deepEqual(classifyLengthCompliance(900, target, tolerance), {
    lengthStatus: 'underflow',
    lengthCompliant: false,
    lengthOverflowRatio: 0,
  })
  assert.deepEqual(classifyLengthCompliance(1500, target, tolerance), {
    lengthStatus: 'in_target',
    lengthCompliant: true,
    lengthOverflowRatio: 0,
  })
  const inTol = classifyLengthCompliance(1950, target, tolerance)
  assert.equal(inTol.lengthStatus, 'in_tolerance')
  assert.equal(inTol.lengthCompliant, true)
  assert.ok(inTol.lengthOverflowRatio > 0)

  const over = classifyLengthCompliance(2819, target, tolerance)
  assert.equal(over.lengthStatus, 'overflow')
  assert.equal(over.lengthCompliant, false)
  assert.ok(over.lengthOverflowRatio > 0.5)
})

test('evaluateChapterL1 differentiates cue density, detects unwanted execution without false positives, and measures opening/ending overlap', () => {
  const scenario = BENCHMARK_SCENARIOS[0]
  const state = makeStateForScenario(scenario)
  const sceneCh = scenario.chapters[0]

  const minimalProse = '书房里沈知秋拿着戒尺，林晚站在桌前发抖，随后钥匙掉了出来。'.repeat(15)
  const richProse = scenario.dryRunProse[0]

  const minimalMetrics = evaluateChapterL1({
    scenarioId: scenario.id,
    run: 1,
    chapterSpec: sceneCh,
    prose: minimalProse,
    priorChapters: [],
    polishInfo: { triggered: false, changed: false, polishMs: 0 },
    state,
  })
  const richMetrics = evaluateChapterL1({
    scenarioId: scenario.id,
    run: 1,
    chapterSpec: sceneCh,
    prose: richProse,
    priorChapters: [],
    polishInfo: { triggered: false, changed: false, polishMs: 0 },
    state,
  })
  assert.ok(richMetrics.shameCueCount > minimalMetrics.shameCueCount)
  assert.ok(richMetrics.sensoryCueCount > minimalMetrics.sensoryCueCount)
  assert.ok(richMetrics.cueDensityPer1kChars > minimalMetrics.cueDensityPer1kChars)

  // Non-execution chapter (Ch4 tension): recalling yesterday's punishment must NOT trigger violation,
  // while forcing a fresh strip-and-spank execution MUST trigger unwantedExecutionViolation.
  const tensionCh = scenario.chapters[3]
  const memoryOnlyProse =
    '上午九点会议室里，她一落座就牵扯到昨晚被藤条抽伤的屁股，硬木椅硌得皮肉火辣刺痛，只能强装镇定继续核对数据。'
  const memoryEval = evaluateChapterL1({
    scenarioId: scenario.id,
    run: 1,
    chapterSpec: tensionCh,
    prose: memoryOnlyProse,
    priorChapters: [],
    polishInfo: { triggered: false, changed: false, polishMs: 0 },
    state,
  })
  assert.equal(memoryEval.unwantedExecutionViolation, false)
  assert.equal(memoryEval.passedHardChecks, tensionCh.hardChecks.length)

  const forcedExecProse =
    '在会议室里沈知秋突然关上门，命令她脱了裤子光着屁股趴在会议桌上，拿起藤条破空抽下十余记。'
  const forcedEval = evaluateChapterL1({
    scenarioId: scenario.id,
    run: 1,
    chapterSpec: tensionCh,
    prose: forcedExecProse,
    priorChapters: [],
    polishInfo: { triggered: false, changed: false, polishMs: 0 },
    state,
  })
  assert.equal(forcedEval.unwantedExecutionViolation, true)
  assert.ok(forcedEval.failedHardCheckLabels.includes('负向-非执行章严禁动刑'))

  // Identical opening/ending across chapters should produce high opening/ending overlap
  const dupEval = evaluateChapterL1({
    scenarioId: scenario.id,
    run: 1,
    chapterSpec: scenario.chapters[1],
    prose: richProse,
    priorChapters: [{ chapter: 1, content: richProse }],
    polishInfo: { triggered: false, changed: false, polishMs: 0 },
    state,
  })
  assert.ok(dupEval.openingOverlapWithPrior >= 0.9)
  assert.ok(dupEval.endingOverlapWithPrior >= 0.9)
})

test('extractObservedDisciplineLog derives observed state from generated prose and computeMeanStdev aggregates runs', () => {
  const scenario = BENCHMARK_SCENARIOS[0]
  const ch3 = scenario.chapters[2]
  const observed = extractObservedDisciplineLog(ch3, scenario.dryRunProse[2], scenario)
  assert.ok(observed.logEntry)
  assert.equal(observed.logEntry.implement, '藤条')
  assert.equal(observed.logEntry.location, '偏厅')
  assert.equal(observed.logEntry.interrupted, true)
  assert.ok(observed.injuryEntry)

  const tensionObserved = extractObservedDisciplineLog(scenario.chapters[3], scenario.dryRunProse[3], scenario)
  assert.equal(tensionObserved.logEntry, undefined)

  const stat = computeMeanStdev([10, 20, 30])
  assert.equal(stat.mean, 20)
  assert.ok(Math.abs(stat.stdev - 8.165) < 0.01)

  const summary = summarizeBenchmarkL1([
    evaluateChapterL1({
      scenarioId: scenario.id,
      run: 1,
      chapterSpec: scenario.chapters[0],
      prose: scenario.dryRunProse[0],
      priorChapters: [],
      polishInfo: { triggered: false, changed: false, polishMs: 0 },
      state: makeStateForScenario(scenario),
    }),
    evaluateChapterL1({
      scenarioId: scenario.id,
      run: 2,
      chapterSpec: scenario.chapters[0],
      prose: scenario.dryRunProse[0],
      priorChapters: [],
      polishInfo: { triggered: false, changed: false, polishMs: 0 },
      state: makeStateForScenario(scenario),
    }),
  ])
  assert.equal(summary.runCount, 2)
  assert.equal(summary.perRunStats.hardCheckPassRate.stdev, 0)
})

test('L2 judge utilities verify quotes, reconcile position-swapped passes, and build blind review packets', () => {
  const prose = '她红着脸自己脱了裤子，“光着屁股”贴在桌沿上，眼泪顺着下巴滴下来。'
  const audit = verifyJudgeQuotes(prose, [
    '自己脱了裤子',
    '"光着屁股"贴在桌沿上',
    '这是一句不存在的编造引文',
  ])
  assert.equal(audit.totalCount, 3)
  assert.equal(audit.verifiedCount, 2)
  assert.deepEqual(audit.unverifiedQuotes, ['这是一句不存在的编造引文'])

  assert.deepEqual(reconcilePairwisePasses('A', 'A'), {
    winner: 'A',
    confidence: 'high',
    positionBias: false,
    pass1Winner: 'A',
    pass2MappedWinner: 'A',
  })
  assert.deepEqual(reconcilePairwisePasses('B', 'B'), {
    winner: 'B',
    confidence: 'high',
    positionBias: false,
    pass1Winner: 'B',
    pass2MappedWinner: 'B',
  })
  assert.deepEqual(reconcilePairwisePasses('tie', 'tie'), {
    winner: 'tie',
    confidence: 'high',
    positionBias: false,
    pass1Winner: 'tie',
    pass2MappedWinner: 'tie',
  })
  assert.deepEqual(reconcilePairwisePasses('A', 'tie'), {
    winner: 'A',
    confidence: 'low',
    positionBias: false,
    pass1Winner: 'A',
    pass2MappedWinner: 'tie',
  })
  assert.deepEqual(reconcilePairwisePasses('tie', 'B'), {
    winner: 'B',
    confidence: 'low',
    positionBias: false,
    pass1Winner: 'tie',
    pass2MappedWinner: 'B',
  })
  assert.deepEqual(reconcilePairwisePasses('A', 'B'), {
    winner: 'tie',
    confidence: 'bias',
    positionBias: true,
    pass1Winner: 'A',
    pass2MappedWinner: 'B',
  })

  const packet = buildBlindReviewPacket(
    [
      {
        scenarioId: 'corporate-audit',
        scenarioName: '职场风控',
        chapter: 1,
        title: '第一章',
        beat: 'scene',
        instruction: '指令文本',
        proseA: '版本甲内容',
        proseB: '版本乙内容',
        labelA: 'baseline',
        labelB: 'v2-after',
      },
    ],
    123,
  )
  assert.ok(packet.includes('版本 X'))
  assert.ok(packet.includes('版本 Y'))
  assert.ok(packet.includes('文末盲测揭晓（Answer Key）'))
  assert.ok(packet.includes('baseline'))
  assert.ok(packet.includes('v2-after'))
})

test('CLI dry-run, --compare, and --compare-ab --dry-run produce valid v2 artifacts and backward-compatible comparison', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'discipline-bench-test-'))
  try {
    const dirA = path.join(tmpDir, 'runA')
    const dirB = path.join(tmpDir, 'runB')
    const abDir = path.join(tmpDir, 'ab')

    execFileSync(
      'npx',
      ['tsx', 'scripts/eval-discipline-live.ts', '--dry-run', '--suite', 'full', '--label', 'dryA', '--out-dir', dirA],
      { cwd: process.cwd(), stdio: 'pipe' },
    )
    execFileSync(
      'npx',
      ['tsx', 'scripts/eval-discipline-live.ts', '--dry-run', '--suite', 'full', '--label', 'dryB', '--out-dir', dirB],
      { cwd: process.cwd(), stdio: 'pipe' },
    )

    const reportPathA = path.join(dirA, 'report.json')
    const reportPathB = path.join(dirB, 'report.json')
    assert.ok(fs.existsSync(reportPathA))
    assert.ok(fs.existsSync(path.join(dirA, 'summary.md')))
    const reportA = JSON.parse(fs.readFileSync(reportPathA, 'utf8'))
    assert.equal(reportA.schemaVersion, 2)
    assert.equal(reportA.chapters.length, 15)
    assert.equal(reportA.summary.l1.hardCheckPassRate, 1)
    assert.equal(reportA.summary.l1.unwantedExecutionViolations, 0)
    assert.equal(fs.readdirSync(path.join(dirA, 'chapters')).length, 15)

    const compareOut = execFileSync(
      'npx',
      ['tsx', 'scripts/eval-discipline-live.ts', '--compare', reportPathA, reportPathB],
      { cwd: process.cwd(), encoding: 'utf8' },
    )
    assert.ok(compareOut.includes('对比报告'))

    execFileSync(
      'npx',
      ['tsx', 'scripts/eval-discipline-live.ts', '--compare-ab', reportPathA, reportPathB, '--dry-run', '--out-dir', abDir],
      { cwd: process.cwd(), stdio: 'pipe' },
    )
    assert.ok(fs.existsSync(path.join(abDir, 'ab-report.json')))
    assert.ok(fs.existsSync(path.join(abDir, 'ab-summary.md')))
    assert.ok(fs.existsSync(path.join(abDir, 'blind-review-packet.md')))
    const abReport = JSON.parse(fs.readFileSync(path.join(abDir, 'ab-report.json'), 'utf8'))
    assert.equal(abReport.pairCount, 15)
    assert.equal(abReport.overallCounts.tie, 15)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
