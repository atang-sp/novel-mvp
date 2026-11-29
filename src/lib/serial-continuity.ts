import { z } from 'zod'
import { inspectProseDates } from './prose-dates'

const evidence = z.object({ chapter: z.number().int().positive(), quote: z.string().min(1).max(300) })
const fact = z.object({ key: z.string().min(1), value: z.string().min(1), evidence })
const character = z.object({ id: z.string().min(1), name: z.string().min(1), aliases: z.array(z.string()).default([]), aliasEvidence: z.record(z.string(), evidence).optional(), role: z.string().min(1), physicalState: z.string().optional(), mentalState: z.string().optional(), evidence, stateEvidence: evidence.optional() })
const promise = z.object({ id: z.string().min(1), dueChapter: z.number().int().positive(), description: z.string().min(1), evidence, resolvedBy: evidence.optional() })
const resolvedThread = z.object({ key: z.string().min(1), value: z.string().min(1), openedBy: evidence, resolvedBy: evidence })
const plan = z.object({ chapter: z.number().int().positive(), objective: z.string().min(1).max(300), beats: z.array(z.string().min(1).max(200)).min(1).max(5), requiredPayoffs: z.array(z.string().min(1).max(200)).max(6).default([]) })
export const ChapterPlanSchema = plan
export const GeneratedChapterPlanSchema = plan.extend({
  objective: z.string().trim().min(5).max(300),
  beats: z.array(z.string().trim().min(3).max(200)).min(2).max(5),
  requiredPayoffs: z.array(z.string().trim().min(2).max(200)).max(6).default([]),
})

const themeDirective = z.object({
  id: z.string().min(1).max(80),
  description: z.string().min(1).max(300),
  frequency: z.enum(['every', 'most', 'arc']).default('most'),
})
export type ThemeDirective = z.infer<typeof themeDirective>

export const SerialStateSchema = z.object({
  version: z.literal(1),
  pov: z.enum(['first', 'third']),
  protagonist: z.string().min(1),
  characters: z.array(character),
  facts: z.array(fact),
  timeline: z.array(fact),
  promises: z.array(promise),
  unresolved: z.array(fact),
  resolvedThreads: z.array(resolvedThread).default([]),
  chapterPlans: z.array(ChapterPlanSchema),
  localArc: z.object({ goal: z.string().min(1), dueChapter: z.number().int().positive(), resolvedBy: evidence.optional() }),
  lastReviewedChapter: z.number().int().nonnegative(),
  memorySkippedChapters: z.array(z.number().int().positive()).optional(),
  themeDirectives: z.array(themeDirective).max(8).default([]),
})
export type SerialState = z.infer<typeof SerialStateSchema>
export type Evidence = z.infer<typeof evidence>
export type ContinuityIssue = { code: string; detail: string; evidence?: string; blocking: boolean }

// Keep model input bounded while retaining the complete state for deterministic checks.
export function serialPromptState(state: SerialState, chapter: number, maxChars = 12000) {
  const context = {
    pov: state.pov,
    protagonist: state.protagonist.slice(0, 200),
    // User-authorized skips advance the cursor, but are not extracted facts.
    memorySkippedChapters: state.memorySkippedChapters || [],
    localArc: hasRequiredLocalArc(state) ? { ...state.localArc, goal: state.localArc.goal.slice(0, 500) } : undefined,
    chapterPlan: state.chapterPlans.find(item => item.chapter === chapter),
    themeDirectives: state.themeDirectives.map(d => ({ id: d.id, description: d.description, frequency: d.frequency })),
    characters: [] as { id: string; name: string; aliases: string[]; role: string; physicalState?: string; mentalState?: string }[],
    facts: [] as { key: string; value: string }[],
    timeline: [] as { key: string; value: string }[],
    promises: [] as SerialState['promises'],
    unresolved: [] as { key: string; value: string }[],
  }
  let contextChars = JSON.stringify(context).length
  const add = <K extends 'characters' | 'facts' | 'timeline' | 'promises' | 'unresolved'>(key: K, item: typeof context[K][number]) => {
    // Account for one serialized item and its comma instead of serializing the
    // whole growing context for every historical fact, including rejected ones.
    const addedChars = JSON.stringify(item).length + Number(context[key].length > 0)
    if (contextChars + addedChars > maxChars) return
    context[key] = [...context[key], item] as typeof context[K]
    contextChars += addedChars
  }
  const recent = <T extends { evidence: Evidence }>(items: T[]) =>
    [...items].sort((left, right) => right.evidence.chapter - left.evidence.chapter)
  // Unresolved obligations are the most important facts for the next chapter.
  for (const item of [...state.promises.filter(item => !item.resolvedBy)].sort((left, right) => left.dueChapter - right.dueChapter)) add('promises', item)
  for (const item of recent(state.unresolved)) add('unresolved', { key: item.key, value: item.value.slice(0, 500) })
  for (const item of recent(state.characters)) add('characters', {
    id: item.id, name: item.name.slice(0, 100), aliases: item.aliases.slice(0, 10).map(alias => alias.slice(0, 100)),
    role: item.role.slice(0, 500), physicalState: item.physicalState?.slice(0, 300), mentalState: item.mentalState?.slice(0, 300),
  })
  for (const item of recent(state.facts)) add('facts', { key: item.key, value: item.value.slice(0, 500) })
  for (const item of recent(state.timeline)) add('timeline', { key: item.key, value: item.value.slice(0, 500) })
  return context
}

