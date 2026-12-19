import { generateText, type LanguageModel } from 'ai'
import { inspectSpChapterQuality, type SpEvalFinding } from './eval-judge'
import { extractHardConstraintsAndExclusions } from './prompts/shared'
import type { RecentChapterProse } from './prose-dedup'
import { filterProse } from './prose-filter'
import { normalizeProseNewlines, proseParagraphSpans } from './prose-paragraphs'
import { normalizeVernacularDisciplineText, PROSE_RULES } from './prose-rules'
import { resolveRefinePatch } from './refine-patch'
import { replaceSourceSpan } from './selection-rewrite'
import { parseJsonObject, sanitizeDisciplineSpec } from './serial-continuity-delta'
import type { DisciplineLogEntry, DisciplineSpec, SerialState } from './serial-continuity-schema'

export type SpPolishMode = 'off' | 'deterministic' | 'hybrid' | 'llm'

const DEFAULT_SP_POLISH_MODE: SpPolishMode = 'deterministic'
const EUPHEMISM_RULE_IDS = new Set(['formal-buttocks', 'formal-undress', 'euphemism-exposed-skin'])
const MIN_DUPLICATE_PARAGRAPH_CHARS = 40
const MAX_POLISH_PARAGRAPHS = 6
const POLISH_MAX_OUTPUT_TOKENS = 1800
const POLISH_TIMEOUT_MS = 15_000
const MIN_REMAINING_BUDGET_MS = 20_000

const TRADITIONAL_TW_EXTRA_EUPHEMISM_PATTERNS: readonly RegExp[] = [
  /褪[去下](?:長褲|褲子|外褲|內褲|衣物)/gu,
  /(?:裸露的皮膚|裸露的肌膚|光潔的肌膚|粉嫩的肌膚)/gu,
]

const EUPHEMISM_RULES = PROSE_RULES.filter(rule => EUPHEMISM_RULE_IDS.has(rule.id))

export interface SpPolishGateParams {
  mode?: SpPolishMode
  sequence: number
  isAdvanced: boolean
  hasContinuation: boolean
  variant?: string
  suppressDisciplineGuidance: boolean
  negatesPunishment: boolean
  locale: string
  requireExecution: boolean
  planBeat?: string
  tagIds?: string[]
  elementIds?: string[]
  disciplineLog?: Pick<DisciplineLogEntry, 'id'>[]
}

const SP_TRIGGER_TAGS = new Set([
  'naked', 'waiting', 'expose', 'verbal_shame', 'forced_apology', 'group_witness',
  'sp', 'discipline', 'spank', 'cane', 'paddle', 'ruler', 'belt',
  'private_dark', 'solemn_hall', 'semi_public', 'mirror_room',
])

const SP_TRIGGER_ELEMENTS = new Set([
  'mirror', 'balcony', 'expose', 'bystander', 'public', 'cane', 'paddle', 'ruler', 'belt',
])

export function resolveSpPolishMode(override?: string): SpPolishMode {
  const raw = (override ?? process.env.SP_TWO_STAGE_POLISH ?? '').trim().toLowerCase()
  if (raw === 'off' || raw === 'deterministic' || raw === 'hybrid' || raw === 'llm') {
    return raw
  }
  return DEFAULT_SP_POLISH_MODE
}

export function shouldEvaluateSpChapterPolish(params: SpPolishGateParams): boolean {
  const mode = params.mode ?? resolveSpPolishMode()
  if (mode === 'off') return false
  if (params.sequence < 2) return false
  if (params.isAdvanced || params.hasContinuation || params.variant) return false
  if (params.suppressDisciplineGuidance || params.negatesPunishment) return false
  if (params.locale !== 'zh' && params.locale !== 'zh-TW') return false
  const spTagOrLog =
    (params.disciplineLog?.length ?? 0) > 0 ||
    Boolean(params.tagIds?.some(id => SP_TRIGGER_TAGS.has(id))) ||
    Boolean(params.elementIds?.some(id => SP_TRIGGER_ELEMENTS.has(id)))
  return params.requireExecution || params.planBeat === 'scene' || spTagOrLog
}

