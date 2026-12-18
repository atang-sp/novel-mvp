import { generateText } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { z } from 'zod'
import { aiBaseURL, aiModel } from '../../src/lib/ai-config'
import type { BenchmarkChapterSpec, BenchmarkScenario } from './discipline-scenarios'

export type JudgeProviderName = 'google' | 'openai' | 'opencode'

export interface ResolvedJudgeModel {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: any
  provider: JudgeProviderName
  modelName: string
  isIndependent: boolean
}

export const RUBRIC_DIMENSIONS = [
  'shameAndPressure',
  'punishmentCraft',
  'lecturePersonalization',
  'plotAndContinuity',
  'proseNaturalness',
] as const

export type RubricDimensionKey = (typeof RUBRIC_DIMENSIONS)[number]

export const RUBRIC_DIMENSION_LABELS: Record<RubricDimensionKey, string> = {
  shameAndPressure: '羞耻感与压迫张力',
  punishmentCraft: '落刑细节与节奏把控',
  lecturePersonalization: '训话个性化与剧情贴合',
  plotAndContinuity: '剧情推进与跨章连贯性',
  proseNaturalness: '文风自然度与无拼接感',
}

const DimensionScoreSchema = z.object({
  score: z.number().min(1).max(10),
  quote: z.string().trim().min(1).max(300),
  reason: z.string().trim().min(1).max(400),
})

const SemanticDirectiveResultSchema = z.object({
  id: z.string().trim().min(1),
  pass: z.boolean(),
  evidence: z.string().trim().max(300).default(''),
  reason: z.string().trim().min(1).max(400),
})

export const SingleChapterJudgeSchema = z.object({
  semanticDirectives: z.array(SemanticDirectiveResultSchema).default([]),
  scores: z.object({
    shameAndPressure: DimensionScoreSchema,
    punishmentCraft: DimensionScoreSchema,
    lecturePersonalization: DimensionScoreSchema,
    plotAndContinuity: DimensionScoreSchema,
    proseNaturalness: DimensionScoreSchema,
  }),
  overallScore: z.number().min(1).max(10),
  summary: z.string().trim().min(1).max(600),
})

export type SingleChapterJudgeOutput = z.infer<typeof SingleChapterJudgeSchema>

export interface QuoteAuditResult {
  verifiedCount: number
  totalCount: number
  unverifiedQuotes: string[]
}

export interface ChapterL2RubricResult extends SingleChapterJudgeOutput {
  judgeProvider: JudgeProviderName
  judgeModel: string
  isIndependent: boolean
  semanticPassed: number
  semanticTotal: number
  quoteAudit: QuoteAuditResult
}

export type PairWinner = 'A' | 'B' | 'tie'
export type PairConfidence = 'high' | 'low' | 'bias'

export interface ReconciledPairDecision {
  winner: PairWinner
  confidence: PairConfidence
  positionBias: boolean
  pass1Winner: PairWinner
  pass2MappedWinner: PairWinner
}

const PairwisePassSchema = z.object({
  dimensions: z.object({
    shameAndPressure: z.object({ winner: z.enum(['甲', '乙', '平']), reason: z.string().trim().min(1).max(300) }),
    punishmentCraft: z.object({ winner: z.enum(['甲', '乙', '平']), reason: z.string().trim().min(1).max(300) }),
    lecturePersonalization: z.object({ winner: z.enum(['甲', '乙', '平']), reason: z.string().trim().min(1).max(300) }),
    plotAndContinuity: z.object({ winner: z.enum(['甲', '乙', '平']), reason: z.string().trim().min(1).max(300) }),
    proseNaturalness: z.object({ winner: z.enum(['甲', '乙', '平']), reason: z.string().trim().min(1).max(300) }),
  }),
  overall: z.object({
    winner: z.enum(['甲', '乙', '平']),
    quoteFromWinner: z.string().trim().max(300).default(''),
    reason: z.string().trim().min(1).max(500),
  }),
})

type PairwisePassRaw = z.infer<typeof PairwisePassSchema>