export function isReviewedShareReady(rawState: unknown, lastMemorySequence: number, lastChapter: number, advanced = false): boolean {
  if (rawState == null) return !advanced // Existing public stories predate serial state.
  const parsed = SerialStateSchema.safeParse(rawState)
  return parsed.success && lastChapter > 0 && lastMemorySequence === lastChapter && parsed.data.lastReviewedChapter === lastChapter &&
    (advanced || !hasRequiredLocalArc(parsed.data) || lastChapter < parsed.data.localArc.dueChapter || !!parsed.data.localArc.resolvedBy)
}

// Counts in the extraction prompt are guidance. The model output token limit
// bounds the payload, while the evidence checks decide which entries to keep.
export const SerialDeltaSchema = z.object({
  characters: z.array(character).default([]),
  facts: z.array(fact).default([]),
  timeline: z.array(fact).default([]),
  promises: z.array(promise).default([]),
  unresolved: z.array(fact).default([]),
  resolvedThreads: z.array(z.object({ key: z.string().min(1), resolvedBy: evidence })).default([]),
  localArcResolvedBy: evidence.nullable().optional(),
  futurePlans: z.array(ChapterPlanSchema).default([]),
})
export type SerialDelta = z.infer<typeof SerialDeltaSchema>

export function exactSourceQuote(source: string, quote: string): string | null {
  if (source.includes(quote)) return quote
  const letters = /[\p{L}\p{N}]/u
  const compact = (value: string) => [...value].filter(char => letters.test(char)).join('')
  const chars = [...source]
  const kept: string[] = []
  const positions: number[] = []
  for (let index = 0; index < chars.length; index++) if (letters.test(chars[index])) { kept.push(chars[index]); positions.push(index) }
  const haystack = kept.join('')
  const locate = (candidate: string) => {
    const sought = compact(candidate)
    if (sought.length < 8) return null
    const start = haystack.indexOf(sought)
    if (start < 0 || haystack.indexOf(sought, start + 1) >= 0) return null
    return chars.slice(positions[start], positions[start + sought.length - 1] + 1).join('')
  }
  const whole = locate(quote)
  if (whole) return whole
  const clauses = quote.split(/[。！？!?；;]/)
  for (let index = 0; index < quote.length; index++) {
    if (/[，,：“”]/.test(quote[index])) clauses.push(quote.slice(index + 1))
  }
  clauses.sort((left, right) => compact(right).length - compact(left).length)
  for (const clause of clauses) if (compact(clause).length >= 12) {
    const match = locate(clause)
    if (match) return match
  }
  return null
}

export function canonicalizeSerialDelta(delta: SerialDelta, chapter: number, content: string): SerialDelta {
  const result = structuredClone(delta)
  const canonicalize = (item?: Evidence) => {
    if (item?.chapter === chapter) item.quote = exactSourceQuote(content, item.quote) || item.quote
  }
  for (const item of [...result.characters, ...result.facts, ...result.timeline, ...result.promises, ...result.unresolved]) {
    canonicalize(item.evidence)
    if ('resolvedBy' in item) canonicalize(item.resolvedBy)
  }
  canonicalize(result.localArcResolvedBy || undefined)
  for (const item of result.resolvedThreads || []) canonicalize(item.resolvedBy)
  return result
}

// A model can propose optional facts with quotes that do not occur in the chapter.
// Drop those proposals; the merge still blocks conflicts supported by real quotes.
export function discardUnsupportedDelta(delta: SerialDelta, previous: SerialState, chapter: number, content: string): SerialDelta {
  const supported = (source?: Evidence) => !!source && source.chapter === chapter && content.includes(source.quote)
  const oldPromises = new Set(previous.promises.map(item => item.id))
  return {
    ...delta,
    characters: delta.characters.filter(item => supported(item.evidence)),
    facts: delta.facts.filter(item => supported(item.evidence)),
    timeline: delta.timeline.filter(item => supported(item.evidence)),
    unresolved: delta.unresolved.filter(item => supported(item.evidence)),
    promises: delta.promises.filter(item =>
      (oldPromises.has(item.id) || supported(item.evidence)) && (!item.resolvedBy || supported(item.resolvedBy))),
    resolvedThreads: delta.resolvedThreads.filter(item => supported(item.resolvedBy)),
    localArcResolvedBy: delta.localArcResolvedBy && !supported(delta.localArcResolvedBy) ? null : delta.localArcResolvedBy,
  }
}

export function applySerialDelta(previous: SerialState, delta: SerialDelta): SerialState {
  const resolvedThreads = delta.resolvedThreads.map(item => {
    const old = previous.unresolved.find(point => point.key === item.key)
    if (!old) throw new Error(`Cannot resolve unknown thread: ${item.key}`)
    return { key: item.key, value: old.value, openedBy: old.evidence, resolvedBy: item.resolvedBy }
  })
  return {
    ...previous,
    characters: delta.characters,
    facts: delta.facts,
    timeline: delta.timeline,
    promises: delta.promises,
    unresolved: delta.unresolved,
    resolvedThreads: [...previous.resolvedThreads, ...resolvedThreads],
    // A delta may propose new plans, but existing chapter plans are immutable.
    chapterPlans: [...previous.chapterPlans, ...delta.futurePlans.filter(plan =>
      !previous.chapterPlans.some(existing => existing.chapter === plan.chapter))],
    localArc: { ...previous.localArc, ...(delta.localArcResolvedBy ? { resolvedBy: delta.localArcResolvedBy } : {}) },
  }
}

