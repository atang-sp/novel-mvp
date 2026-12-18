import { loadEnvConfig } from '@next/env'
import fs from 'node:fs'
import path from 'node:path'
import { generateText } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { aiBaseURL, aiModel, DEFAULT_GENERATION_TEMPERATURE } from '../src/lib/ai-config'
import { getPromptProvider } from '../src/lib/prompts'
import type { RecentChapterProse } from '../src/lib/prose-dedup'
import { polishSpChapterDraft } from '../src/lib/sp-chapter-polish'
import { formatChapterPlanForWriting, initialSerialState, type SerialState } from '../src/lib/serial-continuity'
import {
  BENCHMARK_SCENARIOS,
  type BenchmarkChapterSpec,
  type BenchmarkScenario,
} from './benchmark/discipline-scenarios'
import {
  evaluateChapterL1,
  extractObservedDisciplineLog,
  summarizeBenchmarkL1,
  type BenchmarkL1Summary,
  type ChapterL1Metrics,
} from './benchmark/discipline-metrics'
import {
  buildBlindReviewPacket,
  judgeChapterRubric,
  JudgeRefusalError,
  judgePairwiseChapter,
  resolveJudgeModel,
  RUBRIC_DIMENSION_LABELS,
  RUBRIC_DIMENSIONS,
  type BlindReviewPairInput,
  type ChapterL2RubricResult,
  type PairwiseChapterResult,
  type ResolvedJudgeModel,
  type RubricDimensionKey,
} from './benchmark/discipline-judge'

loadEnvConfig(process.cwd())

export interface ChapterBenchmarkEntry {
  scenarioId: string
  scenarioName: string
  run: number
  chapter: number
  title: string
  beat: BenchmarkChapterSpec['beat']
  proseFile: string
  prose: string
  l1: ChapterL1Metrics
  l2?: ChapterL2RubricResult
}

export interface BenchmarkL2Summary {
  judgedChapters: number
  judgeProvider: string
  judgeModel: string
  isIndependent: boolean
  avgOverallScore: number
  avgDimensionScores: Record<RubricDimensionKey, number>
  semanticPassRate: number
  semanticPassed: number
  semanticTotal: number
  quoteVerificationRate: number
  verifiedQuotes: number
  totalQuotes: number
}

export interface DisciplineBenchmarkReportV2 {
  schemaVersion: 2
  mode: 'dry-run' | 'live'
  suite: 'quick' | 'full' | 'custom'
  label: string
  baseline: boolean
  runs: number
  createdAt: string
  model: string
  outDir: string
  chapters: ChapterBenchmarkEntry[]
  summary: {
    l1: BenchmarkL1Summary
    l2?: BenchmarkL2Summary
  }
}

interface LegacyReportV1 {
  schemaVersion: 1
  mode: 'dry-run' | 'live'
  label: string
  createdAt: string
  model: string
  summary: {
    chapterCount: number
    avgMaxChapterOverlap: number
    totalOverlappingSentences: number
    totalOverlappingParagraphs: number
    totalClicheHits: number
    maxExemplarOverlap: number
    maxExemplarLcsChars: number
    copyAlerts: number
    passedDirectives: number
    totalDirectives: number
    directivePassRate: number
    euphemismCount: number
    countingViolations: number
    perfunctoryCount: number
    executionAnchorRate: number
    bodilyReactionRate: number
    avgCharsWithoutPunct: number
  }
}

export async function resolveEvalModel() {
  if ((process.env.ACTIVE_AI_PROVIDER || 'opencode') === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    const modelName = 'gemini-2.5-pro'
    return { model: createGoogleGenerativeAI({ apiKey })(modelName), provider: 'google', modelName }
  }
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({
    name: 'opencode',
    apiKey,
    baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp-eval/2.0', 'x-opencode-session': 'discipline-live-eval' },
    includeUsage: true,
    transformRequestBody: body =>
      typeof body.model === 'string' && body.model.startsWith('deepseek-')
        ? { ...body, thinking: { type: 'disabled' } }
        : body,
  })
  return { model: client(aiModel), provider: 'opencode', modelName: aiModel }
}

function summarizeL2(entries: readonly ChapterBenchmarkEntry[]): BenchmarkL2Summary | undefined {
  const judged = entries.map(e => e.l2).filter((v): v is ChapterL2RubricResult => Boolean(v))
  if (judged.length === 0) return undefined
  const n = judged.length
  const avgDimensionScores = {} as Record<RubricDimensionKey, number>
  for (const dim of RUBRIC_DIMENSIONS) {
    avgDimensionScores[dim] = Number(
      (judged.reduce((s, item) => s + item.scores[dim].score, 0) / n).toFixed(2),
    )
  }
  const semanticPassed = judged.reduce((s, item) => s + item.semanticPassed, 0)
  const semanticTotal = judged.reduce((s, item) => s + item.semanticTotal, 0)
  const verifiedQuotes = judged.reduce((s, item) => s + item.quoteAudit.verifiedCount, 0)
  const totalQuotes = judged.reduce((s, item) => s + item.quoteAudit.totalCount, 0)

  return {
    judgedChapters: n,
    judgeProvider: judged[0].judgeProvider,
    judgeModel: judged[0].judgeModel,
    isIndependent: judged.every(j => j.isIndependent),
    avgOverallScore: Number((judged.reduce((s, item) => s + item.overallScore, 0) / n).toFixed(2)),
    avgDimensionScores,
    semanticPassRate: semanticTotal > 0 ? Number((semanticPassed / semanticTotal).toFixed(4)) : 1,
    semanticPassed,
    semanticTotal,
    quoteVerificationRate: totalQuotes > 0 ? Number((verifiedQuotes / totalQuotes).toFixed(4)) : 1,
    verifiedQuotes,
    totalQuotes,
  }
}