export interface SpDeterministicDefect {
  kind: 'euphemism' | 'duplicate-paragraph'
  ruleId: string
  paragraph: number
  expected: string
}

export interface SpSemanticDefect {
  finding: SpEvalFinding
  paragraphs: number[]
}

export interface SpPolishDefectReport {
  deterministicDefects: SpDeterministicDefect[]
  semanticDefects: SpSemanticDefect[]
  spFindingsCount: number
  euphemismCount: number
  formalButtocksCount: number
  duplicateParagraphCount: number
  totalDefects: number
  defectScore: number
  targetParagraphs: number[]
}

function paragraphHasEuphemism(paragraphText: string, locale: 'zh' | 'zh-TW'): boolean {
  for (const rule of EUPHEMISM_RULES) {
    if (rule.pattern.test(paragraphText)) {
      rule.pattern.lastIndex = 0
      return true
    }
    rule.pattern.lastIndex = 0
  }
  if (locale === 'zh-TW') {
    for (const pattern of TRADITIONAL_TW_EXTRA_EUPHEMISM_PATTERNS) {
      if (pattern.test(paragraphText)) {
        pattern.lastIndex = 0
        return true
      }
      pattern.lastIndex = 0
    }
  }
  return false
}

function isEuphemismSpFinding(finding: SpEvalFinding): boolean {
  return finding.dimension === 'perfunctoryProcess' && finding.issue.startsWith('使用了委婉书面语')
}

function isActionableSemanticFinding(finding: SpEvalFinding): boolean {
  if (finding.dimension === 'perfunctoryProcess') return !isEuphemismSpFinding(finding)
  if (finding.dimension === 'lectureFit' || finding.dimension === 'ledgerConsistency') return true
  if (finding.dimension === 'crossChapterRepetition') {
    return finding.issue.includes('章内存在') || finding.issue.includes('重合') || finding.issue.includes('套话')
  }
  return false
}

function locateQuoteParagraphs(paragraphs: string[], quote: string): number[] {
  const normQuote = normalizeProseNewlines(quote).trim()
  if (!normQuote) return []
  const matched: number[] = []
  for (let i = 0; i < paragraphs.length; i++) {
    if (paragraphs[i].includes(normQuote)) {
      matched.push(i + 1)
    }
  }
  if (matched.length > 0) return matched
  const prefix = normQuote.slice(0, 18)
  if (prefix.length >= 8) {
    for (let i = 0; i < paragraphs.length; i++) {
      if (paragraphs[i].includes(prefix)) matched.push(i + 1)
    }
  }
  if (matched.length > 0) return matched
  return paragraphs.length > 0 ? [paragraphs.length] : []
}