export function serialExtractionPrompt(previous: SerialState, chapter: number, content: string, advanced = false): string {
  const context = advanced ? advancedSerialPromptState(previous, chapter) : serialPromptState(previous, chapter)
  return `仅输出 JSON，不要 Markdown。提取本章新增/兑现的事实，旧条目由程序保留无需重复。角色无变化时不输出；只记录对后续剧情有持续影响的人物，忽略一次性路人；事实优先记录对后续有影响的变化，保留承诺和连续性所需的事件；value/description 尽量在80字符内；quote 选能证明变化的最短完整原句（最多300字符），不复制整段；同一事件不跨数组重复记录。把可能影响下一章的章末状态（关键物件的位置、持有人，或人物与场景状态）记录为 facts。若同一状态在本章内有多次变化，优先记录最后有正文证据的状态。
字段：characters[≤6] {id,name,aliases:[],role,physicalState?,mentalState?,evidence:{chapter,quote}}；facts[≤8]/timeline[≤6]/unresolved[≤6] {key,value,evidence}；promises[≤6] {id,dueChapter(正整数),description,evidence,resolvedBy?}；resolvedThreads {key,resolvedBy}${advanced ? '。不预测或规划后续情节。' : '；localArcResolvedBy: evidence|null；futurePlans[] {chapter,objective,beats,requiredPayoffs}。'}
规则：evidence.chapter=${chapter}，quote 原样摘录本章正文。key/id 稳定。旧 facts/timeline 的 key 不得改写 value，新事件用新 key。旧承诺兑现时原样复制 id/dueChapter/description/evidence 仅加 resolvedBy，不得改 dueChapter。未来事不标完成。无法定期限的放 unresolved 不捏造 dueChapter。已完成即时行动提取为 facts 不新增过期承诺。resolvedThreads 的 key 只能原样来自[既有全书档案]中的 unresolved 数组，不能缩写或自造；该数组为空时必须[]。同一事项不可同时写入 unresolved 和 resolvedThreads。本章新出现又解决的只进 facts。
[既有全书档案]\n${JSON.stringify(context)}\n[第${chapter}章正文]\n${content}`
}

function explicitCommitments(content: string, chapter: number): z.infer<typeof promise>[] {
  const items: z.infer<typeof promise>[] = []
  const seen = new Set<string>()
  const add = (quote: string, index: number) => {
    const clipped = quote.trim().slice(0, 300)
    if (!clipped || seen.has(clipped)) return
    seen.add(clipped)
    items.push({ id: `commitment:${chapter}:${index}`, dueChapter: chapter + 1, description: clipped, evidence: { chapter, quote: clipped } })
  }
  for (const match of content.matchAll(/[“「]([^”」]{0,240})[”」]/g)) {
    const quote = match[1]
    if (/明天/.test(quote) && /(?:交给|交到|提交|发送|送|放在|带上|来一趟|见面|赴约|开会|完成|核对|说明|处理|归还|偿还)/.test(quote)) {
      add(quote, match.index || 0)
    }
  }
  const sentencePattern = /[^.!?。！？;；\n]+[.!?。！？;；]?/g
  for (const match of content.matchAll(sentencePattern)) {
    const sentence = match[0].trim()
    if (!/\b(?:I|we)(?:\s+(?:will|shall|must|need to|have to|promise(?:d)?(?:\s+to|\s+that)?|guarantee(?:d)?(?:\s+that)?|swear(?:\s+that)?|agree(?:d)?(?:\s+to|\s+that)?|commit(?:ted)?\s+to|undertake)|['’]ll)\b/i.test(sentence)) continue
    if (!/\b(?:tomorrow|by\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|before\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|the\s+next\s+day)\b/i.test(sentence) && !/\b(?:I|we)\s+promise\b/i.test(sentence)) continue
    if (!/\b(?:send|submit|deliver|bring|return|finish|complete|check|verify|meet|call|pay|write|file|hand|put|leave|come|show|explain|fix|resolve|provide|make sure|take care)\b/i.test(sentence)) continue
    const index = (match.index || 0) + (match[0].length - match[0].trimStart().length)
    add(sentence, index)
  }
  return items
}

function commitmentAlreadyTracked(candidate: z.infer<typeof promise>, tracked: z.infer<typeof promise>[]): boolean {
  const quote = candidate.evidence.quote
  const target = /(人事部|桌上|小会议室|会议室|财务部|项目组)/.exec(quote)?.[1]
  return tracked.some(item => item.evidence.quote.includes(quote) || quote.includes(item.evidence.quote) ||
    (!!target && (item.description.includes(target) || item.evidence.quote.includes(target))))
}

export function reconcileExplicitCommitments(state: SerialState, chapter: number, content: string): SerialState {
  const result = structuredClone(state)
  for (const candidate of explicitCommitments(content, chapter)) if (!commitmentAlreadyTracked(candidate, result.promises)) result.promises.push(candidate)
  return result
}

export function parseJsonObject(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    return JSON.parse(text)
  } catch (error) {
    const match = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
    if (match) {
      try {
        return JSON.parse(match[0])
      } catch {
        throw error
      }
    }
    throw error
  }
}

export function normalizeSerialDeltaShape(raw: unknown, chapter: number): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const result = { ...raw } as Record<string, unknown>
  for (const key of ['characters', 'facts', 'timeline', 'promises', 'unresolved', 'resolvedThreads', 'futurePlans']) {
    const value = result[key]
    if (value == null || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)) result[key] = []
    else if (!Array.isArray(value)) result[key] = [value]
  }
  const hasEvidence = (item: unknown): boolean =>
    !!item && typeof item === 'object' && 'evidence' in item &&
    !!item.evidence && typeof item.evidence === 'object' &&
    'chapter' in item.evidence && 'quote' in item.evidence
  for (const key of ['characters', 'facts', 'timeline', 'unresolved']) {
    const arr = result[key]
    if (Array.isArray(arr)) result[key] = arr.filter(hasEvidence)
  }
  // Some models return just the quote for resolution evidence. The same
  // source checks still verify it against the current chapter before merging.
  const resolutionEvidence = (value: unknown) => {
    if (typeof value !== 'string') return value
    const quote = value.trim()
    return quote.length > 0 && quote.length <= 300 ? { chapter, quote } : value
  }
  const normalizeResolution = (item: unknown) => {
    if (!item || typeof item !== 'object' || !('resolvedBy' in item)) return item
    const { resolvedBy, ...rest } = item
    return { ...rest, resolvedBy: resolutionEvidence(resolvedBy) }
  }
  if (Array.isArray(result.promises)) result.promises = result.promises.filter(hasEvidence).map(item =>
    normalizeResolution(item.resolvedBy === null ? { ...item, resolvedBy: undefined } : item))
  if (Array.isArray(result.resolvedThreads)) result.resolvedThreads = result.resolvedThreads.map(normalizeResolution)
  result.localArcResolvedBy = resolutionEvidence(result.localArcResolvedBy)
  return result
}