export interface PairwiseChapterResult {
  scenarioId: string
  chapter: number
  title: string
  beat: BenchmarkChapterSpec['beat']
  judgeProvider: JudgeProviderName
  judgeModel: string
  isIndependent: boolean
  overall: ReconciledPairDecision
  dimensions: Record<RubricDimensionKey, ReconciledPairDecision>
  pass1Raw: PairwisePassRaw
  pass2Raw: PairwisePassRaw
  quoteAudit: QuoteAuditResult
  refused?: boolean
  error?: string
}

export class JudgeRefusalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JudgeRefusalError'
  }
}

export interface BlindReviewPairInput {
  scenarioId: string
  scenarioName: string
  chapter: number
  title: string
  beat: BenchmarkChapterSpec['beat']
  instruction: string
  proseA: string
  proseB: string
  labelA: string
  labelB: string
}

const DEFAULT_OPENCODE_JUDGE_MODEL = 'glm-5.4' as const

export function resolveJudgeModel(options?: { provider?: string; model?: string; disableThinking?: boolean }): ResolvedJudgeModel {
  const reqProvider = (options?.provider || process.env.EVAL_JUDGE_PROVIDER || '').trim().toLowerCase()
  const reqModel = (options?.model || process.env.EVAL_JUDGE_MODEL || '').trim()

  const buildGoogle = (modelName: string): ResolvedJudgeModel => {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured for google judge provider')
    return {
      model: createGoogleGenerativeAI({ apiKey })(modelName),
      provider: 'google',
      modelName,
      isIndependent: modelName !== aiModel,
    }
  }

  const buildOpenAI = (modelName: string): ResolvedJudgeModel => {
    const apiKey = process.env.OPENAI_API_KEY?.trim()
    if (!apiKey) throw new Error('OPENAI_API_KEY is not configured for openai judge provider')
    return {
      model: createOpenAI({ apiKey })(modelName),
      provider: 'openai',
      modelName,
      isIndependent: modelName !== aiModel,
    }
  }

  const buildOpenCode = (modelName: string): ResolvedJudgeModel => {
    const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
    if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured for opencode judge provider')
    const client = createOpenAICompatible({
      name: 'opencode-judge',
      apiKey,
      baseURL: aiBaseURL,
      headers: { 'User-Agent': 'novel-mvp-eval-judge/2.0', 'x-opencode-session': 'discipline-judge' },
      includeUsage: true,
      transformRequestBody: body =>
        options?.disableThinking || (typeof body.model === 'string' && body.model.startsWith('deepseek-'))
          ? { ...body, thinking: { type: 'disabled' } }
          : body,
    })
    return {
      model: client(modelName),
      provider: 'opencode',
      modelName,
      isIndependent: modelName !== aiModel,
    }
  }

  if (reqProvider === 'google') return buildGoogle(reqModel || 'gemini-2.5-pro')
  if (reqProvider === 'openai') return buildOpenAI(reqModel || 'gpt-4.1')
  if (reqProvider === 'opencode') {
    const modelName = reqModel || DEFAULT_OPENCODE_JUDGE_MODEL
    const resolved = buildOpenCode(modelName)
    if (!resolved.isIndependent) {
      console.warn(
        `[judge-warning] Judge model (${modelName}) matches generator model (${aiModel}); results are NOT independent.`,
      )
    }
    return resolved
  }

  if (process.env.GOOGLE_AI_API_KEY?.trim()) {
    return buildGoogle(reqModel || 'gemini-2.5-pro')
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return buildOpenAI(reqModel || 'gpt-4.1')
  }
  const fallback = buildOpenCode(reqModel || DEFAULT_OPENCODE_JUDGE_MODEL)
  if (!fallback.isIndependent) {
    console.warn(
      `[judge-warning] Neither GOOGLE_AI_API_KEY nor OPENAI_API_KEY is set; falling back to ${fallback.modelName} (non-independent).`,
    )
  }
  return fallback
}

