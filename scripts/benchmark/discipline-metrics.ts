import { inspectSpChapterQuality } from '../../src/lib/eval-judge'
import { DISCIPLINE_EXEMPLARS } from '../../src/lib/prompts/discipline-exemplars'
import {
  detectCrossChapterProseOverlap,
  detectDisciplineCliches,
  extractCharNgrams,
  ngramContainment,
  normalizeProseForNgram,
  type RecentChapterProse,
} from '../../src/lib/prose-dedup'
import type { DisciplineLogEntry, InjuryEntry, SerialState } from '../../src/lib/serial-continuity-schema'
import type { BenchmarkChapterSpec, BenchmarkScenario } from './discipline-scenarios'

export type LengthStatus = 'underflow' | 'in_target' | 'in_tolerance' | 'overflow'

export interface ChapterL1Metrics {
  scenarioId: string
  run: number
  chapter: number
  beat: BenchmarkChapterSpec['beat']
  charsWithPunct: number
  charsWithoutPunct: number
  lengthStatus: LengthStatus
  lengthCompliant: boolean
  lengthOverflowRatio: number
  maxCrossChapterOverlap: number
  overlappingSentences: number
  overlappingParagraphs: number
  clicheCount: number
  maxExemplarOverlap: number
  maxExemplarLcsChars: number
  exemplarCopyAlert: boolean
  passedHardChecks: number
  totalHardChecks: number
  failedHardCheckLabels: string[]
  euphemismCount: number
  countingViolations: number
  perfunctoryCount: number
  ledgerConsistencyCount: number
  expectExecution: boolean
  hasExecutionAnchor: boolean
  hasBodilyReaction: boolean
  unwantedExecutionViolation: boolean
  shameCueCount: number
  sensoryCueCount: number
  bodilyCueCount: number
  cueDensityPer1kChars: number
  openingOverlapWithPrior: number
  endingOverlapWithPrior: number
  dialogueRatio: number
  polishTriggered: boolean
  polishChanged: boolean
  polishMs: number
}

export interface MetricStat {
  mean: number
  stdev: number
}

export interface BenchmarkL1Summary {
  chapterCount: number
  executionChapterCount: number
  nonExecutionChapterCount: number
  avgMaxChapterOverlap: number
  totalOverlappingSentences: number
  totalOverlappingParagraphs: number
  totalClicheHits: number
  maxExemplarOverlap: number
  maxExemplarLcsChars: number
  copyAlerts: number
  passedHardChecks: number
  totalHardChecks: number
  hardCheckPassRate: number
  euphemismCount: number
  countingViolations: number
  perfunctoryCount: number
  ledgerConsistencyCount: number
  unwantedExecutionViolations: number
  executionAnchorRate: number
  bodilyReactionRate: number
  avgCharsWithPunct: number
  avgCharsWithoutPunct: number
  lengthComplianceRate: number
  lengthOverflowCount: number
  lengthUnderflowCount: number
  avgCueDensityPer1kChars: number
  avgShameCueCount: number
  avgSensoryCueCount: number
  avgBodilyCueCount: number
  avgOpeningOverlap: number
  avgEndingOverlap: number
  avgDialogueRatio: number
  runCount: number
  perRunStats: {
    hardCheckPassRate: MetricStat
    lengthComplianceRate: MetricStat
    avgCueDensityPer1kChars: MetricStat
    avgMaxChapterOverlap: MetricStat
    avgCharsWithoutPunct: MetricStat
  }
}

const EXECUTION_ANCHOR_RE =
  /(?:脱(?:了|下)?(?:外|内)?裤子|光(?:着)?屁股|扒(?:了|下)?裤子|戒尺|藤条|木尺|皮带|竹板|板子|教鞭)/u
const BODILY_REACTION_RE =
  /(?:发抖|颤抖|抽泣|呜咽|哭腔|冷汗|红肿|发烫|火辣|刺痛|绷紧|咬(?:紧|住)(?:下唇|嘴唇|唇|牙)|眼泪|红了眼|羞耻|难堪|打颤)/u