function serialStateWithPlans(pov: SerialState['pov'], protagonist: string, localGoal: string, plans: SerialState['chapterPlans']): SerialState {
  return SerialStateSchema.parse({ version: 1, pov, protagonist, characters: [], facts: [], timeline: [], promises: [], unresolved: [], chapterPlans: plans, localArc: { goal: localGoal, dueChapter: 5 }, lastReviewedChapter: 0 })
}

export function initialSerialState(pov: SerialState['pov'], protagonist: string, localGoal: string, plans: SerialState['chapterPlans']): SerialState {
  if (new Set(plans.map(p => p.chapter)).size !== plans.length || plans.length < 5 || !plans.some(p => p.chapter === 5)) throw new Error('Five distinct chapter plans are required')
  return serialStateWithPlans(pov, protagonist, localGoal, plans)
}

// Do not infer chapter-wide obligations from isolated premise keywords.
export function extractThemeDirectives(premise: string): ThemeDirective[] {
  void premise
  return []
}

export function themeDirectiveContentKeywords(id: string): string[] {
  switch (id) {
    case 'discipline-scene':
      return ['惩', '罚', '打屁股', '光屁股', '挨打', '管教', '训诫',
              '体罚', '木尺', '戒尺', '藤条', '余痛', '红肿', '伤痕',
              '反思', 'discipline', 'punish', 'spank']
    case 'shame-tension':
      return ['羞', '难堪', '屈辱', '无地自容', '恐惧', '心虚', 'shame']
    case 'exposure-detail':
      return ['脱', '光着', '裸', '暴露', 'bare', 'strip']
    case 'resistance-arc':
      return ['挣扎', '抗拒', '不肯', '死死', '攥', 'resist']
    case 'contract-premise':
      return ['规矩', '契约', '约定', '违规', '事由', 'rule', 'contract']
    default:
      return []
  }
}

const defaultArcGoal = '解决开篇的主要冲突，给出可核查的阶段结果'
export function hasRequiredLocalArc(state: SerialState) {
  return state.localArc.goal !== defaultArcGoal && state.localArc.goal !== '未指定'
}
const defaultChapterPlans = [
  { chapter: 1, objective: '建立主要冲突与明确的短期目标', beats: ['说明人物和事件起因', '让主角作出第一项具体行动'], requiredPayoffs: [] },
  { chapter: 2, objective: '调查并核对关键事实', beats: ['追查第一章留下的证据', '发现阻碍目标的新事实'], requiredPayoffs: [] },
  { chapter: 3, objective: '让人物针对事实正面交锋', beats: ['处理第二章发现的阻碍', '确定可执行的解决方案'], requiredPayoffs: [] },
  { chapter: 4, objective: '执行方案并承担后果', beats: ['落实第三章的决定', '让行动改变外部局面'], requiredPayoffs: [] },
  { chapter: 5, objective: '兑现开篇的局部目标', beats: ['交代主要冲突的阶段结果', '留下新的后续悬念'], requiredPayoffs: [defaultArcGoal] },
]