export function inspectSpPolishDefects(
  draftText: string,
  state?: Pick<SerialState, 'disciplineLog' | 'injuries' | 'houseRules' | 'pendingPunishments' | 'chapterPlans'> | null,
  sequence = 2,
  locale: 'zh' | 'zh-TW' = 'zh',
  priorEnding = '',
  expectExecution = false,
  recentChapters?: readonly RecentChapterProse[],
): SpPolishDefectReport {
  const proseResult = filterProse(draftText, locale, priorEnding)
  const spFindings = inspectSpChapterQuality(draftText, state, sequence, { expectExecution, recentChapters, locale })
  const spans = proseParagraphSpans(draftText)
  const paragraphTexts = spans.map(s => normalizeProseNewlines(draftText.slice(s.start, s.end)))

  const deterministicDefects: SpDeterministicDefect[] = []
  let euphemismCount = 0
  let formalButtocksCount = 0
  let duplicateParagraphCount = 0

  for (const m of proseResult.matches) {
    const ruleId = m.patch.ruleId
    if (EUPHEMISM_RULE_IDS.has(ruleId)) {
      euphemismCount++
      if (ruleId === 'formal-buttocks') formalButtocksCount++
      deterministicDefects.push({
        kind: 'euphemism',
        ruleId,
        paragraph: m.paragraph,
        expected: m.patch.expected,
      })
    } else if (ruleId === 'duplicate-paragraph' && m.patch.expected.length >= MIN_DUPLICATE_PARAGRAPH_CHARS) {
      duplicateParagraphCount++
      deterministicDefects.push({
        kind: 'duplicate-paragraph',
        ruleId,
        paragraph: m.paragraph,
        expected: m.patch.expected,
      })
    }
  }

  // Catch traditional-script undress/skin euphemisms in zh-TW that simplified PROSE_RULES miss
  if (locale === 'zh-TW') {
    for (let i = 0; i < paragraphTexts.length; i++) {
      const pNum = i + 1
      for (const pattern of TRADITIONAL_TW_EXTRA_EUPHEMISM_PATTERNS) {
        for (const match of paragraphTexts[i].matchAll(pattern)) {
          const alreadyTracked = deterministicDefects.some(
            d => d.kind === 'euphemism' && d.paragraph === pNum && d.expected === match[0],
          )
          if (!alreadyTracked) {
            euphemismCount++
            deterministicDefects.push({
              kind: 'euphemism',
              ruleId: 'formal-undress',
              paragraph: pNum,
              expected: match[0],
            })
          }
        }
      }
    }
  }

  const semanticDefects: SpSemanticDefect[] = []
  for (const finding of spFindings) {
    if (!isActionableSemanticFinding(finding)) continue
    semanticDefects.push({
      finding,
      paragraphs: locateQuoteParagraphs(paragraphTexts, finding.quote),
    })
  }

  const targetSet = new Set<number>()
  for (const item of semanticDefects) {
    for (const p of item.paragraphs) {
      if (targetSet.size < MAX_POLISH_PARAGRAPHS) targetSet.add(p)
    }
  }
  for (const item of deterministicDefects) {
    if (targetSet.size >= MAX_POLISH_PARAGRAPHS) break
    targetSet.add(item.paragraph)
  }

  const totalDefects = deterministicDefects.length + semanticDefects.length
  const defectScore = deterministicDefects.length + semanticDefects.length * 3

  return {
    deterministicDefects,
    semanticDefects,
    spFindingsCount: spFindings.length,
    euphemismCount,
    formalButtocksCount,
    duplicateParagraphCount,
    totalDefects,
    defectScore,
    targetParagraphs: [...targetSet].sort((a, b) => a - b),
  }
}