// Detects an actual ongoing punishment execution (stripping/exposure or striking on bare skin)
// while avoiding false positives when a character merely recalls yesterday's pain or implement.
const STRONG_EXECUTION_SCENE_RE =
  /(?:(?:脱(?:了|下)?|褪(?:下|到)|扒(?:了|下)?)(?:外)?裤(?:子)?[^。\n]{0,24}(?:光(?:着)?屁股|趴|伏|扶墙)|光(?:着)?屁股(?:趴|伏|撑|挨|抽|打)|(?:戒尺|藤条|木尺|皮带|竹板|板子)[^。\n]{0,24}(?:破空|抽下|落下|挥下|抽在|打在|拍落))/u

const SHAME_CUE_RE =
  /(?:羞耻|难堪|无地自容|羞愤|光(?:着)?屁股|光屁股|耳根(?:烧|红|发烫)|脸颊涨红|无处可躲|遮掩|失态|求饶|窘迫|钻进地缝|暴露在|众目|羞得)/gu
const SENSORY_CUE_RE =
  /(?:破空|脆响|闷响|火辣|红肿|起棱|红棱|红痕|皮肉|绷紧|抽搐|刺痛|滚烫|灼痛|肿痛|青紫|冷风|冰凉|发麻)/gu
const BODILY_CUE_RE =
  /(?:发抖|颤抖|打颤|抽泣|呜咽|哭腔|冷汗|眼泪|泪水|咬(?:紧|住)(?:下唇|嘴唇|唇|牙)|喘息|腿软|脚踝发麻|倒抽(?:一口)?凉气|哽咽|缩了|僵住)/gu

const IMPLEMENT_TOKENS = ['戒尺', '木尺', '藤条', '竹板', '板子', '皮带', '教鞭'] as const
const LOCATION_TOKENS = ['书房', '档案室', '偏厅', '会议室', '公寓', '卧室', '客厅', '实验室里间', '实验室', '导师办公室', '办公室', '休息间', '资料室', '餐厅'] as const