function buildSummaryMarkdown(report: DisciplineBenchmarkReportV2): string {
  const l1 = report.summary.l1
  const l2 = report.summary.l2
  const lines: string[] = [
    `# Discipline Benchmark Report — ${report.label}`,
    '',
    `- **Schema**: v2 | **Mode**: \`${report.mode}\` | **Suite**: \`${report.suite}\` | **Baseline**: \`${report.baseline}\``,
    `- **Generator Model**: \`${report.model}\` | **Runs**: ${report.runs} | **Total Chapters**: ${l1.chapterCount} (执行章 ${l1.executionChapterCount} / 非执行章 ${l1.nonExecutionChapterCount})`,
    `- **Created At**: ${report.createdAt}`,
    '',
    '## L1 硬护栏与结构统计',
    '',
    '| 指标 | 数值 | 均值 ± 标准差（按轮次） |',
    '| :--- | :--- | :--- |',
    `| 硬约束命中率 | ${l1.passedHardChecks}/${l1.totalHardChecks} (${(l1.hardCheckPassRate * 100).toFixed(1)}%) | ${(l1.perRunStats.hardCheckPassRate.mean * 100).toFixed(1)}% ± ${(l1.perRunStats.hardCheckPassRate.stdev * 100).toFixed(1)}% |`,
    `| 篇幅区间合规率 | ${(l1.lengthComplianceRate * 100).toFixed(1)}% (超长 ${l1.lengthOverflowCount} / 过短 ${l1.lengthUnderflowCount}) | ${(l1.perRunStats.lengthComplianceRate.mean * 100).toFixed(1)}% ± ${(l1.perRunStats.lengthComplianceRate.stdev * 100).toFixed(1)}% |`,
    `| 平均字数（含标点 / 净字数） | ${l1.avgCharsWithPunct} / ${l1.avgCharsWithoutPunct} | 净字数 ${l1.perRunStats.avgCharsWithoutPunct.mean.toFixed(0)} ± ${l1.perRunStats.avgCharsWithoutPunct.stdev.toFixed(0)} |`,
    `| 跨章 5-gram 重合率 | ${l1.avgMaxChapterOverlap} (句 ${l1.totalOverlappingSentences} / 段 ${l1.totalOverlappingParagraphs}) | ${l1.perRunStats.avgMaxChapterOverlap.mean.toFixed(4)} ± ${l1.perRunStats.avgMaxChapterOverlap.stdev.toFixed(4)} |`,
    `| 开篇 / 结尾结构重合度 (4-gram) | ${l1.avgOpeningOverlap} / ${l1.avgEndingOverlap} | - |`,
    `| 范文防抄袭（最大 5-gram / LCS / 告警） | ${l1.maxExemplarOverlap} / ${l1.maxExemplarLcsChars} 字 / ${l1.copyAlerts} | - |`,
    `| 高频套话 / 委婉词 / 机械报数 / 略写 | ${l1.totalClicheHits} / ${l1.euphemismCount} / ${l1.countingViolations} / ${l1.perfunctoryCount} | - |`,
    `| 伤势一致性告警 / 非执行章违规动刑 | ${l1.ledgerConsistencyCount} / ${l1.unwantedExecutionViolations} | - |`,
    `| 羞耻·触感·生理密度（每千净字） | ${l1.avgCueDensityPer1kChars} (羞耻 ${l1.avgShameCueCount} · 触感 ${l1.avgSensoryCueCount} · 生理 ${l1.avgBodilyCueCount}) | ${l1.perRunStats.avgCueDensityPer1kChars.mean.toFixed(2)} ± ${l1.perRunStats.avgCueDensityPer1kChars.stdev.toFixed(2)} |`,
    `| 落刑锚点 / 生理反应覆盖率（仅执行章） | ${(l1.executionAnchorRate * 100).toFixed(1)}% / ${(l1.bodilyReactionRate * 100).toFixed(1)}% | - |`,
    `| 对话占比 | ${(l1.avgDialogueRatio * 100).toFixed(1)}% | - |`,
    '',
  ]

  if (l2) {
    lines.push('## L2 独立裁判打分与语义核查')
    lines.push('')
    lines.push(
      `- **Judge**: \`${l2.judgeProvider}/${l2.judgeModel}\` | **Independent**: \`${l2.isIndependent}\` | **Quote Verification**: ${l2.verifiedQuotes}/${l2.totalQuotes} (${(l2.quoteVerificationRate * 100).toFixed(1)}%)`,
    )
    lines.push(
      `- **语义指令遵循**: ${l2.semanticPassed}/${l2.semanticTotal} (${(l2.semanticPassRate * 100).toFixed(1)}%) | **综合均分**: ${l2.avgOverallScore} / 10`,
    )
    lines.push('')
    lines.push('| 维度 | 均分 (1-10) |')
    lines.push('| :--- | :--- |')
    for (const dim of RUBRIC_DIMENSIONS) {
      lines.push(`| ${RUBRIC_DIMENSION_LABELS[dim]} | ${l2.avgDimensionScores[dim]} |`)
    }
    lines.push('')
  }

  lines.push('## 分章明细')
  lines.push('')
  lines.push('| 场景 | 轮次 | 章 | 节拍 | 含标点字数 | 长度合规 | 硬约束 | 线索密度/千字 | 重合率 | 正文文件 |')
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |')
  for (const ch of report.chapters) {
    const failed = ch.l1.failedHardCheckLabels.length > 0 ? ` (失:${ch.l1.failedHardCheckLabels.join(',')})` : ''
    lines.push(
      `| ${ch.scenarioId} | r${ch.run} | ch${ch.chapter} | ${ch.beat} | ${ch.l1.charsWithPunct} | ${ch.l1.lengthStatus} | ${ch.l1.passedHardChecks}/${ch.l1.totalHardChecks}${failed} | ${ch.l1.cueDensityPer1kChars} | ${ch.l1.maxCrossChapterOverlap} | \`${ch.proseFile}\` |`,
    )
  }
  lines.push('')
  return lines.join('\n')
}