export function isPresetChapterPlan(plan: SerialState['chapterPlans'][number] | undefined) {
  if (!plan) return false
  const preset = defaultChapterPlans.find(item => item.chapter === plan.chapter)
  return !!preset && preset.objective === plan.objective &&
    JSON.stringify(preset.beats) === JSON.stringify(plan.beats) &&
    JSON.stringify(preset.requiredPayoffs) === JSON.stringify(plan.requiredPayoffs)
}

export function advancedSerialPromptState(state: SerialState, chapter: number, maxChars?: number) {
  const context = serialPromptState(state, chapter, maxChars)
  return {
    ...context,
    pov: undefined,
    protagonist: undefined,
    chapterPlan: undefined,
    localArc: undefined,
    themeDirectives: undefined,
  }
}

export function defaultSerialState(
  opening: string,
  premise: string,
  advanced = false,
  options?: { includeDefaultPlans?: boolean },
): SerialState {
  if (advanced) return serialStateWithPlans('third', '主角', '未指定', [])
  const narration = opening.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|"[^"]*"|(?<!\w)'[^'\n]{2,}'(?!\w)/g, '')
  const pov = /我|\b(?:I|me|my|mine|we|us|our|ours)\b/i.test(narration) ? 'first' : 'third'
  const protagonist = /(?:主角|主人公|姓名)[：:]\s*([\u4e00-\u9fa5]{2,4})/.exec(premise)?.[1] || '主角'
  const state = options?.includeDefaultPlans
    ? initialSerialState(pov, protagonist, defaultArcGoal, defaultChapterPlans)
    : serialStateWithPlans(pov, protagonist, defaultArcGoal, [])
  state.themeDirectives = extractThemeDirectives(premise)
  return state
}

/**
 * Format the current chapter plan and non-evidence continuity state into
 * readable Chinese sections for prose generation prompts.
 */
export function formatChapterPlanForWriting(
  state: SerialState,
  chapter: number,
  options?: { isWeakReference?: boolean; maxChars?: number },
): string {
  const maxChars = options?.maxChars ?? 6000
  if (maxChars <= 0) return ''

  const chapterPlan = state.chapterPlans.find(item => item.chapter === chapter)
  const sections: string[] = []
  let totalLength = 0

  const pushSection = (section: string): boolean => {
    if (!section) return true
    const added = section.length + (sections.length > 0 ? 2 : 0)
    if (totalLength + added > maxChars) return false
    sections.push(section)
    totalLength += added
    return true
  }

  if (chapterPlan) {
    const planHeader = options?.isWeakReference
      ? '[参考节奏计划（弱参考——作者已给出明确指令，如有任何冲突必须无条件以作者指令为准，切勿强行套回旧计划）]'
      : `[第${chapter}章节奏计划]`
    const planLines = [
      planHeader,
      `章节目标：${chapterPlan.objective}`,
      `关键节拍：\n${chapterPlan.beats.map((beat, index) => `${index + 1}. ${beat}`).join('\n')}`,
    ]
    if (chapterPlan.requiredPayoffs.length) {
      planLines.push(`必需回收点：\n${chapterPlan.requiredPayoffs.map(payoff => `- ${payoff}`).join('\n')}`)
    }
    const planText = planLines.join('\n')
    if (!pushSection(planText)) {
      return planText.slice(0, maxChars)
    }
  }

  const metaLines: string[] = [
    `叙述视角：${state.pov === 'first' ? '第一人称' : '第三人称'}`,
  ]
  if (state.protagonist && state.protagonist !== '主角') {
    metaLines.push(`主要人物：${state.protagonist.slice(0, 200)}`)
  }
  if (hasRequiredLocalArc(state) && !state.localArc.resolvedBy) {
    metaLines.push(`阶段目标（第${state.localArc.dueChapter}章前）：${state.localArc.goal.slice(0, 500)}`)
  }

  const recent = <T extends { evidence: Evidence }>(items: T[]) =>
    [...items].sort((left, right) => right.evidence.chapter - left.evidence.chapter)

  const openPromises = [...state.promises.filter(item => !item.resolvedBy)]
    .sort((left, right) => left.dueChapter - right.dueChapter)
    .map(item => `- [第${item.dueChapter}章到期｜${item.id}] ${item.description.slice(0, 300)}`)

  const unresolvedLines = recent(state.unresolved)
    .map(item => `- ${item.key}：${item.value.slice(0, 500)}`)

  const characterLines = recent(state.characters).map(item => {
    const aliases = item.aliases.length
      ? `（别名：${item.aliases.slice(0, 10).map(alias => alias.slice(0, 100)).join('、')}）`
      : ''
    const states = [
      item.physicalState ? `身体状态：${item.physicalState.slice(0, 300)}` : '',
      item.mentalState ? `心理状态：${item.mentalState.slice(0, 300)}` : '',
    ].filter(Boolean).join('；')
    return `- ${item.name.slice(0, 100)}${aliases}：${item.role.slice(0, 500)}${states ? `（${states}）` : ''}`
  })

  const factLines = recent(state.facts)
    .map(item => `- ${item.key}：${item.value.slice(0, 500)}`)

  const timelineLines = recent(state.timeline)
    .map(item => `- ${item.key}：${item.value.slice(0, 500)}`)

  const groups: { title: string; lines: string[] }[] = [
    { title: '【已确立的连续性设定】', lines: metaLines },
    { title: '【待兑现承诺】', lines: openPromises },
    { title: '【未解线索】', lines: unresolvedLines },
    { title: '【已知人物】', lines: characterLines },
    { title: '【既定事实】', lines: factLines },
    { title: '【时间线】', lines: timelineLines },
  ]

  for (const group of groups) {
    if (!group.lines.length) continue
    const kept: string[] = []
    let groupLength = group.title.length
    const separatorCost = sections.length > 0 ? 2 : 0
    if (totalLength + separatorCost + groupLength > maxChars) break
    for (const line of group.lines) {
      const lineCost = 1 + line.length
      if (totalLength + separatorCost + groupLength + lineCost > maxChars) break
      kept.push(line)
      groupLength += lineCost
    }
    if (kept.length) {
      pushSection(`${group.title}\n${kept.join('\n')}`)
    }
  }

  return sections.join('\n\n').slice(0, maxChars)
}