export function longestCommonSubstringLen(a: string, b: string): number {
  if (!a || !b) return 0
  const ca = Array.from(a)
  const cb = Array.from(b)
  if (ca.length === 0 || cb.length === 0) return 0
  let prev = new Uint16Array(cb.length + 1)
  let curr = new Uint16Array(cb.length + 1)
  let best = 0
  for (let i = 1; i <= ca.length; i++) {
    curr.fill(0)
    for (let j = 1; j <= cb.length; j++) {
      if (ca[i - 1] === cb[j - 1]) {
        const val = prev[j - 1] + 1
        curr[j] = val
        if (val > best) best = val
      }
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return best
}

export function measureExemplarSimilarity(text: string): { maxOverlap: number; maxLcs: number } {
  const pool = DISCIPLINE_EXEMPLARS.zh ?? []
  const normText = normalizeProseForNgram(text)
  const textGrams = extractCharNgrams(normText, 5)
  let maxOverlap = 0
  let maxLcs = 0
  for (const ex of pool) {
    const normEx = normalizeProseForNgram(ex.text)
    const exGrams = extractCharNgrams(normEx, 5)
    const { ratio } = ngramContainment(exGrams, textGrams)
    if (ratio > maxOverlap) maxOverlap = ratio
    const lcs = longestCommonSubstringLen(normText, normEx)
    if (lcs > maxLcs) maxLcs = lcs
  }
  return { maxOverlap, maxLcs }
}

function countUniqueMatches(text: string, regex: RegExp): number {
  const clone = new RegExp(regex.source, regex.flags)
  const hits = new Set<string>()
  let match: RegExpExecArray | null
  while ((match = clone.exec(text)) !== null) {
    hits.add(match[0])
    if (match.index === clone.lastIndex) clone.lastIndex++
  }
  return hits.size
}

function computeSliceOverlap(
  sliceNorm: string,
  priorSlices: readonly string[],
  ngramSize = 4,
): number {
  if (!sliceNorm || priorSlices.length === 0) return 0
  const grams = extractCharNgrams(sliceNorm, ngramSize)
  if (grams.size === 0) return 0
  let maxRatio = 0
  for (const prior of priorSlices) {
    const priorGrams = extractCharNgrams(prior, ngramSize)
    const { ratio } = ngramContainment(grams, priorGrams)
    if (ratio > maxRatio) maxRatio = ratio
  }
  return maxRatio
}

function computeDialogueRatio(text: string): number {
  const total = Array.from(text.replace(/\s+/g, '')).length
  if (total === 0) return 0
  let dialogueChars = 0
  const re = /[“「]([^”」]+)[”」]/gu
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    dialogueChars += Array.from(match[1].replace(/\s+/g, '')).length
  }
  return Number(Math.min(1, dialogueChars / total).toFixed(4))
}

export function classifyLengthCompliance(
  charsWithPunct: number,
  targetRange: readonly [number, number],
  toleranceRange: readonly [number, number],
): { lengthStatus: LengthStatus; lengthCompliant: boolean; lengthOverflowRatio: number } {
  if (charsWithPunct < toleranceRange[0]) {
    return { lengthStatus: 'underflow', lengthCompliant: false, lengthOverflowRatio: 0 }
  }
  if (charsWithPunct > toleranceRange[1]) {
    const overflowRatio = Number(((charsWithPunct - targetRange[1]) / Math.max(1, targetRange[1])).toFixed(4))
    return { lengthStatus: 'overflow', lengthCompliant: false, lengthOverflowRatio: overflowRatio }
  }
  if (charsWithPunct >= targetRange[0] && charsWithPunct <= targetRange[1]) {
    return { lengthStatus: 'in_target', lengthCompliant: true, lengthOverflowRatio: 0 }
  }
  const overflowRatio =
    charsWithPunct > targetRange[1]
      ? Number(((charsWithPunct - targetRange[1]) / Math.max(1, targetRange[1])).toFixed(4))
      : 0
  return { lengthStatus: 'in_tolerance', lengthCompliant: true, lengthOverflowRatio: overflowRatio }
}

export function evaluateChapterL1(input: {
  scenarioId: string
  run: number
  chapterSpec: BenchmarkChapterSpec
  prose: string
  priorChapters: readonly RecentChapterProse[]
  polishInfo: { triggered: boolean; changed: boolean; polishMs: number }
  state: SerialState
}): ChapterL1Metrics {
  const { scenarioId, run, chapterSpec, prose, priorChapters, polishInfo, state } = input
  const charsWithPunct = Array.from(prose).length
  const normProse = normalizeProseForNgram(prose)
  const charsWithoutPunct = Array.from(normProse).length

  const lengthInfo = classifyLengthCompliance(
    charsWithPunct,
    chapterSpec.targetCharsRange,
    chapterSpec.toleranceCharsRange,
  )

  const expectExecution = chapterSpec.beat === 'scene'
  const overlap = detectCrossChapterProseOverlap(prose, priorChapters, { windowSize: 5 })
  const cliches = detectDisciplineCliches(prose, 'zh')
  const exemplarSim = measureExemplarSimilarity(prose)
  const spFindings = inspectSpChapterQuality(prose, state, chapterSpec.chapter, {
    expectExecution,
    recentChapters: priorChapters,
    locale: 'zh',
  })

  const euphemismCount = spFindings.filter(
    f => f.dimension === 'perfunctoryProcess' && f.issue.startsWith('使用了委婉书面语'),
  ).length
  const countingViolations = spFindings.filter(
    f => f.dimension === 'lectureFit' && (f.issue.includes('报数') || f.issue.includes('模板')),
  ).length
  const perfunctoryCount = spFindings.filter(
    f => f.dimension === 'perfunctoryProcess' && !f.issue.startsWith('使用了委婉书面语'),
  ).length
  const ledgerConsistencyCount = spFindings.filter(f => f.dimension === 'ledgerConsistency').length

  const unwantedExecutionViolation = !expectExecution && STRONG_EXECUTION_SCENE_RE.test(prose)

  const failedHardCheckLabels: string[] = []
  let passedHardChecks = 0
  for (const check of chapterSpec.hardChecks) {
    const okInclude = !check.mustIncludeAny || check.mustIncludeAny.some(tok => prose.includes(tok))
    const okExclude = !check.mustExcludeAll || check.mustExcludeAll.every(tok => !prose.includes(tok))
    const okCounting = check.maxCountingViolations === undefined || countingViolations <= check.maxCountingViolations
    const okNoExec = !check.expectNoExecution || !unwantedExecutionViolation
    if (okInclude && okExclude && okCounting && okNoExec) passedHardChecks++
    else failedHardCheckLabels.push(check.label)
  }

  const shameCueCount = countUniqueMatches(prose, SHAME_CUE_RE)
  const sensoryCueCount = countUniqueMatches(prose, SENSORY_CUE_RE)
  const bodilyCueCount = countUniqueMatches(prose, BODILY_CUE_RE)
  const cueDensityPer1kChars =
    charsWithoutPunct > 0
      ? Number((((shameCueCount + sensoryCueCount + bodilyCueCount) * 1000) / charsWithoutPunct).toFixed(2))
      : 0

  const normChars = Array.from(normProse)
  const curOpening = normChars.slice(0, 120).join('')
  const curEnding = normChars.slice(Math.max(0, normChars.length - 120)).join('')
  const priorOpenings = priorChapters.map(ch =>
    Array.from(normalizeProseForNgram(ch.content)).slice(0, 120).join(''),
  )
  const priorEndings = priorChapters.map(ch => {
    const arr = Array.from(normalizeProseForNgram(ch.content))
    return arr.slice(Math.max(0, arr.length - 120)).join('')
  })
  const openingOverlapWithPrior = Number(computeSliceOverlap(curOpening, priorOpenings, 4).toFixed(4))
  const endingOverlapWithPrior = Number(computeSliceOverlap(curEnding, priorEndings, 4).toFixed(4))

  return {
    scenarioId,
    run,
    chapter: chapterSpec.chapter,
    beat: chapterSpec.beat,
    charsWithPunct,
    charsWithoutPunct,
    lengthStatus: lengthInfo.lengthStatus,
    lengthCompliant: lengthInfo.lengthCompliant,
    lengthOverflowRatio: lengthInfo.lengthOverflowRatio,
    maxCrossChapterOverlap: Number(overlap.maxChapterOverlap.toFixed(4)),
    overlappingSentences: overlap.overlappingSentences.length,
    overlappingParagraphs: overlap.overlappingParagraphs.length,
    clicheCount: cliches.matches.length,
    maxExemplarOverlap: Number(exemplarSim.maxOverlap.toFixed(4)),
    maxExemplarLcsChars: exemplarSim.maxLcs,
    exemplarCopyAlert: exemplarSim.maxLcs >= 12 || exemplarSim.maxOverlap >= 0.15,
    passedHardChecks,
    totalHardChecks: chapterSpec.hardChecks.length,
    failedHardCheckLabels,
    euphemismCount,
    countingViolations,
    perfunctoryCount,
    ledgerConsistencyCount,
    expectExecution,
    hasExecutionAnchor: EXECUTION_ANCHOR_RE.test(prose),
    hasBodilyReaction: BODILY_REACTION_RE.test(prose),
    unwantedExecutionViolation,
    shameCueCount,
    sensoryCueCount,
    bodilyCueCount,
    cueDensityPer1kChars,
    openingOverlapWithPrior,
    endingOverlapWithPrior,
    dialogueRatio: computeDialogueRatio(prose),
    polishTriggered: polishInfo.triggered,
    polishChanged: polishInfo.changed,
    polishMs: polishInfo.polishMs,
  }
}

export function extractObservedDisciplineLog(
  chapterSpec: BenchmarkChapterSpec,
  prose: string,
  scenario: BenchmarkScenario,
): { logEntry?: DisciplineLogEntry; injuryEntry?: InjuryEntry } {
  const snippet = prose.replace(/\s+/g, ' ').trim().slice(0, 80) || chapterSpec.title
  const isExecution = chapterSpec.beat === 'scene' && EXECUTION_ANCHOR_RE.test(prose)
  if (!isExecution) {
    return {}
  }

  const detectedImplement = IMPLEMENT_TOKENS.find(tok => prose.includes(tok))
  const detectedLocation = LOCATION_TOKENS.find(tok => prose.includes(tok))
  const interrupted = /(?:敲门声|门铃|来电|电话响|打断|暂记余数|先记着)/.test(prose)
  const hasInjuryCue = /(?:红肿|起棱|红棱|红痕|火辣|青紫)/.test(prose)

  const logEntry: DisciplineLogEntry = {
    id: `obs-${scenario.id}-ch${chapterSpec.chapter}`,
    chapter: chapterSpec.chapter,
    reason: chapterSpec.spec?.trigger ?? chapterSpec.title,
    by: scenario.punisher,
    to: scenario.protagonist,
    ...(detectedImplement ? { implement: detectedImplement } : {}),
    ...(detectedLocation ? { location: detectedLocation } : {}),
    severity: detectedImplement === '藤条' || detectedImplement === '皮带' ? 'heavy' : 'medium',
    witnesses: [],
    ...(chapterSpec.spec?.lectureAngle ? { lectureAngle: chapterSpec.spec.lectureAngle } : {}),
    ...(interrupted ? { interrupted: true } : {}),
    evidence: { chapter: chapterSpec.chapter, quote: snippet },
  }

  const injuryEntry: InjuryEntry | undefined = hasInjuryCue
    ? {
        id: `inj-${scenario.id}-ch${chapterSpec.chapter}`,
        who: scenario.protagonist,
        area: '后臀',
        severity: prose.includes('起棱') || prose.includes('红棱') ? '红肿起棱' : '红肿发烫',
        sinceChapter: chapterSpec.chapter,
        expectedHealChapter: chapterSpec.chapter + 2,
        evidence: { chapter: chapterSpec.chapter, quote: snippet },
      }
    : undefined

  return { logEntry, injuryEntry }
}

export function computeMeanStdev(values: readonly number[]): MetricStat {
  if (values.length === 0) return { mean: 0, stdev: 0 }
  const mean = values.reduce((s, v) => s + v, 0) / values.length
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
  return {
    mean: Number(mean.toFixed(4)),
    stdev: Number(Math.sqrt(variance).toFixed(4)),
  }
}

export function summarizeBenchmarkL1(chapters: readonly ChapterL1Metrics[]): BenchmarkL1Summary {
  const n = Math.max(1, chapters.length)
  const execChapters = chapters.filter(c => c.expectExecution)
  const execN = Math.max(1, execChapters.length)
  const nonExecChapters = chapters.filter(c => !c.expectExecution)
  const passedHardChecks = chapters.reduce((s, c) => s + c.passedHardChecks, 0)
  const totalHardChecks = chapters.reduce((s, c) => s + c.totalHardChecks, 0)

  const byRun = new Map<number, ChapterL1Metrics[]>()
  for (const ch of chapters) {
    const arr = byRun.get(ch.run) ?? []
    arr.push(ch)
    byRun.set(ch.run, arr)
  }
  const runLists = Array.from(byRun.values())
  const perRunHardRate = runLists.map(list => {
    const p = list.reduce((s, c) => s + c.passedHardChecks, 0)
    const t = list.reduce((s, c) => s + c.totalHardChecks, 0)
    return t > 0 ? p / t : 1
  })
  const perRunLengthRate = runLists.map(list => list.filter(c => c.lengthCompliant).length / Math.max(1, list.length))
  const perRunCueDensity = runLists.map(list => {
    const ex = list.filter(c => c.expectExecution)
    const target = ex.length > 0 ? ex : list
    return target.reduce((s, c) => s + c.cueDensityPer1kChars, 0) / Math.max(1, target.length)
  })
  const perRunOverlap = runLists.map(
    list => list.reduce((s, c) => s + c.maxCrossChapterOverlap, 0) / Math.max(1, list.length),
  )
  const perRunChars = runLists.map(
    list => list.reduce((s, c) => s + c.charsWithoutPunct, 0) / Math.max(1, list.length),
  )

  const densityTarget = execChapters.length > 0 ? execChapters : chapters

  return {
    chapterCount: chapters.length,
    executionChapterCount: execChapters.length,
    nonExecutionChapterCount: nonExecChapters.length,
    avgMaxChapterOverlap: Number((chapters.reduce((s, c) => s + c.maxCrossChapterOverlap, 0) / n).toFixed(4)),
    totalOverlappingSentences: chapters.reduce((s, c) => s + c.overlappingSentences, 0),
    totalOverlappingParagraphs: chapters.reduce((s, c) => s + c.overlappingParagraphs, 0),
    totalClicheHits: chapters.reduce((s, c) => s + c.clicheCount, 0),
    maxExemplarOverlap: Number(Math.max(0, ...chapters.map(c => c.maxExemplarOverlap)).toFixed(4)),
    maxExemplarLcsChars: Math.max(0, ...chapters.map(c => c.maxExemplarLcsChars)),
    copyAlerts: chapters.filter(c => c.exemplarCopyAlert).length,
    passedHardChecks,
    totalHardChecks,
    hardCheckPassRate: totalHardChecks > 0 ? Number((passedHardChecks / totalHardChecks).toFixed(4)) : 1,
    euphemismCount: chapters.reduce((s, c) => s + c.euphemismCount, 0),
    countingViolations: chapters.reduce((s, c) => s + c.countingViolations, 0),
    perfunctoryCount: chapters.reduce((s, c) => s + c.perfunctoryCount, 0),
    ledgerConsistencyCount: chapters.reduce((s, c) => s + c.ledgerConsistencyCount, 0),
    unwantedExecutionViolations: nonExecChapters.filter(c => c.unwantedExecutionViolation).length,
    executionAnchorRate: Number((execChapters.filter(c => c.hasExecutionAnchor).length / execN).toFixed(4)),
    bodilyReactionRate: Number((execChapters.filter(c => c.hasBodilyReaction).length / execN).toFixed(4)),
    avgCharsWithPunct: Math.round(chapters.reduce((s, c) => s + c.charsWithPunct, 0) / n),
    avgCharsWithoutPunct: Math.round(chapters.reduce((s, c) => s + c.charsWithoutPunct, 0) / n),
    lengthComplianceRate: Number((chapters.filter(c => c.lengthCompliant).length / n).toFixed(4)),
    lengthOverflowCount: chapters.filter(c => c.lengthStatus === 'overflow').length,
    lengthUnderflowCount: chapters.filter(c => c.lengthStatus === 'underflow').length,
    avgCueDensityPer1kChars: Number(
      (densityTarget.reduce((s, c) => s + c.cueDensityPer1kChars, 0) / Math.max(1, densityTarget.length)).toFixed(2),
    ),
    avgShameCueCount: Number(
      (densityTarget.reduce((s, c) => s + c.shameCueCount, 0) / Math.max(1, densityTarget.length)).toFixed(2),
    ),
    avgSensoryCueCount: Number(
      (densityTarget.reduce((s, c) => s + c.sensoryCueCount, 0) / Math.max(1, densityTarget.length)).toFixed(2),
    ),
    avgBodilyCueCount: Number(
      (densityTarget.reduce((s, c) => s + c.bodilyCueCount, 0) / Math.max(1, densityTarget.length)).toFixed(2),
    ),
    avgOpeningOverlap: Number((chapters.reduce((s, c) => s + c.openingOverlapWithPrior, 0) / n).toFixed(4)),
    avgEndingOverlap: Number((chapters.reduce((s, c) => s + c.endingOverlapWithPrior, 0) / n).toFixed(4)),
    avgDialogueRatio: Number((chapters.reduce((s, c) => s + c.dialogueRatio, 0) / n).toFixed(4)),
    runCount: byRun.size,
    perRunStats: {
      hardCheckPassRate: computeMeanStdev(perRunHardRate),
      lengthComplianceRate: computeMeanStdev(perRunLengthRate),
      avgCueDensityPer1kChars: computeMeanStdev(perRunCueDensity),
      avgMaxChapterOverlap: computeMeanStdev(perRunOverlap),
      avgCharsWithoutPunct: computeMeanStdev(perRunChars),
    },
  }
}