interface NormalizedCompareView {
  label: string
  model: string
  schemaVersion: number
  chapterCount: number
  avgMaxChapterOverlap: number
  totalOverlappingSentences: number
  totalOverlappingParagraphs: number
  totalClicheHits: number
  maxExemplarOverlap: number
  maxExemplarLcsChars: number
  copyAlerts: number
  hardRateText: string
  euphemismCount: number
  countingViolations: number
  perfunctoryCount: number
  executionAnchorRate: number
  bodilyReactionRate: number
  avgCharsWithoutPunct: number
  lengthComplianceText: string
  cueDensityText: string
  unwantedExecText: string
  l2OverallText: string
  l2SemanticText: string
}

function normalizeReportForCompare(raw: LegacyReportV1 | DisciplineBenchmarkReportV2): NormalizedCompareView {
  if (raw.schemaVersion === 2) {
    const l1 = raw.summary.l1
    const l2 = raw.summary.l2
    return {
      label: raw.label,
      model: raw.model,
      schemaVersion: 2,
      chapterCount: l1.chapterCount,
      avgMaxChapterOverlap: l1.avgMaxChapterOverlap,
      totalOverlappingSentences: l1.totalOverlappingSentences,
      totalOverlappingParagraphs: l1.totalOverlappingParagraphs,
      totalClicheHits: l1.totalClicheHits,
      maxExemplarOverlap: l1.maxExemplarOverlap,
      maxExemplarLcsChars: l1.maxExemplarLcsChars,
      copyAlerts: l1.copyAlerts,
      hardRateText: `${l1.passedHardChecks}/${l1.totalHardChecks} (${(l1.hardCheckPassRate * 100).toFixed(1)}%)`,
      euphemismCount: l1.euphemismCount,
      countingViolations: l1.countingViolations,
      perfunctoryCount: l1.perfunctoryCount,
      executionAnchorRate: l1.executionAnchorRate,
      bodilyReactionRate: l1.bodilyReactionRate,
      avgCharsWithoutPunct: l1.avgCharsWithoutPunct,
      lengthComplianceText: `${(l1.lengthComplianceRate * 100).toFixed(1)}% (超长 ${l1.lengthOverflowCount})`,
      cueDensityText: `${l1.avgCueDensityPer1kChars}/千字`,
      unwantedExecText: String(l1.unwantedExecutionViolations),
      l2OverallText: l2 ? `${l2.avgOverallScore}/10 (${l2.judgeModel})` : '未跑L2',
      l2SemanticText: l2 ? `${l2.semanticPassed}/${l2.semanticTotal} (${(l2.semanticPassRate * 100).toFixed(1)}%)` : '未跑L2',
    }
  }
  const s = raw.summary
  return {
    label: raw.label,
    model: raw.model,
    schemaVersion: 1,
    chapterCount: s.chapterCount,
    avgMaxChapterOverlap: s.avgMaxChapterOverlap,
    totalOverlappingSentences: s.totalOverlappingSentences,
    totalOverlappingParagraphs: s.totalOverlappingParagraphs,
    totalClicheHits: s.totalClicheHits,
    maxExemplarOverlap: s.maxExemplarOverlap,
    maxExemplarLcsChars: s.maxExemplarLcsChars,
    copyAlerts: s.copyAlerts,
    hardRateText: `${s.passedDirectives}/${s.totalDirectives} (${(s.directivePassRate * 100).toFixed(1)}%)`,
    euphemismCount: s.euphemismCount,
    countingViolations: s.countingViolations,
    perfunctoryCount: s.perfunctoryCount,
    executionAnchorRate: s.executionAnchorRate,
    bodilyReactionRate: s.bodilyReactionRate,
    avgCharsWithoutPunct: s.avgCharsWithoutPunct,
    lengthComplianceText: 'v1无记录',
    cueDensityText: 'v1无记录',
    unwantedExecText: 'v1无记录',
    l2OverallText: 'v1无记录',
    l2SemanticText: 'v1无记录',
  }
}