function evidenceInText(item: Evidence, chapter: number, text: string): boolean {
  return item.chapter === chapter && text.includes(item.quote)
}

// An extraction is a delta. Missing entries never erase established book facts.
export function mergeSerialState(previous: SerialState, proposed: SerialState, chapter: number, content: string): { state: SerialState; issues: ContinuityIssue[] } {
  const issues: ContinuityIssue[] = []
  const next = structuredClone(previous)
  if (proposed.pov !== previous.pov || proposed.protagonist !== previous.protagonist) issues.push({ code: 'BOOK_IDENTITY_CHANGED', detail: '叙述人称或主角被改动', blocking: false })
  if (chapter !== previous.lastReviewedChapter + 1) issues.push({ code: 'OUT_OF_ORDER', detail: '记忆章节不连续', blocking: false })
  for (const item of proposed.chapterPlans) {
    const old = next.chapterPlans.find(plan => plan.chapter === item.chapter)
    if (old && JSON.stringify(old) !== JSON.stringify(item)) issues.push({ code: 'PLAN_CHANGED', detail: `第${item.chapter}章计划被改写`, blocking: false })
    else if (!old && item.chapter > chapter) next.chapterPlans.push(item)
  }
  const mergeFacts = (field: 'facts' | 'timeline' | 'unresolved') => {
    const map = new Map(next[field].map(item => [item.key, item]))
    for (const item of proposed[field]) {
      // Resolved threads cannot be reopened by a duplicate extraction entry.
      if (field === 'unresolved' && next.resolvedThreads.some(thread => thread.key === item.key)) continue
      const old = map.get(item.key)
      if (old && old.value === item.value) continue
      if (!evidenceInText(item.evidence, chapter, content)) { issues.push({ code: 'UNSUPPORTED_FACT', detail: `${field}: ${item.key}`, evidence: item.evidence.quote, blocking: false }); continue }
      // Open questions evolve as the investigation progresses. Their current
      // status may change with chapter evidence; established facts stay immutable.
      if (field !== 'unresolved' && old && old.value !== item.value) { issues.push({ code: 'FACT_CONFLICT', detail: `${item.key}: ${old.value} → ${item.value}`, evidence: item.evidence.quote, blocking: true }); continue }
      map.set(item.key, item)
    }
    next[field] = [...map.values()]
  }
  mergeFacts('facts'); mergeFacts('timeline')
  for (const item of proposed.resolvedThreads) {
    if (next.resolvedThreads.some(old => old.key === item.key)) continue
    const open = next.unresolved.find(point => point.key === item.key)
    if (!open || open.value !== item.value || JSON.stringify(open.evidence) !== JSON.stringify(item.openedBy)) {
      issues.push({ code: 'UNKNOWN_THREAD_RESOLUTION', detail: item.key, blocking: false }); continue
    }
    if (!evidenceInText(item.resolvedBy, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_THREAD_RESOLUTION', detail: item.key, evidence: item.resolvedBy.quote, blocking: false }); continue
    }
    next.unresolved = next.unresolved.filter(point => point.key !== item.key)
    next.resolvedThreads.push(item)
  }
  // Resolve against the original open question before applying status updates,
  // so openedBy retains its original provenance when both occur in one delta.
  mergeFacts('unresolved')
  const names = new Map<string, string>()
  for (const item of next.characters) for (const name of [item.name, ...item.aliases]) names.set(name, item.id)
  for (const item of proposed.characters) {
    const old = next.characters.find(character => character.id === item.id)
    if (old && old.name !== item.name) { issues.push({ code: 'NAME_CONFLICT', detail: `${old.name}被改为${item.name}`, evidence: item.evidence.quote, blocking: false }); continue }
    if (old && old.role === item.role && item.aliases.every(alias => old.aliases.includes(alias)) && !item.physicalState && !item.mentalState) continue
    if (!evidenceInText(item.evidence, chapter, content)) { issues.push({ code: 'UNSUPPORTED_IDENTITY', detail: item.name, blocking: false }); continue }
    if (item.aliases.some(alias => !old?.aliases.includes(alias) && !content.includes(alias))) { issues.push({ code: 'UNSUPPORTED_ALIAS', detail: item.name, blocking: false }); continue }
    const collision = [item.name, ...item.aliases].find(name => names.has(name) && names.get(name) !== item.id)
    if (collision) { issues.push({ code: 'ALIAS_CONFLICT', detail: `${collision}指向不同角色`, blocking: false }); continue }
    if (old && old.role !== item.role) { issues.push({ code: 'ROLE_CONFLICT', detail: `${item.name}身份改变: ${old.role} → ${item.role}`, evidence: item.evidence.quote, blocking: false }); continue }
    if (!old) next.characters.push({ ...item, aliasEvidence: Object.fromEntries(item.aliases.map(alias => [alias, item.evidence])) })
    else {
      old.aliasEvidence ||= {}
      for (const alias of item.aliases) if (!old.aliases.includes(alias)) old.aliasEvidence[alias] = item.evidence
      old.aliases = [...new Set([...old.aliases, ...item.aliases])]
      if (item.physicalState) old.physicalState = item.physicalState
      if (item.mentalState) old.mentalState = item.mentalState
      if (item.physicalState || item.mentalState) old.stateEvidence = item.evidence
    }
    for (const name of [item.name, ...item.aliases]) names.set(name, item.id)
  }
  const promises = new Map(next.promises.map(item => [item.id, item]))
  for (const item of proposed.promises) {
    const old = promises.get(item.id)
    if (old && old.description === item.description && old.dueChapter === item.dueChapter &&
      (!item.resolvedBy || JSON.stringify(item.resolvedBy) === JSON.stringify(old.resolvedBy))) continue
    if (old?.resolvedBy && item.resolvedBy && JSON.stringify(old.resolvedBy) !== JSON.stringify(item.resolvedBy)) {
      issues.push({ code: 'PROMISE_RESOLUTION_CONFLICT', detail: item.id, evidence: item.resolvedBy.quote, blocking: false }); continue
    }
    if ((!old && !evidenceInText(item.evidence, chapter, content)) || (item.resolvedBy && !evidenceInText(item.resolvedBy, chapter, content))) { issues.push({ code: 'UNSUPPORTED_PROMISE', detail: item.description, blocking: false }); continue }
    if (old && (old.description !== item.description || old.dueChapter !== item.dueChapter)) { issues.push({ code: 'PROMISE_CONFLICT', detail: item.id, blocking: false }); continue }
    promises.set(item.id, old ? { ...old, resolvedBy: old.resolvedBy || item.resolvedBy } : item)
  }
  next.promises = [...promises.values()]
  next.promises = reconcileExplicitCommitments(next, chapter, content).promises
  if (proposed.localArc.resolvedBy && JSON.stringify(proposed.localArc.resolvedBy) !== JSON.stringify(previous.localArc.resolvedBy)) {
    if (evidenceInText(proposed.localArc.resolvedBy, chapter, content)) next.localArc.resolvedBy = proposed.localArc.resolvedBy
    else issues.push({ code: 'UNSUPPORTED_ARC_PAYOFF', detail: previous.localArc.goal, blocking: false })
  }
  for (const item of next.promises) if (!item.resolvedBy && item.dueChapter <= chapter) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, evidence: item.evidence.quote, blocking: false })
  if (hasRequiredLocalArc(next) && chapter >= next.localArc.dueChapter && !next.localArc.resolvedBy) issues.push({ code: 'LOCAL_ARC_OPEN', detail: next.localArc.goal, blocking: false })
  // Theme directives are author-defined and must never be lost during merge.
  if (next.themeDirectives.length === 0 && previous.themeDirectives.length > 0) {
    next.themeDirectives = previous.themeDirectives
  }
  if (!issues.some(item => item.blocking)) next.lastReviewedChapter = chapter
  return { state: next, issues }
}