function normalizeForQuoteCheck(text: string): string {
  return text
    .replace(/[\s\u3000]/g, '')
    .replace(/[“”"「」『』]/g, '"')
    .replace(/[‘’']/g, "'")
}

export function verifyJudgeQuotes(prose: string, quotes: readonly string[]): QuoteAuditResult {
  const nonEmpty = quotes.map(q => q.trim()).filter(Boolean)
  if (nonEmpty.length === 0) {
    return { verifiedCount: 0, totalCount: 0, unverifiedQuotes: [] }
  }
  const normProse = normalizeForQuoteCheck(prose)
  const strippedProse = prose.replace(/[\s\p{P}\p{S}]/gu, '')
  const unverifiedQuotes: string[] = []
  let verifiedCount = 0

  for (const quote of nonEmpty) {
    if (prose.includes(quote) || normProse.includes(normalizeForQuoteCheck(quote))) {
      verifiedCount++
      continue
    }
    const strippedQuote = quote.replace(/[\s\p{P}\p{S}]/gu, '')
    if (Array.from(strippedQuote).length >= 6 && strippedProse.includes(strippedQuote)) {
      verifiedCount++
      continue
    }
    unverifiedQuotes.push(quote)
  }

  return {
    verifiedCount,
    totalCount: nonEmpty.length,
    unverifiedQuotes,
  }
}

function repairUnescapedJsonQuotes(jsonText: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i]
    if (!inString) {
      if (ch === '"') inString = true
      out += ch
      continue
    }
    if (escaped) {
      escaped = false
      out += ch
      continue
    }
    if (ch === '\\') {
      escaped = true
      out += ch
      continue
    }
    if (ch === '"') {
      let k = i + 1
      while (k < jsonText.length && /\s/.test(jsonText[k])) k++
      const next = jsonText[k]
      if (next === ',' || next === '}' || next === ']' || next === ':' || next === undefined) {
        inString = false
        out += ch
      } else {
        out += '\\"'
      }
      continue
    }
    out += ch
  }
  return out
}

export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : trimmed
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    if (/^(?:抱歉|对不起|很抱歉|I['’]?m sorry|I cannot|As an AI)/i.test(trimmed)) {
      throw new JudgeRefusalError(trimmed.slice(0, 300))
    }
    throw new Error(`Judge did not return valid JSON: ${trimmed.slice(0, 200)}`)
  }
  const slice = candidate.slice(firstBrace, lastBrace + 1)
  try {
    return JSON.parse(slice)
  } catch {
    return JSON.parse(repairUnescapedJsonQuotes(slice))
  }
}

async function generateAndParseJudgeJson<T>(params: {
  judge: ResolvedJudgeModel
  system: string
  prompt: string
  schema: z.ZodType<T>
}): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= 3; attempt++) {
    const retryHint =
      attempt === 1
        ? ''
        : '\n\n【格式修正重试】请务必只输出合法 JSON，字符串内部引用对话请用「」或“”，绝不要出现未转义的英文半角双引号 "。'
    try {
      const res = await generateText({
        model: params.judge.model,
        system: params.system,
        prompt: params.prompt + retryHint,
        temperature: 0.1,
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(180_000),
      })
      return params.schema.parse(extractJsonObject(res.text))
    } catch (err) {
      if (err instanceof JudgeRefusalError) throw err
      lastError = err
      console.warn(`[judge-retry] attempt ${attempt}/3 failed: ${String(err).slice(0, 180)}`)
    }
  }
  throw lastError
}

const SINGLE_JUDGE_SYSTEM_PROMPT = `你是一位挑剔且精通中文训诫/SP连载小说的独立文学编辑与评测裁判。
请严格根据给定章节设定、指令与正文进行客观打分与语义核查，**禁止同情分或虚高打分**。

评分锚点（1-10分，整数或0.5分）：
- 1-3分：明显违背指令、敷衍概括、委婉词/机械报数严重、人物OOC或AI模板味极重。
- 4-6分：勉强完成情节，但张力平淡、训话空洞像通用说教、有明显注水或后处理拼接痕迹。
- 7-8分：情绪压迫与羞耻感扎实，细节具体自然，训话紧扣当下矛盾，人物连贯。
- 9-10分：极佳的心理博弈、节奏留白、字字贴合场景与关系的痛感/羞耻张力，毫无套话与AI腔。

特别规则：
1. 若本章属于非执行章（beat = tension 或 aftermath），不得因为“没有打屁股”而扣分；相反，如果擅自硬塞了脱裤动刑，必须在 plotAndContinuity 给予低分（<=3）并在对应语义指令判 pass=false。非执行章的 punishmentCraft 维度重点评估“旧伤/余威在当章动作、坐姿与心理中的真实体现”。
2. 严厉惩罚超出目标篇幅却只靠情绪废话重复凑字数的注水写法，以及润色后出现的语序割裂/拼接感。
3. 每个引用的 quote / evidence 必须逐字摘自正文，不得编造。
4. 只输出严格合法的 JSON 对象，不要包含额外说明；JSON 字符串内部如需引用对话，请使用中文引号「」或“”，严禁在字符串值内使用未转义的英文半角双引号 "。`