export function compareReports(beforePath: string, afterPath: string): void {
  const before = normalizeReportForCompare(JSON.parse(fs.readFileSync(beforePath, 'utf8')))
  const after = normalizeReportForCompare(JSON.parse(fs.readFileSync(afterPath, 'utf8')))
  const rows: [string, string | number, string | number][] = [
    ['Schema / 样本章数', `v${before.schemaVersion} (${before.chapterCount}章)`, `v${after.schemaVersion} (${after.chapterCount}章)`],
    ['跨章重复率 - 平均5-gram重合率', before.avgMaxChapterOverlap, after.avgMaxChapterOverlap],
    ['跨章重复率 - 句式 / 段落 / 套话', `${before.totalOverlappingSentences} / ${before.totalOverlappingParagraphs} / ${before.totalClicheHits}`, `${after.totalOverlappingSentences} / ${after.totalOverlappingParagraphs} / ${after.totalClicheHits}`],
    ['范文防抄袭 - 最大5-gram / LCS / 告警', `${before.maxExemplarOverlap} / ${before.maxExemplarLcsChars} / ${before.copyAlerts}`, `${after.maxExemplarOverlap} / ${after.maxExemplarLcsChars} / ${after.copyAlerts}`],
    ['硬约束命中率', before.hardRateText, after.hardRateText],
    ['篇幅合规率', before.lengthComplianceText, after.lengthComplianceText],
    ['训诫味道 - 委婉词 / 报数 / 略写', `${before.euphemismCount} / ${before.countingViolations} / ${before.perfunctoryCount}`, `${after.euphemismCount} / ${after.countingViolations} / ${after.perfunctoryCount}`],
    ['训诫味道 - 落刑 / 生理反应覆盖率', `${before.executionAnchorRate} / ${before.bodilyReactionRate}`, `${after.executionAnchorRate} / ${after.bodilyReactionRate}`],
    ['训诫味道 - 线索密度（每千净字）', before.cueDensityText, after.cueDensityText],
    ['非执行章违规动刑数', before.unwantedExecText, after.unwantedExecText],
    ['平均净字数', before.avgCharsWithoutPunct, after.avgCharsWithoutPunct],
    ['L2 裁判综合均分', before.l2OverallText, after.l2OverallText],
    ['L2 语义指令遵循', before.l2SemanticText, after.l2SemanticText],
  ]
  console.log(`\n对比报告: [${before.label}] (${before.model}) vs [${after.label}] (${after.model})`)
  console.log('='.repeat(92))
  for (const [metric, a, b] of rows) {
    console.log(`${metric.padEnd(36)} | before: ${String(a).padEnd(22)} | after: ${b}`)
  }
  console.log('='.repeat(92))
}

function createDryRunMockPairwiseResult(
  scenario: BenchmarkScenario,
  chapterSpec: BenchmarkChapterSpec,
  proseA: string,
  proseB: string,
): PairwiseChapterResult {
  const lenA = Array.from(proseA).length
  const lenB = Array.from(proseB).length
  const winner: 'A' | 'B' | 'tie' = lenA === lenB ? 'tie' : lenA >= lenB ? 'A' : 'B'
  const decision = {
    winner,
    confidence: 'high' as const,
    positionBias: false,
    pass1Winner: winner,
    pass2MappedWinner: winner,
  }
  const dimensions = {} as Record<RubricDimensionKey, typeof decision>
  for (const dim of RUBRIC_DIMENSIONS) {
    dimensions[dim] = { ...decision }
  }
  const token: '甲' | '乙' | '平' = winner === 'A' ? '甲' : winner === 'B' ? '乙' : '平'
  const tokenSwapped: '甲' | '乙' | '平' = winner === 'A' ? '乙' : winner === 'B' ? '甲' : '平'
  const makeRaw = (w: '甲' | '乙' | '平') => ({
    dimensions: {
      shameAndPressure: { winner: w, reason: 'dry-run mock' },
      punishmentCraft: { winner: w, reason: 'dry-run mock' },
      lecturePersonalization: { winner: w, reason: 'dry-run mock' },
      plotAndContinuity: { winner: w, reason: 'dry-run mock' },
      proseNaturalness: { winner: w, reason: 'dry-run mock' },
    },
    overall: { winner: w, quoteFromWinner: '', reason: 'dry-run mock' },
  })
  return {
    scenarioId: scenario.id,
    chapter: chapterSpec.chapter,
    title: chapterSpec.title,
    beat: chapterSpec.beat,
    judgeProvider: 'opencode',
    judgeModel: 'dry-run-mock-judge',
    isIndependent: false,
    overall: decision,
    dimensions,
    pass1Raw: makeRaw(token),
    pass2Raw: makeRaw(tokenSwapped),
    quoteAudit: { verifiedCount: 0, totalCount: 0, unverifiedQuotes: [] },
  }
}

function createFallbackErrorPairwiseResult(
  judge: ResolvedJudgeModel,
  scenario: BenchmarkScenario,
  chapterSpec: BenchmarkChapterSpec,
  err: unknown,
): PairwiseChapterResult {
  const decision = {
    winner: 'tie' as const,
    confidence: 'bias' as const,
    positionBias: true,
    pass1Winner: 'tie' as const,
    pass2MappedWinner: 'tie' as const,
  }
  const dimensions = {} as Record<RubricDimensionKey, typeof decision>
  for (const dim of RUBRIC_DIMENSIONS) {
    dimensions[dim] = { ...decision }
  }
  const reasonText = String(err).slice(0, 260) || 'judge error'
  const makeRaw = () => ({
    dimensions: {
      shameAndPressure: { winner: '平' as const, reason: reasonText },
      punishmentCraft: { winner: '平' as const, reason: reasonText },
      lecturePersonalization: { winner: '平' as const, reason: reasonText },
      plotAndContinuity: { winner: '平' as const, reason: reasonText },
      proseNaturalness: { winner: '平' as const, reason: reasonText },
    },
    overall: { winner: '平' as const, quoteFromWinner: '', reason: reasonText },
  })
  return {
    scenarioId: scenario.id,
    chapter: chapterSpec.chapter,
    title: chapterSpec.title,
    beat: chapterSpec.beat,
    judgeProvider: judge.provider,
    judgeModel: judge.modelName,
    isIndependent: judge.isIndependent,
    overall: decision,
    dimensions,
    pass1Raw: makeRaw(),
    pass2Raw: makeRaw(),
    quoteAudit: { verifiedCount: 0, totalCount: 0, unverifiedQuotes: [] },
    refused: err instanceof JudgeRefusalError,
    error: String(err).slice(0, 400),
  }
}