function narrative(text: string): string {
  return text.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|\"[^\"]*\"|(?<!\w)'[^'\n]{2,}'(?!\w)/g, '')
}

export function inspectChapter(content: string, previous: SerialState, chapter: number, priorContents: string[] = [], advanced = false): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  const prose = narrative(content)
  const chineseFirst = (prose.match(/我(?:的|们|想|看|听|知|说|站|走|手|心|把|抬|低|又|没|不|在|是|被|能|要|只|还|忽|终|感|身|闭|睁|转|坐|起|记)/g) || []).length
  const chineseThird = (prose.match(new RegExp(`${escapeRegExp(previous.protagonist)}|她(?:的|想|看|听|知|说|站|走|手|心|把|抬|低|又|没|不|在|是|被|能|要|只|还|忽|终|感|身|闭|睁|转|坐|起|记)`, 'g')) || []).length
  const first = chineseFirst + (prose.match(/\b(?:I|me|my|mine|we|us|our|ours)\b/gi) || []).length
  const third = chineseThird + (prose.match(/\b(?:he|she|they)\b/gi) || []).length
  // Pronoun counts can flag a perspective change, but cannot establish that it violates an author requirement.
  if (!advanced && previous.pov === 'first' && third >= 8 && third > first * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章可能改用了第三人称`, blocking: false })
  if (!advanced && previous.pov === 'third' && first >= 8 && first > third * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章可能改用了第一人称`, blocking: false })
  for (const { code, detail, evidence } of inspectProseDates(content, priorContents.at(-1))) {
    issues.push({ code, detail, evidence, blocking: false })
  }
  const paragraphs = prose.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)
  const previousParagraphs = new Set(priorContents.flatMap(text => narrative(text).split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)))
  for (const paragraph of paragraphs) if (previousParagraphs.has(paragraph)) { issues.push({ code: 'REPEATED_PARAGRAPH', detail: '整段正文与前章重复', evidence: paragraph.slice(0, 100), blocking: false }); break }
  if (!advanced && !previous.chapterPlans.some(plan => plan.chapter === chapter)) issues.push({ code: 'MISSING_CHAPTER_PLAN', detail: `第${chapter}章没有逐章计划`, blocking: false })
  for (const directive of (advanced ? [] : previous.themeDirectives).filter(d => d.frequency === 'every')) {
    const keywords = themeDirectiveContentKeywords(directive.id)
    if (keywords.length > 0 && !keywords.some(kw => content.includes(kw))) {
      issues.push({ code: 'MISSING_THEME_DIRECTIVE', detail: directive.description, blocking: false })
    }
  }
  return issues
}