export function applyDeterministicSpPolish(
  draftText: string,
  locale: 'zh' | 'zh-TW' = 'zh',
  priorEnding = '',
): string {
  if (!draftText.trim()) return draftText

  // 1. Remove exact duplicate paragraphs (>= MIN_DUPLICATE_PARAGRAPH_CHARS) while leaving short dialogue untouched.
  const spans = proseParagraphSpans(draftText)
  let deduped = draftText
  if (spans.length > 1) {
    const priorParagraphs = new Set(
      proseParagraphSpans(priorEnding).map(span => normalizeProseNewlines(priorEnding.slice(span.start, span.end)).trim()),
    )
    const seen = new Set<string>()
    const dropIndices: number[] = []
    for (let i = 0; i < spans.length; i++) {
      const normalized = normalizeProseNewlines(draftText.slice(spans[i].start, spans[i].end)).trim()
      const isIntraDup = seen.has(normalized) && normalized.length >= MIN_DUPLICATE_PARAGRAPH_CHARS
      const isPriorDup = normalized.length >= 45 && priorParagraphs.has(normalized)
      if ((isIntraDup || isPriorDup) && spans.length - dropIndices.length > 1) {
        dropIndices.push(i)
      } else {
        seen.add(normalized)
      }
    }

    if (dropIndices.length > 0) {
      const dropSet = new Set(dropIndices)
      const keptParts: string[] = []
      let prevKeptEnd = 0
      let firstKept = true
      for (let i = 0; i < spans.length; i++) {
        if (dropSet.has(i)) continue
        const span = spans[i]
        if (firstKept) {
          keptParts.push(draftText.slice(span.start, span.end))
          firstKept = false
        } else {
          // Preserve original separator from the previous paragraph if adjacent was kept, else clean double newline.
          const separator = !dropSet.has(i - 1)
            ? draftText.slice(prevKeptEnd, span.start)
            : '\n\n'
          keptParts.push(separator + draftText.slice(span.start, span.end))
        }
        prevKeptEnd = span.end
      }
      const trailing = draftText.slice(spans[spans.length - 1].end)
      deduped = keptParts.join('') + (dropSet.has(spans.length - 1) ? '' : trailing)
    }
  }

  // 2. Replace euphemisms strictly inside paragraphs that contain euphemism matches.
  const updatedSpans = proseParagraphSpans(deduped)
  const replacements: { start: number; end: number; replacement: string }[] = []
  for (const span of updatedSpans) {
    const para = deduped.slice(span.start, span.end)
    if (!paragraphHasEuphemism(para, locale)) continue
    const cleaned = normalizeVernacularDisciplineText(para, locale)
    if (cleaned !== para) {
      replacements.push({ start: span.start, end: span.end, replacement: cleaned })
    }
  }

  let result = deduped
  for (let i = replacements.length - 1; i >= 0; i--) {
    const item = replacements[i]
    result = replaceSourceSpan(result, { start: item.start, end: item.end }, item.replacement)
  }
  return result
}

function hasNewSemanticDefects(before: SpPolishDefectReport, after: SpPolishDefectReport): boolean {
  if (after.semanticDefects.length > before.semanticDefects.length) return true
  const beforeCounts = new Map<string, number>()
  for (const item of before.semanticDefects) {
    beforeCounts.set(item.finding.dimension, (beforeCounts.get(item.finding.dimension) ?? 0) + 1)
  }
  const afterCounts = new Map<string, number>()
  for (const item of after.semanticDefects) {
    afterCounts.set(item.finding.dimension, (afterCounts.get(item.finding.dimension) ?? 0) + 1)
  }
  for (const [dim, count] of afterCounts.entries()) {
    if (count > (beforeCounts.get(dim) ?? 0)) return true
  }
  return false
}

function firstSentence(text: string): string {
  const match = text.trim().match(/^[^。！？!?\n]+[。！？!?]?/u)
  return (match?.[0] ?? text.trim()).slice(0, 160)
}

function lastSentence(text: string): string {
  const parts = text.trim().match(/[^。！？!?\n]+[。！？!?]?/gu)
  return (parts?.at(-1) ?? text.trim()).slice(-160)
}