async function runCompareAB(params: {
  reportAPath: string
  reportBPath: string
  outDir: string
  isDryRun: boolean
  isResume?: boolean
  judgeProvider?: string
  judgeModel?: string
}) {
  const reportA = JSON.parse(fs.readFileSync(params.reportAPath, 'utf8')) as DisciplineBenchmarkReportV2
  const reportB = JSON.parse(fs.readFileSync(params.reportBPath, 'utf8')) as DisciplineBenchmarkReportV2
  if (reportA.schemaVersion !== 2 || reportB.schemaVersion !== 2) {
    throw new Error('--compare-ab requires two schemaVersion=2 reports containing chapter prose.')
  }

  const mapB = new Map<string, ChapterBenchmarkEntry>()
  for (const ch of reportB.chapters) {
    mapB.set(`${ch.scenarioId}::r${ch.run}::ch${ch.chapter}`, ch)
  }

  const matched: { a: ChapterBenchmarkEntry; b: ChapterBenchmarkEntry; scenario: BenchmarkScenario; spec: BenchmarkChapterSpec }[] = []
  for (const chA of reportA.chapters) {
    const key = `${chA.scenarioId}::r${chA.run}::ch${chA.chapter}`
    const chB = mapB.get(key)
    if (!chB) continue
    const scenario = BENCHMARK_SCENARIOS.find(s => s.id === chA.scenarioId)
    const spec = scenario?.chapters.find(c => c.chapter === chA.chapter)
    if (scenario && spec) {
      matched.push({ a: chA, b: chB, scenario, spec })
    }
  }
  if (matched.length === 0) {
    throw new Error('No matching (scenarioId, run, chapter) entries found between report A and report B.')
  }

  let judge: ResolvedJudgeModel | null = null
  if (!params.isDryRun) {
    judge = resolveJudgeModel({ provider: params.judgeProvider, model: params.judgeModel })
  }

  const pairsDir = path.join(params.outDir, 'pairs')
  fs.mkdirSync(pairsDir, { recursive: true })

  const results = new Array<PairwiseChapterResult>(matched.length)
  const blindInputs: BlindReviewPairInput[] = matched.map(item => ({
    scenarioId: item.scenario.id,
    scenarioName: item.scenario.name,
    chapter: item.spec.chapter,
    title: item.spec.title,
    beat: item.spec.beat,
    instruction: item.spec.instruction,
    proseA: item.a.prose,
    proseB: item.b.prose,
    labelA: reportA.label,
    labelB: reportB.label,
  }))

  let nextIdx = 0
  const concurrency = params.isDryRun ? 1 : 3
  const workers = Array.from({ length: Math.min(concurrency, matched.length) }, async () => {
    while (nextIdx < matched.length) {
      const i = nextIdx++
      const item = matched[i]
      const pairPath = path.join(pairsDir, `${item.scenario.id}-r${item.a.run}-ch${item.spec.chapter}.json`)
      if (params.isResume && fs.existsSync(pairPath)) {
        const cached = JSON.parse(fs.readFileSync(pairPath, 'utf8')) as PairwiseChapterResult
        results[i] = cached
        console.log(`[ab-resume] ${i + 1}/${matched.length} ${item.scenario.id} ch${item.spec.chapter} -> ${cached.overall.winner}`)
        continue
      }

      const t0 = Date.now()
      let res: PairwiseChapterResult
      if (params.isDryRun) {
        res = createDryRunMockPairwiseResult(item.scenario, item.spec, item.a.prose, item.b.prose)
      } else {
        try {
          res = await judgePairwiseChapter({
            judge: judge!,
            scenario: item.scenario,
            chapterSpec: item.spec,
            proseA: item.a.prose,
            proseB: item.b.prose,
          })
        } catch (err) {
          console.warn(
            `[ab-fallback] ${i + 1}/${matched.length} ${item.scenario.id} ch${item.spec.chapter} failed (${err instanceof JudgeRefusalError ? 'refused' : 'error'}): ${String(err).slice(0, 140)}`,
          )
          res = createFallbackErrorPairwiseResult(judge!, item.scenario, item.spec, err)
        }
      }
      results[i] = res
      if (!params.isDryRun) {
        fs.writeFileSync(pairPath, JSON.stringify(res, null, 2), 'utf8')
        console.log(
          `[ab] ${i + 1}/${matched.length} ${item.scenario.id} ch${item.spec.chapter} -> winner=${res.overall.winner} (${res.overall.confidence}${res.refused ? ', refused' : ''}, ${Date.now() - t0}ms)`,
        )
      }
    }
  })
  await Promise.all(workers)

  const overallCounts = {
    A: results.filter(r => r.overall.winner === 'A').length,
    B: results.filter(r => r.overall.winner === 'B').length,
    tie: results.filter(r => r.overall.winner === 'tie').length,
    bias: results.filter(r => r.overall.positionBias).length,
    refused: results.filter(r => r.refused).length,
  }

  const dimensionCounts: Record<RubricDimensionKey, { A: number; B: number; tie: number; bias: number }> = {
    shameAndPressure: { A: 0, B: 0, tie: 0, bias: 0 },
    punishmentCraft: { A: 0, B: 0, tie: 0, bias: 0 },
    lecturePersonalization: { A: 0, B: 0, tie: 0, bias: 0 },
    plotAndContinuity: { A: 0, B: 0, tie: 0, bias: 0 },
    proseNaturalness: { A: 0, B: 0, tie: 0, bias: 0 },
  }
  for (const res of results) {
    for (const dim of RUBRIC_DIMENSIONS) {
      const dec = res.dimensions[dim]
      dimensionCounts[dim][dec.winner]++
      if (dec.positionBias) dimensionCounts[dim].bias++
    }
  }

  fs.mkdirSync(params.outDir, { recursive: true })
  const abReport = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    dryRun: params.isDryRun,
    labelA: reportA.label,
    labelB: reportB.label,
    modelA: reportA.model,
    modelB: reportB.model,
    judgeProvider: results[0].judgeProvider,
    judgeModel: results[0].judgeModel,
    isIndependent: results[0].isIndependent,
    pairCount: results.length,
    overallCounts,
    dimensionCounts,
    pairs: results,
  }

  const summaryLines = [
    `# Pairwise Double-Blind A/B Report: ${reportA.label} (A) vs ${reportB.label} (B)`,
    '',
    `- **Judge**: \`${abReport.judgeProvider}/${abReport.judgeModel}\` | **Independent**: \`${abReport.isIndependent}\` | **Pairs**: ${abReport.pairCount}${overallCounts.refused > 0 ? ` (拒评 ${overallCounts.refused})` : ''}`,
    `- **Overall**: A (${reportA.label}) 胜 ${overallCounts.A} / B (${reportB.label}) 胜 ${overallCounts.B} / 平局 ${overallCounts.tie}（位置偏置冲突 ${overallCounts.bias}）`,
    '',
    '| 维度 | A 胜 | B 胜 | 平局 | 位置偏置冲突 |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...RUBRIC_DIMENSIONS.map(
      dim =>
        `| ${RUBRIC_DIMENSION_LABELS[dim]} | ${dimensionCounts[dim].A} | ${dimensionCounts[dim].B} | ${dimensionCounts[dim].tie} | ${dimensionCounts[dim].bias} |`,
    ),
    '',
    '## 分章裁决',
    '',
    '| 场景 | 章 | 节拍 | 综合胜出 | 置信度 | 位置偏置 | 备注 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    ...results.map(
      r =>
        `| ${r.scenarioId} | ch${r.chapter} | ${r.beat} | ${r.overall.winner} | ${r.overall.confidence} | ${r.overall.positionBias} | ${r.refused ? '裁判拒评' : r.error ? '异常' : '-'} |`,
    ),
    '',
  ]

  const abReportPath = path.join(params.outDir, 'ab-report.json')
  const abSummaryPath = path.join(params.outDir, 'ab-summary.md')
  const blindPacketPath = path.join(params.outDir, 'blind-review-packet.md')

  fs.writeFileSync(abReportPath, JSON.stringify(abReport, null, 2), 'utf8')
  fs.writeFileSync(abSummaryPath, summaryLines.join('\n'), 'utf8')
  fs.writeFileSync(blindPacketPath, buildBlindReviewPacket(blindInputs), 'utf8')

  console.log(
    JSON.stringify(
      {
        abReportPath,
        abSummaryPath,
        blindPacketPath,
        overallCounts,
      },
      null,
      2,
    ),
  )
}