function escapeRegExp(text: string): string { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export function planContext(state: SerialState, chapter: number, maxChars?: number): string {
  const plan = state.chapterPlans.find(item => item.chapter === chapter)
  if (!plan) throw new Error(`Missing plan for chapter ${chapter}`)
  return JSON.stringify(serialPromptState(state, chapter, maxChars))
}

export function auditSerialBook(state: SerialState, chapters: string[]): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  if (chapters.length !== state.lastReviewedChapter) issues.push({ code: 'CHAPTER_COUNT_MISMATCH', detail: '正文与记忆章节数不一致', blocking: false })
  chapters.forEach((content, index) => issues.push(...inspectChapter(content, state, index + 1, chapters.slice(0, index))))
  const check = (item: Evidence, label: string) => {
    if (!chapters[item.chapter - 1]?.includes(item.quote)) issues.push({ code: 'BROKEN_EVIDENCE', detail: label, evidence: item.quote, blocking: false })
  }
  for (const item of [...state.characters, ...state.facts, ...state.timeline, ...state.unresolved]) check(item.evidence, '全书事实证据不在正文中')
  for (const item of state.resolvedThreads) { check(item.openedBy, `线索提出：${item.key}`); check(item.resolvedBy, `线索解决：${item.key}`) }
  for (const item of state.characters) if (item.stateEvidence) check(item.stateEvidence, `角色状态：${item.name}`)
  for (const item of state.characters) for (const [alias, source] of Object.entries(item.aliasEvidence || {})) check(source, `角色别名：${alias}`)
  for (const item of state.promises) {
    check(item.evidence, `承诺：${item.description}`)
    if (item.resolvedBy) check(item.resolvedBy, `承诺兑现：${item.description}`)
    else if (item.dueChapter <= chapters.length) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: false })
  }
  chapters.forEach((content, index) => {
    for (const candidate of explicitCommitments(content, index + 1)) if (!commitmentAlreadyTracked(candidate, state.promises)) {
      issues.push({ code: 'UNTRACKED_COMMITMENT', detail: candidate.description, evidence: candidate.evidence.quote, blocking: false })
    }
  })
  if (state.localArc.resolvedBy) check(state.localArc.resolvedBy, `局部目标：${state.localArc.goal}`)
  else if (hasRequiredLocalArc(state) && state.localArc.dueChapter <= chapters.length) issues.push({ code: 'LOCAL_ARC_OPEN', detail: state.localArc.goal, blocking: false })
  return issues
}

export function auditSerialChapter(state: SerialState, chapter: number, content: string, priorContent = '', advanced = false): ContinuityIssue[] {
  const issues = inspectChapter(content, state, chapter, priorContent ? [priorContent] : [], advanced)
  const check = (source: Evidence | undefined, label: string) => {
    if (source?.chapter === chapter && !content.includes(source.quote)) issues.push({ code: 'BROKEN_EVIDENCE', detail: label, evidence: source.quote, blocking: false })
  }
  for (const item of [...state.characters, ...state.facts, ...state.timeline, ...state.unresolved]) check(item.evidence, '全书事实证据不在正文中')
  for (const item of state.characters) {
    check(item.stateEvidence, `角色状态：${item.name}`)
    for (const source of Object.values(item.aliasEvidence || {})) check(source, `角色别名：${item.name}`)
  }
  for (const item of state.promises) {
    check(item.evidence, `承诺：${item.description}`)
    check(item.resolvedBy, `承诺兑现：${item.description}`)
    if (!item.resolvedBy && item.dueChapter <= chapter) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: false })
  }
  for (const item of state.resolvedThreads) { check(item.openedBy, item.key); check(item.resolvedBy, item.key) }
  check(state.localArc.resolvedBy, state.localArc.goal)
  for (const candidate of explicitCommitments(content, chapter)) if (!commitmentAlreadyTracked(candidate, state.promises)) {
    issues.push({ code: 'UNTRACKED_COMMITMENT', detail: candidate.description, evidence: candidate.evidence.quote, blocking: false })
  }
  return issues
}