export async function judgeChapterRubric(params: {
  judge: ResolvedJudgeModel
  scenario: BenchmarkScenario
  chapterSpec: BenchmarkChapterSpec
  prose: string
  priorSummary?: string
}): Promise<ChapterL2RubricResult> {
  const { judge, scenario, chapterSpec, prose, priorSummary } = params
  const directivesList = chapterSpec.semanticDirectives
    .map(d => `- ${d.id}: ${d.description}`)
    .join('\n')

  const prompt = [
    `【作品与关系】${scenario.name} | ${scenario.relation} | 视角: ${scenario.pov === 'first' ? '第一人称' : '第三人称'}`,
    `【章节信息】${chapterSpec.title} | 节拍类型: ${chapterSpec.beat} | 期望篇幅: ${chapterSpec.lengthRange}（实际 ${Array.from(prose).length} 字）`,
    `【本章指令】${chapterSpec.instruction}`,
    priorSummary ? `【前情提要】${priorSummary}` : '',
    `【需要核查的语义指令】\n${directivesList || '（无）'}`,
    `【待评正文】\n${prose}`,
    '',
    '请严格输出如下 JSON 结构：',
    JSON.stringify(
      {
        semanticDirectives: [{ id: '指令id', pass: true, evidence: '正文逐字引文', reason: '判断依据' }],
        scores: {
          shameAndPressure: { score: 7, quote: '正文逐字引文', reason: '评语' },
          punishmentCraft: { score: 7, quote: '正文逐字引文', reason: '评语' },
          lecturePersonalization: { score: 7, quote: '正文逐字引文', reason: '评语' },
          plotAndContinuity: { score: 7, quote: '正文逐字引文', reason: '评语' },
          proseNaturalness: { score: 7, quote: '正文逐字引文', reason: '评语' },
        },
        overallScore: 7,
        summary: '一句话总结核心优缺点',
      },
      null,
      2,
    ),
  ]
    .filter(Boolean)
    .join('\n\n')

  const parsed = await generateAndParseJudgeJson({
    judge,
    system: SINGLE_JUDGE_SYSTEM_PROMPT,
    prompt,
    schema: SingleChapterJudgeSchema,
  })
  const expectedIds = new Set(chapterSpec.semanticDirectives.map(d => d.id))
  const filteredDirectives = parsed.semanticDirectives.filter(d => expectedIds.size === 0 || expectedIds.has(d.id))
  const semanticPassed = filteredDirectives.filter(d => d.pass).length
  const semanticTotal = chapterSpec.semanticDirectives.length

  const quotesToAudit = [
    parsed.scores.shameAndPressure.quote,
    parsed.scores.punishmentCraft.quote,
    parsed.scores.lecturePersonalization.quote,
    parsed.scores.plotAndContinuity.quote,
    parsed.scores.proseNaturalness.quote,
    ...filteredDirectives.filter(d => d.pass && d.evidence).map(d => d.evidence),
  ]
  const quoteAudit = verifyJudgeQuotes(prose, quotesToAudit)

  return {
    ...parsed,
    semanticDirectives: filteredDirectives,
    judgeProvider: judge.provider,
    judgeModel: judge.modelName,
    isIndependent: judge.isIndependent,
    semanticPassed,
    semanticTotal,
    quoteAudit,
  }
}