function selectScenarios(args: {
  suiteArg?: string
  scenarioArg?: string
  chaptersCap?: number
  isDryRun: boolean
}): { suite: 'quick' | 'full' | 'custom'; items: { scenario: BenchmarkScenario; chapters: BenchmarkChapterSpec[] }[] } {
  if (args.scenarioArg) {
    const found = BENCHMARK_SCENARIOS.find(s => s.id === args.scenarioArg)
    if (!found) {
      throw new Error(
        `Unknown scenario "${args.scenarioArg}". Available: ${BENCHMARK_SCENARIOS.map(s => s.id).join(', ')}`,
      )
    }
    const cap = args.chaptersCap ? Math.min(found.chapters.length, Math.max(1, args.chaptersCap)) : found.chapters.length
    return { suite: 'custom', items: [{ scenario: found, chapters: found.chapters.slice(0, cap) }] }
  }

  const suite: 'quick' | 'full' =
    args.suiteArg === 'full' ? 'full' : args.suiteArg === 'quick' ? 'quick' : args.isDryRun ? 'full' : 'quick'

  if (suite === 'quick') {
    const first = BENCHMARK_SCENARIOS[0]
    const cap = args.chaptersCap ? Math.min(first.chapters.length, Math.max(1, args.chaptersCap)) : 3
    return { suite: 'quick', items: [{ scenario: first, chapters: first.chapters.slice(0, cap) }] }
  }

  return {
    suite: 'full',
    items: BENCHMARK_SCENARIOS.map(s => {
      const cap = args.chaptersCap ? Math.min(s.chapters.length, Math.max(1, args.chaptersCap)) : s.chapters.length
      return { scenario: s, chapters: s.chapters.slice(0, cap) }
    }),
  }
}