function buildLocalPolishPrompt(options: {
  baseText: string
  report: SpPolishDefectReport
  locale: 'zh' | 'zh-TW'
  disciplineSpec?: DisciplineSpec
  directions?: (string | undefined)[]
  state?: Pick<SerialState, 'injuries' | 'houseRules' | 'pendingPunishments'> | null
  sequence: number
}): { system: string; prompt: string; allowedParagraphs: Set<number> } {
  const spans = proseParagraphSpans(options.baseText)
  const targetNums = options.report.targetParagraphs.filter(n => n >= 1 && n <= spans.length)
  const allowedParagraphs = new Set(targetNums)
  const targetSet = new Set(targetNums)

  const excerptBlocks: string[] = []
  for (const pNum of targetNums) {
    const cur = options.baseText.slice(spans[pNum - 1].start, spans[pNum - 1].end)
    const lines: string[] = []
    if (pNum > 1 && !targetSet.has(pNum - 1)) {
      const prev = options.baseText.slice(spans[pNum - 2].start, spans[pNum - 2].end)
      lines.push(`[P${pNum - 1} 只读前文末句] ${lastSentence(prev)}`)
    }
    lines.push(`[P${pNum} 待修原文]\n${cur}`)
    if (pNum < spans.length && !targetSet.has(pNum + 1)) {
      const next = options.baseText.slice(spans[pNum].start, spans[pNum].end)
      lines.push(`[P${pNum + 1} 只读后文首句] ${firstSentence(next)}`)
    }
    excerptBlocks.push(lines.join('\n'))
  }

  const defectLines: string[] = []
  for (const item of options.report.semanticDefects) {
    defectLines.push(
      `- [P${item.paragraphs.join(',') || '?'}] (${item.finding.dimension}) 引文「${item.finding.quote}」：${item.finding.issue} 改法：${item.finding.suggestion}`,
    )
  }
  for (const item of options.report.deterministicDefects) {
    if (!targetSet.has(item.paragraph)) continue
    defectLines.push(
      item.kind === 'duplicate-paragraph'
        ? `- [P${item.paragraph}] (duplicate-paragraph) 该段与前文完全重复，请删去或改写为推进剧情的新动作/对话（可设 replacement 为空或精简新句）。`
        : `- [P${item.paragraph}] (${item.ruleId}) 委婉词「${item.expected}」：改为直白自然的日常白话（如“屁股”“脱了裤子”“光着屁股”）。`,
    )
  }

  const hardConstraints = extractHardConstraintsAndExclusions(options.directions ?? [])
  const cleanSpec = options.disciplineSpec ? sanitizeDisciplineSpec(options.disciplineSpec) : undefined
  const activeInjuries = (options.state?.injuries ?? [])
    .filter(inj => !inj.healedBy && inj.sinceChapter < options.sequence)
    .slice(0, 3)
    .map(inj => `${inj.who}第${inj.sinceChapter}章${inj.area}（${inj.severity}）未痊愈`)
  const escalatedRules = (options.state?.houseRules ?? [])
    .filter(r => r.violations.length >= 2)
    .slice(0, 2)
    .map(r => `${r.rule}（已违规${r.violations.length}次，累犯加重）`)

  const langHint = options.locale === 'zh-TW' ? '繁體中文' : '简体中文'
  const system = `[SP-CHAPTER-POLISH] 你是训诫题材小说的局部质检精修编辑，负责最小范围修复刚生成的章节片段缺陷。
必须严格遵守：
1. 拒绝委婉，强化羞耻感：涉及脱衣或受罚部位一律使用最直白的日常白话（如“脱了裤子”“光着屁股”“光屁股挨打”），严禁使用“臀/臀部/臀肉/臀瓣/褪去衣物/裸露的皮肤”等委婉词。
2. 惩罚过程必须详尽有压迫感：若缺陷指出概括略写或缺少落刑/生理反应，补足具象的刑具破空/落肉触感、红肿灼热变化与受罚者颤抖/冷汗/哭腔求饶。
3. 训话与结构个性化：若缺陷指出机械报数/模板套路，取消报数流程，改为紧扣当前矛盾与人物关系的追问与压迫。
4. 严禁损坏或重写未违规片段：只针对列出的缺陷段落返回最小必要的局部 JSON 补丁；不得改动人物身份、视角、既定事实或任何未列入待修范围的段落。
5. 消除跨章重合与套话：若缺陷指出与前章正文重合或命中高频套话，用贴合本章人物、地点与矛盾的具体动作/对话重写对应句段，严禁保留被点名的套话或复述前章句式。
只返回纯 JSON 对象：{"patches":[{"paragraph":段落号,"old":"对应待修原文中的连续逐字片段","replacement":"修改后的${langHint}文本"}]}，不要输出 Markdown 围栏或解释。`

  const promptParts = [
    `[待修复问题清单]\n${defectLines.join('\n')}`,
    cleanSpec
      ? `[本章惩戒规格锚点]\n触发：${cleanSpec.trigger}｜刑具：${cleanSpec.implement}｜脱衣姿势：${cleanSpec.exposureAndPosition}｜力度弧线：${cleanSpec.intensityArc}｜训话切入：${cleanSpec.lectureAngle}｜惩后状态：${cleanSpec.aftermathState}`
      : '',
    hardConstraints.length ? `[作者不可违背的硬性约束与排除项]\n- ${hardConstraints.join('\n- ')}` : '',
    activeInjuries.length || escalatedRules.length
      ? `[连续性账本提醒]\n${[...activeInjuries, ...escalatedRules].join('；')}`
      : '',
    `[仅列出待修段落及邻句上下文（未列出的段落严禁修改）]\n${excerptBlocks.join('\n\n')}`,
  ].filter(Boolean)

  return { system, prompt: promptParts.join('\n\n'), allowedParagraphs }
}