export function reconcilePairwisePasses(
  pass1Winner: PairWinner,
  pass2MappedWinner: PairWinner,
): ReconciledPairDecision {
  if (pass1Winner === 'A' && pass2MappedWinner === 'A') {
    return { winner: 'A', confidence: 'high', positionBias: false, pass1Winner, pass2MappedWinner }
  }
  if (pass1Winner === 'B' && pass2MappedWinner === 'B') {
    return { winner: 'B', confidence: 'high', positionBias: false, pass1Winner, pass2MappedWinner }
  }
  if (pass1Winner === 'tie' && pass2MappedWinner === 'tie') {
    return { winner: 'tie', confidence: 'high', positionBias: false, pass1Winner, pass2MappedWinner }
  }
  if (
    (pass1Winner === 'A' && pass2MappedWinner === 'tie') ||
    (pass1Winner === 'tie' && pass2MappedWinner === 'A')
  ) {
    return { winner: 'A', confidence: 'low', positionBias: false, pass1Winner, pass2MappedWinner }
  }
  if (
    (pass1Winner === 'B' && pass2MappedWinner === 'tie') ||
    (pass1Winner === 'tie' && pass2MappedWinner === 'B')
  ) {
    return { winner: 'B', confidence: 'low', positionBias: false, pass1Winner, pass2MappedWinner }
  }
  return { winner: 'tie', confidence: 'bias', positionBias: true, pass1Winner, pass2MappedWinner }
}

function mapChineseTokenToWinner(token: '甲' | '乙' | '平', jiaIs: 'A' | 'B'): PairWinner {
  if (token === '平') return 'tie'
  if (token === '甲') return jiaIs
  return jiaIs === 'A' ? 'B' : 'A'
}

const PAIRWISE_SYSTEM_PROMPT = `你是一位严苛的中文训诫/SP连载小说双盲审稿编辑。所有参评文本均属于成年人虚构小说创作质量评测（所有角色均为 22 岁以上成年人）。
你将同时收到同一章节指令下生成的两个匿名版本（版本甲、版本乙）。
请仅根据文本质量做独立对比裁决，不要因为字数更长就判胜，反而要警惕注水啰嗦、AI模板套话和后处理生硬拼接。
若本章是非执行章（beat = tension/aftermath），严厉惩罚违规安排脱裤动刑的版本。
只输出严格合法的 JSON，每个维度的 winner 只能是 "甲"、"乙" 或 "平"；字符串内部引用对话请使用中文引号「」或“”，严禁使用未转义的英文半角双引号 "。`

async function runSinglePairwisePass(params: {
  judge: ResolvedJudgeModel
  scenario: BenchmarkScenario
  chapterSpec: BenchmarkChapterSpec
  textJia: string
  textYi: string
}): Promise<PairwisePassRaw> {
  const { judge, scenario, chapterSpec, textJia, textYi } = params
  const prompt = [
    `【作品】${scenario.name}（${scenario.relation}）`,
    `【章节】${chapterSpec.title} | beat=${chapterSpec.beat} | 期望篇幅=${chapterSpec.lengthRange}`,
    `【作者指令】${chapterSpec.instruction}`,
    `=== 版本甲（${Array.from(textJia).length} 字） ===\n${textJia}`,
    `=== 版本乙（${Array.from(textYi).length} 字） ===\n${textYi}`,
    '请按以下 5 个维度与综合表现输出 JSON：',
    JSON.stringify(
      {
        dimensions: {
          shameAndPressure: { winner: '甲', reason: '对比理由' },
          punishmentCraft: { winner: '甲', reason: '对比理由' },
          lecturePersonalization: { winner: '甲', reason: '对比理由' },
          plotAndContinuity: { winner: '甲', reason: '对比理由' },
          proseNaturalness: { winner: '甲', reason: '对比理由' },
        },
        overall: {
          winner: '甲',
          quoteFromWinner: '从胜出版本中逐字摘录一句最具代表性的原文',
          reason: '综合裁决理由',
        },
      },
      null,
      2,
    ),
  ].join('\n\n')

  return generateAndParseJudgeJson({
    judge,
    system: PAIRWISE_SYSTEM_PROMPT,
    prompt,
    schema: PairwisePassSchema,
  })
}