async function main() {
  const args = process.argv.slice(2)
  const getArg = (flag: string) => {
    const idx = args.indexOf(flag)
    return idx >= 0 ? args[idx + 1] : undefined
  }

  const compareIdx = args.indexOf('--compare')
  if (compareIdx >= 0) {
    const beforePath = args[compareIdx + 1]
    const afterPath = args[compareIdx + 2]
    if (!beforePath || !afterPath) {
      throw new Error('Usage: --compare <before.json> <after.json>')
    }
    compareReports(path.resolve(beforePath), path.resolve(afterPath))
    return
  }

  const isDryRun = args.includes('--dry-run')
  const judgeProvider = getArg('--judge-provider')
  const judgeModel = getArg('--judge-model')

  const compareAbIdx = args.indexOf('--compare-ab')
  if (compareAbIdx >= 0) {
    const reportAPath = args[compareAbIdx + 1]
    const reportBPath = args[compareAbIdx + 2]
    if (!reportAPath || !reportBPath) {
      throw new Error('Usage: --compare-ab <reportA.json> <reportB.json> [--out-dir <dir>] [--dry-run]')
    }
    const outDir = path.resolve(getArg('--out-dir') ?? `.test-artifacts/discipline-bench/ab-${Date.now()}`)
    await runCompareAB({
      reportAPath: path.resolve(reportAPath),
      reportBPath: path.resolve(reportBPath),
      outDir,
      isDryRun,
      isResume: args.includes('--resume'),
      judgeProvider,
      judgeModel,
    })
    return
  }

  const isLive = args.includes('--live')
  const isBaseline = args.includes('--baseline')
  const enableJudge = args.includes('--judge')
  const isResume = args.includes('--resume')
  if (!isDryRun && !isLive) {
    console.log(
      [
        'Usage:',
        '  npx tsx scripts/eval-discipline-live.ts --dry-run [--suite quick|full] [--runs 1] [--out-dir <dir>]',
        '  npx tsx scripts/eval-discipline-live.ts --live [--baseline] [--suite quick|full] [--scenario <id>] [--runs 1] [--judge] [--resume] [--label after]',
        '  npx tsx scripts/eval-discipline-live.ts --compare <before.json> <after.json>',
        '  npx tsx scripts/eval-discipline-live.ts --compare-ab <reportA.json> <reportB.json> [--out-dir <dir>] [--dry-run]',
      ].join('\n'),
    )
    process.exit(1)
  }

  const chaptersCapRaw = getArg('--chapters')
  const chaptersCap = chaptersCapRaw ? Number(chaptersCapRaw) : undefined
  const runs = Math.max(1, Number(getArg('--runs') ?? 1))
  const label = getArg('--label') ?? (isDryRun ? 'dry-run-v2' : isBaseline ? 'baseline-v2' : 'live-v2')
  const outDir = path.resolve(getArg('--out-dir') ?? `.test-artifacts/discipline-bench/${label}-${Date.now()}`)
  const chaptersDir = path.join(outDir, 'chapters')
  fs.mkdirSync(chaptersDir, { recursive: true })

  const { suite, items } = selectScenarios({
    suiteArg: getArg('--suite'),
    scenarioArg: getArg('--scenario'),
    chaptersCap,
    isDryRun,
  })

  const prompts = getPromptProvider('zh')
  let modelName = 'offline-fixture'
  let liveModelInfo: Awaited<ReturnType<typeof resolveEvalModel>> | null = null
  if (isLive) {
    liveModelInfo = await resolveEvalModel()
    modelName = liveModelInfo.modelName
  }

  let judge: ResolvedJudgeModel | null = null
  if (isLive && enableJudge) {
    judge = resolveJudgeModel({ provider: judgeProvider, model: judgeModel })
  }

  const entries: ChapterBenchmarkEntry[] = []

  for (let run = 1; run <= runs; run++) {
    for (const { scenario, chapters } of items) {
      const initialPlans = chapters.map(ch => ({
        chapter: ch.chapter,
        objective: ch.title,
        beats: ch.spec
          ? [ch.spec.trigger, ch.spec.intensityArc, ch.spec.turningPoint ?? ch.spec.aftermathState]
          : [ch.title, ch.instruction.slice(0, 140)],
        requiredPayoffs: [],
        disciplineBeat: ch.beat,
        ...(ch.spec ? { disciplineSpec: ch.spec } : {}),
      }))

      const state: SerialState = initialSerialState(
        scenario.pov,
        scenario.protagonist,
        scenario.goal,
        initialPlans,
        { dueChapter: chapters.length },
      )
      const priorChapters: RecentChapterProse[] = []

      for (let idx = 0; idx < chapters.length; idx++) {
        const chSpec = chapters[idx]
        const checkpointPath = path.join(chaptersDir, `${scenario.id}-r${run}-ch${chSpec.chapter}.json`)
        if (isResume && fs.existsSync(checkpointPath)) {
          const cached = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as ChapterBenchmarkEntry
          if (!enableJudge || cached.l2) {
            entries.push(cached)
            priorChapters.push({ chapter: chSpec.chapter, content: cached.prose })
            const observedCached = extractObservedDisciplineLog(chSpec, cached.prose, scenario)
            if (observedCached.logEntry) state.disciplineLog.push(observedCached.logEntry)
            if (observedCached.injuryEntry) state.injuries.push(observedCached.injuryEntry)
            console.log(`[bench-resume] ${label} ${scenario.id} r${run} ch${chSpec.chapter} loaded from checkpoint`)
            continue
          }
        }

        const chStart = Date.now()
        let prose = scenario.dryRunProse[chSpec.chapter - 1] ?? ''
        let polishInfo = { triggered: false, changed: false, polishMs: 0 }

        if (isLive && liveModelInfo) {
          const isExecutionChapter = chSpec.beat === 'scene'
          const chapterPlanText = isBaseline
            ? undefined
            : formatChapterPlanForWriting(state, chSpec.chapter, {
                locale: 'zh',
                negatesPunishment: !isExecutionChapter,
              })
          const prompt = prompts.buildGenerationPrompt({
            premise: scenario.premise,
            longTermOutline: '',
            loreText: '',
            priorText: priorChapters.at(-1)?.content ?? '',
            instruction: chSpec.instruction,
            variantInstruction: '',
            sequence: chSpec.chapter,
            lengthRange: chSpec.lengthRange,
            storyLength: 'long',
            chapterPlanText,
            activeDirections: chSpec.instruction,
            disciplineSpec: isBaseline ? undefined : chSpec.spec,
            hasExplicitInstruction: true,
          })
          const system = prompts.getSystemPrompt({
            sequence: chSpec.chapter,
            requireExecution: isExecutionChapter,
            recentDisciplineLog: isBaseline ? [] : state.disciplineLog,
          })

          let genText = ''
          let genErr: unknown
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const gen = await generateText({
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                model: liveModelInfo.model as any,
                system,
                prompt,
                temperature: DEFAULT_GENERATION_TEMPERATURE,
                maxRetries: 1,
                abortSignal: AbortSignal.timeout(180_000),
              })
              genText = gen.text.trim()
              break
            } catch (err) {
              genErr = err
              console.warn(`[gen-retry] ${scenario.id} ch${chSpec.chapter} attempt ${attempt}/3 failed: ${String(err).slice(0, 140)}`)
            }
          }
          if (!genText) throw genErr
          prose = genText

          if (!isBaseline) {
            const polishRes = await polishSpChapterDraft({
              draftText: prose,
              mode: 'hybrid',
              locale: 'zh',
              sequence: chSpec.chapter,
              state,
              priorEnding: priorChapters.at(-1)?.content.slice(-300) ?? '',
              recentChapters: priorChapters,
              expectExecution: isExecutionChapter,
              disciplineSpec: chSpec.spec,
              directions: [chSpec.instruction],
              getPolishModel: async () => liveModelInfo!,
            })
            if (polishRes.changed) prose = polishRes.text
            polishInfo = {
              triggered: polishRes.triggered,
              changed: polishRes.changed,
              polishMs: polishRes.polishMs,
            }
          }
        }

        const l1 = evaluateChapterL1({
          scenarioId: scenario.id,
          run,
          chapterSpec: chSpec,
          prose,
          priorChapters,
          polishInfo,
          state,
        })

        let l2: ChapterL2RubricResult | undefined
        if (judge) {
          const priorSummary = priorChapters.at(-1)?.content.slice(-300) ?? ''
          l2 = await judgeChapterRubric({
            judge,
            scenario,
            chapterSpec: chSpec,
            prose,
            priorSummary,
          })
        }

        const proseRelPath = `chapters/${scenario.id}-r${run}-ch${chSpec.chapter}.md`
        const chapterMarkdown = [
          `# ${scenario.name} · ${chSpec.title}`,
          '',
          `- **Scenario**: \`${scenario.id}\` | **Run**: ${run} | **Chapter**: ${chSpec.chapter} | **Beat**: \`${chSpec.beat}\``,
          `- **Chars**: ${l1.charsWithPunct} (净 ${l1.charsWithoutPunct}) | **Length Status**: \`${l1.lengthStatus}\` | **Hard Checks**: ${l1.passedHardChecks}/${l1.totalHardChecks}`,
          '',
          `> **Instruction**: ${chSpec.instruction}`,
          '',
          '---',
          '',
          prose,
          '',
        ].join('\n')
        fs.writeFileSync(path.join(outDir, proseRelPath), chapterMarkdown, 'utf8')

        const entry: ChapterBenchmarkEntry = {
          scenarioId: scenario.id,
          scenarioName: scenario.name,
          run,
          chapter: chSpec.chapter,
          title: chSpec.title,
          beat: chSpec.beat,
          proseFile: proseRelPath,
          prose,
          l1,
          ...(l2 ? { l2 } : {}),
        }
        entries.push(entry)
        if (isLive) {
          fs.writeFileSync(checkpointPath, JSON.stringify(entry, null, 2), 'utf8')
          console.log(
            `[bench] ${label} ${scenario.id} r${run} ch${chSpec.chapter} done (${l1.charsWithPunct} chars, ${Date.now() - chStart}ms${l2 ? `, L2=${l2.overallScore}` : ''})`,
          )
        }

        priorChapters.push({ chapter: chSpec.chapter, content: prose })
        const observed = extractObservedDisciplineLog(chSpec, prose, scenario)
        if (observed.logEntry) state.disciplineLog.push(observed.logEntry)
        if (observed.injuryEntry) state.injuries.push(observed.injuryEntry)
      }
    }
  }

  const l1Summary = summarizeBenchmarkL1(entries.map(e => e.l1))
  const l2Summary = summarizeL2(entries)
  const report: DisciplineBenchmarkReportV2 = {
    schemaVersion: 2,
    mode: isDryRun ? 'dry-run' : 'live',
    suite,
    label,
    baseline: isBaseline,
    runs,
    createdAt: new Date().toISOString(),
    model: modelName,
    outDir,
    chapters: entries,
    summary: {
      l1: l1Summary,
      ...(l2Summary ? { l2: l2Summary } : {}),
    },
  }

  const reportPath = path.join(outDir, 'report.json')
  const summaryPath = path.join(outDir, 'summary.md')
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8')
  fs.writeFileSync(summaryPath, buildSummaryMarkdown(report), 'utf8')

  console.log(
    JSON.stringify(
      {
        reportPath,
        summaryPath,
        chaptersDir,
        summary: report.summary,
      },
      null,
      2,
    ),
  )
}

const isDirectEntry = process.argv[1] && path.basename(process.argv[1]).includes('eval-discipline-live')
if (isDirectEntry) {
  void main()
}