interface RawPatchCandidate {
  paragraph?: unknown
  old?: unknown
  replacement?: unknown
}

function applyLocalJsonPatches(
  baseText: string,
  rawResponseText: string,
  allowedParagraphs: Set<number>,
): { text: string; patchesApplied: number } {
  const parsed = parseJsonObject(rawResponseText)
  if (!parsed || typeof parsed !== 'object') return { text: baseText, patchesApplied: 0 }
  const rawPatches = (parsed as { patches?: unknown }).patches
  if (!Array.isArray(rawPatches) || rawPatches.length === 0) return { text: baseText, patchesApplied: 0 }

  const resolved: { start: number; end: number; replacement: string }[] = []
  for (const item of rawPatches.slice(0, 12) as RawPatchCandidate[]) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.paragraph !== 'number' || !Number.isInteger(item.paragraph) || !allowedParagraphs.has(item.paragraph)) continue
    if (typeof item.old !== 'string' || !item.old.trim()) continue
    if (typeof item.replacement !== 'string') continue
    if (item.old.trim() === item.replacement.trim()) continue
    const fix = resolveRefinePatch(baseText, { old: item.old, replacement: item.replacement }, item.paragraph)
    if (!fix || fix.start === undefined || fix.end === undefined) continue
    resolved.push({ start: fix.start, end: fix.end, replacement: fix.replacement })
  }

  if (resolved.length === 0) return { text: baseText, patchesApplied: 0 }

  resolved.sort((a, b) => a.start - b.start)
  const nonOverlapping: { start: number; end: number; replacement: string }[] = []
  let prevEnd = 0
  for (const patch of resolved) {
    if (patch.start < prevEnd) continue
    nonOverlapping.push(patch)
    prevEnd = patch.end
  }
  if (nonOverlapping.length === 0) return { text: baseText, patchesApplied: 0 }

  let nextText = baseText
  for (let i = nonOverlapping.length - 1; i >= 0; i--) {
    const p = nonOverlapping[i]
    nextText = replaceSourceSpan(nextText, { start: p.start, end: p.end }, p.replacement)
  }
  // Collapse triple+ blank lines if a duplicate paragraph replacement left empty gap.
  nextText = nextText.replace(/\n{3,}/g, '\n\n').trim()
  return { text: nextText, patchesApplied: nonOverlapping.length }
}

export interface SpChapterPolishOptions {
  draftText: string
  mode?: SpPolishMode
  locale?: 'zh' | 'zh-TW'
  sequence: number
  state?: Pick<SerialState, 'disciplineLog' | 'injuries' | 'houseRules' | 'pendingPunishments' | 'chapterPlans'> | null
  priorEnding?: string
  recentChapters?: readonly RecentChapterProse[]
  expectExecution?: boolean
  disciplineSpec?: DisciplineSpec
  directions?: (string | undefined)[]
  remainingBudgetMs?: number
  signal?: AbortSignal
  getPolishModel?: () => Promise<{ model: LanguageModel; provider: string; modelName: string }>
  generateTextFn?: typeof generateText
}