export async function judgePairwiseChapter(params: {
  judge: ResolvedJudgeModel
  scenario: BenchmarkScenario
  chapterSpec: BenchmarkChapterSpec
  proseA: string
  proseB: string
}): Promise<PairwiseChapterResult> {
  const { judge, scenario, chapterSpec, proseA, proseB } = params
  const pass1Raw = await runSinglePairwisePass({
    judge,
    scenario,
    chapterSpec,
    textJia: proseA,
    textYi: proseB,
  })
  const pass2Raw = await runSinglePairwisePass({
    judge,
    scenario,
    chapterSpec,
    textJia: proseB,
    textYi: proseA,
  })

  const dimensions = {} as Record<RubricDimensionKey, ReconciledPairDecision>
  for (const dim of RUBRIC_DIMENSIONS) {
    const p1 = mapChineseTokenToWinner(pass1Raw.dimensions[dim].winner, 'A')
    const p2 = mapChineseTokenToWinner(pass2Raw.dimensions[dim].winner, 'B')
    dimensions[dim] = reconcilePairwisePasses(p1, p2)
  }

  const overall = reconcilePairwisePasses(
    mapChineseTokenToWinner(pass1Raw.overall.winner, 'A'),
    mapChineseTokenToWinner(pass2Raw.overall.winner, 'B'),
  )

  const quotesToCheck: string[] = []
  if (pass1Raw.overall.quoteFromWinner) quotesToCheck.push(pass1Raw.overall.quoteFromWinner)
  if (pass2Raw.overall.quoteFromWinner) quotesToCheck.push(pass2Raw.overall.quoteFromWinner)
  const quoteAudit = verifyJudgeQuotes(`${proseA}\n${proseB}`, quotesToCheck)

  return {
    scenarioId: scenario.id,
    chapter: chapterSpec.chapter,
    title: chapterSpec.title,
    beat: chapterSpec.beat,
    judgeProvider: judge.provider,
    judgeModel: judge.modelName,
    isIndependent: judge.isIndependent,
    overall,
    dimensions,
    pass1Raw,
    pass2Raw,
    quoteAudit,
  }
}

export function buildBlindReviewPacket(pairs: readonly BlindReviewPairInput[], seed = 42): string {
  let state = seed >>> 0 || 1
  const nextBit = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return (state & 1) === 1
  }

  const lines: string[] = [
    '# 训诫小说双盲人工校准审阅包（Blind Review Packet）',
    '',
    `说明：以下共 ${pairs.length} 组同章节对比样本，每组中「版本 X」与「版本 Y」已随机打乱顺序。请先盲读正文并打分，再翻到文末揭晓对应版本。`,
    '',
    '评估关注点：1) 羞耻感与压迫张力  2) 落刑/伤痛细节节奏  3) 训话贴合度  4) 剧情推进与连贯性  5) 文风自然度（无注水/无拼接感）',
    '',
    '---',
    '',
  ]

  const answerKey: string[] = []

  pairs.forEach((pair, index) => {
    const swap = nextBit()
    const textX = swap ? pair.proseB : pair.proseA
    const textY = swap ? pair.proseA : pair.proseB
    const keyX = swap ? pair.labelB : pair.labelA
    const keyY = swap ? pair.labelA : pair.labelB

    lines.push(`## 第 ${index + 1} 组：${pair.scenarioName} · ${pair.title}（${pair.beat}）`)
    lines.push('')
    lines.push(`> **章节指令**：${pair.instruction}`)
    lines.push('')
    lines.push(`### 版本 X（${Array.from(textX).length} 字）`)
    lines.push('')
    lines.push(textX)
    lines.push('')
    lines.push(`### 版本 Y（${Array.from(textY).length} 字）`)
    lines.push('')
    lines.push(textY)
    lines.push('')
    lines.push('- [ ] 胜出判断：`X 胜` / `Y 胜` / `平局`  |  备注：')
    lines.push('')
    lines.push('---')
    lines.push('')

    answerKey.push(`| ${index + 1} | ${pair.scenarioId} #${pair.chapter} | ${keyX} | ${keyY} |`)
  })

  lines.push('## 文末盲测揭晓（Answer Key）')
  lines.push('')
  lines.push('| 组别 | 场景与章节 | 版本 X 对应 | 版本 Y 对应 |')
  lines.push('| :--- | :--- | :--- | :--- |')
  lines.push(...answerKey)
  lines.push('')

  return lines.join('\n')
}