export interface SpChapterPolishResult {
  changed: boolean
  text: string
  mode: SpPolishMode
  strategy: 'none' | 'deterministic' | 'llm_patch' | 'hybrid_patch'
  triggered: boolean
  llmCalled: boolean
  patchesApplied: number
  defectsBefore: SpPolishDefectReport
  defectsAfter: SpPolishDefectReport
  polishMs: number
  usage?: unknown
  fallbackReason?: string
}

export async function polishSpChapterDraft(options: SpChapterPolishOptions): Promise<SpChapterPolishResult> {
  const startedAt = Date.now()
  const mode = options.mode ?? resolveSpPolishMode()
  const locale = options.locale ?? 'zh'
  const priorEnding = options.priorEnding ?? ''
  const expectExecution = Boolean(options.expectExecution)

  const before = inspectSpPolishDefects(
    options.draftText,
    options.state,
    options.sequence,
    locale,
    priorEnding,
    expectExecution,
    options.recentChapters,
  )

  const noChange = (
    strategy: SpChapterPolishResult['strategy'] = 'none',
    fallbackReason?: string,
    llmCalled = false,
    usage?: unknown,
  ): SpChapterPolishResult => ({
    changed: false,
    text: options.draftText,
    mode,
    strategy,
    triggered: before.totalDefects > 0,
    llmCalled,
    patchesApplied: 0,
    defectsBefore: before,
    defectsAfter: before,
    polishMs: Date.now() - startedAt,
    ...(usage !== undefined ? { usage } : {}),
    ...(fallbackReason ? { fallbackReason } : {}),
  })

  if (mode === 'off' || before.totalDefects === 0) {
    return noChange('none')
  }

  const dupChars = before.deterministicDefects
    .filter(d => d.kind === 'duplicate-paragraph')
    .reduce((sum, d) => sum + d.expected.length + 2, 0)

  const acceptCandidate = (
    candidateText: string,
    strategy: SpChapterPolishResult['strategy'],
    patchesApplied: number,
    llmCalled: boolean,
    baselineReport: SpPolishDefectReport,
    usage?: unknown,
    fallbackReason?: string,
  ): SpChapterPolishResult | null => {
    const trimmed = candidateText.trim()
    if (!trimmed || trimmed === options.draftText.trim()) return null
    const minLen = Math.max(80, Math.floor((options.draftText.length - dupChars) * 0.75))
    const hasPerfunctory = before.semanticDefects.some(s => s.finding.dimension === 'perfunctoryProcess')
    const maxFactor = hasPerfunctory ? 1.45 : 1.35
    const maxLen = Math.max(
      Math.ceil(options.draftText.length * maxFactor),
      options.draftText.length + (hasPerfunctory ? 800 : 400),
    )
    if (trimmed.length < minLen || trimmed.length > maxLen) return null
    const after = inspectSpPolishDefects(trimmed, options.state, options.sequence, locale, priorEnding, expectExecution, options.recentChapters)
    if (after.defectScore >= baselineReport.defectScore || hasNewSemanticDefects(baselineReport, after)) {
      return null
    }
    return {
      changed: true,
      text: trimmed,
      mode,
      strategy,
      triggered: true,
      llmCalled,
      patchesApplied,
      defectsBefore: before,
      defectsAfter: after,
      polishMs: Date.now() - startedAt,
      ...(usage !== undefined ? { usage } : {}),
      ...(fallbackReason ? { fallbackReason } : {}),
    }
  }

  if (mode === 'deterministic') {
    const detText = applyDeterministicSpPolish(options.draftText, locale, priorEnding)
    return acceptCandidate(detText, 'deterministic', 0, false, before) ?? noChange('none', 'deterministic_no_improvement')
  }

  // In hybrid mode, run deterministic pre-pass first; if no semantic defects remain, finish without LLM calls.
  let baseText = options.draftText
  let baseReport = before
  let detAccepted: SpChapterPolishResult | null = null
  if (mode === 'hybrid') {
    const detText = applyDeterministicSpPolish(options.draftText, locale, priorEnding)
    const candidate = acceptCandidate(detText, 'deterministic', 0, false, before)
    if (candidate) {
      detAccepted = candidate
      baseText = candidate.text
      baseReport = candidate.defectsAfter
    }
    if (baseReport.semanticDefects.length === 0) {
      return detAccepted ?? noChange('none', 'deterministic_no_improvement')
    }
  }

  const runGenerateText = options.generateTextFn ?? generateText
  if (typeof runGenerateText !== 'function' || !options.getPolishModel) {
    return detAccepted ?? noChange('none', 'llm_unavailable')
  }
  if (options.signal?.aborted) {
    return detAccepted ?? noChange('none', 'signal_aborted')
  }
  if (options.remainingBudgetMs !== undefined && options.remainingBudgetMs < MIN_REMAINING_BUDGET_MS) {
    return detAccepted ?? noChange('none', 'insufficient_budget')
  }

  const { system, prompt, allowedParagraphs } = buildLocalPolishPrompt({
    baseText,
    report: baseReport,
    locale,
    disciplineSpec: options.disciplineSpec,
    directions: options.directions,
    state: options.state,
    sequence: options.sequence,
  })
  if (allowedParagraphs.size === 0) {
    return detAccepted ?? noChange('none', 'no_target_paragraphs')
  }

  const timeoutMs = options.remainingBudgetMs !== undefined
    ? Math.min(POLISH_TIMEOUT_MS, Math.max(5_000, options.remainingBudgetMs - 5_000))
    : POLISH_TIMEOUT_MS
  const abortSignal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs)

  let usage: unknown
  try {
    const { model } = await options.getPolishModel()
    const res = await runGenerateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: model as any,
      system,
      prompt,
      temperature: 0.2,
      maxOutputTokens: POLISH_MAX_OUTPUT_TOKENS,
      maxRetries: 0,
      abortSignal,
    })
    usage = res.usage
    if (res.finishReason !== 'stop' || !res.text.trim()) {
      return detAccepted
        ? { ...detAccepted, polishMs: Date.now() - startedAt, llmCalled: true, usage, fallbackReason: `llm_incomplete:${res.finishReason}` }
        : noChange('none', `llm_incomplete:${res.finishReason}`, true, usage)
    }
    const patched = applyLocalJsonPatches(baseText, res.text, allowedParagraphs)
    if (patched.patchesApplied === 0) {
      return detAccepted
        ? { ...detAccepted, polishMs: Date.now() - startedAt, llmCalled: true, usage, fallbackReason: 'llm_no_valid_patches' }
        : noChange('none', 'llm_no_valid_patches', true, usage)
    }
    const finalCandidate = mode === 'hybrid'
      ? applyDeterministicSpPolish(patched.text, locale, priorEnding)
      : patched.text
    const accepted = acceptCandidate(
      finalCandidate,
      mode === 'hybrid' ? 'hybrid_patch' : 'llm_patch',
      patched.patchesApplied,
      true,
      baseReport,
      usage,
    )
    if (accepted) return accepted
    return detAccepted
      ? { ...detAccepted, polishMs: Date.now() - startedAt, llmCalled: true, usage, fallbackReason: 'llm_validation_rejected' }
      : noChange('none', 'llm_validation_rejected', true, usage)
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'llm_error'
    return detAccepted
      ? { ...detAccepted, polishMs: Date.now() - startedAt, llmCalled: true, usage, fallbackReason: `llm_error:${reason}` }
      : noChange('none', `llm_error:${reason}`, true, usage)
  }
}
