import { z } from 'zod'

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
    localArc: { ...state.localArc, goal: state.localArc.goal.slice(0, 500) },
    chapterPlan: state.chapterPlans.find(item => item.chapter === chapter),
    themeDirectives: state.themeDirectives.map(d => ({ id: d.id, description: d.description, frequency: d.frequency })),
    characters: [] as { id: string; name: string; aliases: string[]; role: string; physicalState?: string; mentalState?: string }[],
    facts: [] as { key: string; value: string }[],
    timeline: [] as { key: string; value: string }[],
    promises: [] as SerialState['promises'],
    unresolved: [] as { key: string; value: string }[],
  }
  const add = <K extends 'characters' | 'facts' | 'timeline' | 'promises' | 'unresolved'>(key: K, item: typeof context[K][number]) => {
    const next = [...context[key], item]
    const candidate = { ...context, [key]: next }
    if (JSON.stringify(candidate).length <= maxChars) context[key] = next as typeof context[K]
  }
  const recent = <T extends { evidence: Evidence }>(items: T[]) =>
    [...items].sort((left, right) => right.evidence.chapter - left.evidence.chapter)
  // Unresolved obligations are the most important facts for the next chapter.
  for (const item of [...state.promises.filter(item => !item.resolvedBy)].sort((left, right) => left.dueChapter - right.dueChapter)) add('promises', item)
  for (const item of recent(state.unresolved)) add('unresolved', { key: item.key.slice(0, 100), value: item.value.slice(0, 500) })
  for (const item of recent(state.characters)) add('characters', {
    id: item.id.slice(0, 100), name: item.name.slice(0, 100), aliases: item.aliases.slice(0, 10).map(alias => alias.slice(0, 100)),
    role: item.role.slice(0, 500), physicalState: item.physicalState?.slice(0, 300), mentalState: item.mentalState?.slice(0, 300),
  })
  for (const item of recent(state.facts)) add('facts', { key: item.key.slice(0, 100), value: item.value.slice(0, 500) })
  for (const item of recent(state.timeline)) add('timeline', { key: item.key.slice(0, 100), value: item.value.slice(0, 500) })
  return context
}

export function isReviewedShareReady(rawState: unknown, lastMemorySequence: number, lastChapter: number): boolean {
  if (rawState == null) return true // Existing public stories predate serial state.
  const parsed = SerialStateSchema.safeParse(rawState)
  return parsed.success && lastChapter > 0 && lastMemorySequence === lastChapter && parsed.data.lastReviewedChapter === lastChapter &&
    (lastChapter < parsed.data.localArc.dueChapter || !!parsed.data.localArc.resolvedBy)
}

export const SerialDeltaSchema = z.object({
  characters: z.array(character).max(6).default([]),
  facts: z.array(fact).max(8).default([]),
  timeline: z.array(fact).max(6).default([]),
  promises: z.array(promise).max(6).default([]),
  unresolved: z.array(fact).max(6).default([]),
  resolvedThreads: z.array(z.object({ key: z.string().min(1), resolvedBy: evidence })).max(30).default([]),
  localArcResolvedBy: evidence.nullable().optional(),
  futurePlans: z.array(ChapterPlanSchema).max(5).default([]),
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

export function serialExtractionPrompt(previous: SerialState, chapter: number, content: string): string {
  const context = serialPromptState(previous, chapter)
  return `你是小说事实编辑，只返回一个 JSON 对象，不要 Markdown。仅提取本章新增或明确兑现的事实，绝不重写全书档案。数组允许为空。\n字段严格为 characters、facts、timeline、promises、unresolved、resolvedThreads、localArcResolvedBy、futurePlans。\ncharacters 每项 {id,name,aliases:[],role,physicalState?:string,mentalState?:string,evidence:{chapter,quote}}；facts/timeline/unresolved 每项 {key,value,evidence:{chapter,quote}}；resolvedThreads 每项 {key,resolvedBy:{chapter,quote}}，只填写本章真正解决的旧线索，沿用旧 key；promises 每项 {id,dueChapter,description,evidence:{chapter,quote},resolvedBy?:{chapter,quote}}；localArcResolvedBy 为证据对象或 null；futurePlans 为新章 {chapter,objective,beats,requiredPayoffs}。\n最多 6 个角色、8 个关键事实、6 条时间点、6 个承诺、6 条悬念。key/id 必须稳定。quote 必须原样摘录本章正文，chapter 必须是 ${chapter}；旧承诺若兑现，必须原样复制旧承诺的 id、dueChapter、description、evidence，仅新增本章的 resolvedBy。不得把下章才会发生的事标为完成。仅记录影响后续连续性的关键变化；旧条目由程序保留，无需重复。futurePlans 可为空。facts/timeline 的既有 key 对应已经发生的历史事实，不得复述改写旧 value；后续新事件使用新 key。unresolved 表示未决线索的当前进展，同一 key 可凭本章证据更新；已经完全查清的旧线索改用 resolvedThreads。quote 使用足以支持条目的简短原文，避免重复整段正文。dueChapter 必须是正整数字段，绝不能填 null、字符串或省略。新承诺只有在正文或既有计划能确定兑现章节时才进入 promises；无法确定期限的未决事项放入 unresolved，不得捏造期限。旧承诺的 dueChapter 不得更改；本章已完成的即时行动应提取为 facts，不要新增已过期的承诺。resolvedThreads 的 key 只能来自以下已存在的未决事项列表：${JSON.stringify(previous.unresolved.map(item => item.key))}。列表为空时 resolvedThreads 必须为 []。本章新出现又解决的问题只进入 facts，绝不能在 resolvedThreads 自造 key，也不要将同一事项同时写入 unresolved 和 resolvedThreads。\n[既有全书档案]\n${JSON.stringify(context)}\n[第${chapter}章正文]\n${content}`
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

export function normalizeSerialDeltaShape(raw: unknown): unknown {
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
  const promises = result.promises
  if (Array.isArray(promises)) {
    result.promises = promises.filter(hasEvidence).map((item: unknown) => {
      if (item && typeof item === 'object' && 'resolvedBy' in item && (item as Record<string, unknown>).resolvedBy === null) {
        const rest = { ...item as Record<string, unknown> }
        delete rest.resolvedBy
        return rest
      }
      return item
    })
  }
  return result
}

export function initialSerialState(pov: 'first' | 'third', protagonist: string, localGoal: string, plans: z.infer<typeof ChapterPlanSchema>[]): SerialState {
  if (new Set(plans.map(p => p.chapter)).size !== plans.length || plans.length < 5 || !plans.some(p => p.chapter === 5)) throw new Error('Five distinct chapter plans are required')
  return SerialStateSchema.parse({ version: 1, pov, protagonist, characters: [], facts: [], timeline: [], promises: [], unresolved: [], chapterPlans: plans, localArc: { goal: localGoal, dueChapter: 5 }, lastReviewedChapter: 0 })
}

export function extractThemeDirectives(premise: string): ThemeDirective[] {
  const directives: ThemeDirective[] = []
  const seen = new Set<string>()
  const add = (id: string, description: string, frequency: ThemeDirective['frequency'] = 'most') => {
    if (seen.has(id)) return
    seen.add(id)
    directives.push({ id, description, frequency })
  }
  if (/训诫|管教|惩戒|惩罚|家法|体罚|戒尺|藤条|打屁股|discipline|punishment|spank/i.test(premise)) {
    add('discipline-scene', '每章须包含实质性的训诫/管教/惩戒情节或其直接后果（余痛、反思、伤痕处理等），不得整章回避核心题材', 'every')
  }
  if (/羞耻|羞辱|难堪|屈辱|无地自容|shame|humiliat/i.test(premise)) {
    add('shame-tension', '保持羞耻感与心理张力的描写，即便非惩戒章节也应有心理余波或恐惧预期')
  }
  if (/脱|光|裸|bare|strip|naked/i.test(premise)) {
    add('exposure-detail', '涉及惩戒场景时必须包含明确的暴露与脱衣细节，不得隔衣或跳过')
  }
  if (/挣扎|抗拒|拉锯|reluctan|resist|struggle/i.test(premise)) {
    add('resistance-arc', '受罚者须经历从抗拒到被迫屈服的心理弧线，不得直接顺从')
  }
  if (/契约|规矩|约定|contract|agreement|rule/i.test(premise)) {
    add('contract-premise', '惩戒必须以契约/规矩为前提，每次惩戒前须交代违规事由')
  }
  return directives
}

export function defaultSerialState(opening: string, premise: string): SerialState {
  const narration = opening.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|"[^"]*"|(?<!\w)'[^'\n]{2,}'(?!\w)/g, '')
  const pov = /我|\b(?:I|me|my|mine|we|us|our|ours)\b/i.test(narration) ? 'first' : 'third'
  const protagonist = /(?:主角|主人公|姓名)[：:]\s*([\u4e00-\u9fa5]{2,4})/.exec(premise)?.[1] || '主角'
  const state = initialSerialState(pov, protagonist, '解决开篇的主要冲突，给出可核查的阶段结果', [
    { chapter: 1, objective: '建立主要冲突与明确的短期目标', beats: ['说明人物和事件起因', '让主角作出第一项具体行动'], requiredPayoffs: [] },
    { chapter: 2, objective: '调查并核对关键事实', beats: ['追查第一章留下的证据', '发现阻碍目标的新事实'], requiredPayoffs: [] },
    { chapter: 3, objective: '让人物针对事实正面交锋', beats: ['处理第二章发现的阻碍', '确定可执行的解决方案'], requiredPayoffs: [] },
    { chapter: 4, objective: '执行方案并承担后果', beats: ['落实第三章的决定', '让行动改变外部局面'], requiredPayoffs: [] },
    { chapter: 5, objective: '兑现开篇的局部目标', beats: ['交代主要冲突的阶段结果', '留下新的后续悬念'], requiredPayoffs: ['解决开篇的主要冲突，给出可核查的阶段结果'] },
  ])
  state.themeDirectives = extractThemeDirectives(premise)
  return state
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
  if (chapter >= next.localArc.dueChapter && !next.localArc.resolvedBy) issues.push({ code: 'LOCAL_ARC_OPEN', detail: next.localArc.goal, blocking: false })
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

const ENGLISH_WEEKDAYS: Record<string, number> = {
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7,
}
const CHINESE_WEEKDAYS: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

function weekdayNumber(value: string): number | undefined {
  return CHINESE_WEEKDAYS[value] ?? ENGLISH_WEEKDAYS[value.toLowerCase()]
}

function todayWeekdayMentions(text: string): { index: number; day: number }[] {
  const mentions: { index: number; day: number }[] = []
  for (const match of text.matchAll(/今天(?:是|为)?周([一二三四五六日天])/g)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])! })
  for (const match of text.matchAll(/\btoday(?:\s+is|\s+was)?\s*[, :]?\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])! })
  return mentions.sort((left, right) => left.index - right.index)
}

function tomorrowWeekdayMentions(text: string): { index: number; day: number; match: string }[] {
  const mentions: { index: number; day: number; match: string }[] = []
  for (const match of text.matchAll(/明天(?:是)?周([一二三四五六日天])/g)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])!, match: match[0] })
  for (const match of text.matchAll(/\btomorrow(?:\s+will\s+be|\s+is)?\s*[,(:]?\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi)) mentions.push({ index: match.index || 0, day: weekdayNumber(match[1])!, match: match[0] })
  return mentions.sort((left, right) => left.index - right.index)
}

function chapterWeekday(text: string): { index: number; day: number } | undefined {
  const chinese = /周([一二三四五六日天])/.exec(text.slice(0, 180))
  if (chinese) return { index: chinese.index || 0, day: weekdayNumber(chinese[1])! }
  const english = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.exec(text.slice(0, 180))
  if (english) return { index: english.index || 0, day: weekdayNumber(english[1])! }
  return undefined
}

function dayAdvanceCount(text: string): number {
  return [...text.matchAll(/第二天|次日|隔天|\b(?:the\s+)?(?:next|following)\s+day\b|\bthe\s+day\s+after\b/gi)].length
}

export function inspectChapter(content: string, previous: SerialState, chapter: number, priorContents: string[] = []): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  const prose = narrative(content)
  const chineseFirst = (prose.match(/我(?:的|们|想|看|听|知|说|站|走|手|心|把|抬|低|又|没|不|在|是|被|能|要|只|还|忽|终|感|身|闭|睁|转|坐|起|记)/g) || []).length
  const chineseThird = (prose.match(new RegExp(`${escapeRegExp(previous.protagonist)}|她(?:的|想|看|听|知|说|站|走|手|心|把|抬|低|又|没|不|在|是|被|能|要|只|还|忽|终|感|身|闭|睁|转|坐|起|记)`, 'g')) || []).length
  const first = chineseFirst + (prose.match(/\b(?:I|me|my|mine|we|us|our|ours)\b/gi) || []).length
  const third = chineseThird + (prose.match(/\b(?:he|she|they)\b/gi) || []).length
  if (previous.pov === 'first' && third >= 8 && third > first * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章主体变成第三人称`, blocking: true })
  if (previous.pov === 'third' && first >= 8 && first > third * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章主体变成第一人称`, blocking: true })
  const explicitToday = todayWeekdayMentions(content)
  const openingWeekday = chapterWeekday(content)
  for (const tomorrow of tomorrowWeekdayMentions(content)) {
    const currentDay = explicitToday.filter(item => item.index < tomorrow.index).at(-1) || openingWeekday
    if (!currentDay) continue
    const advance = dayAdvanceCount(content.slice(currentDay.index, tomorrow.index))
    const expected = ((currentDay.day - 1 + advance + 1) % 7) + 1
    if (tomorrow.day !== expected) {
      const reference = Object.entries(CHINESE_WEEKDAYS).find(([, day]) => day === currentDay.day)?.[0]
      const actual = Object.entries(CHINESE_WEEKDAYS).find(([, day]) => day === tomorrow.day)?.[0]
      const label = reference ? `周${reference}` : Object.keys(ENGLISH_WEEKDAYS).find(key => ENGLISH_WEEKDAYS[key] === currentDay.day)
      const tomorrowLabel = actual ? `周${actual}` : Object.keys(ENGLISH_WEEKDAYS).find(key => ENGLISH_WEEKDAYS[key] === tomorrow.day)
      issues.push({ code: 'DAY_CONFLICT', detail: `${label}的明天被写成${tomorrowLabel}`, evidence: tomorrow.match, blocking: false })
    }
  }
  const priorTail = priorContents.at(-1)?.slice(-350) || ''
  const priorDay = todayWeekdayMentions(priorTail).at(-1)
  const followingDay = /(?:第二天|次日|隔天|\b(?:the\s+)?(?:next|following)\s+day\b|\bthe\s+day\s+after\b)[^。！？.!?\n]{0,80}?(?:周([一二三四五六日天])|(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))/i.exec(content.slice(0, 220))
  if (priorDay && followingDay) {
    const mentionedDay = weekdayNumber(followingDay[1] || followingDay[2])
    const expected = (priorDay.day % 7) + 1
    if (mentionedDay && mentionedDay !== expected) {
      const previousLabel = Object.keys(ENGLISH_WEEKDAYS).find(key => ENGLISH_WEEKDAYS[key] === priorDay.day)
      const nextLabel = followingDay[1] ? `周${followingDay[1]}` : followingDay[2]
      issues.push({ code: 'CROSS_CHAPTER_DAY_CONFLICT', detail: `前章今天是${previousLabel}，次日被写成${nextLabel}`, evidence: followingDay[0], blocking: false })
    }
  }
  const paragraphs = prose.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)
  const previousParagraphs = new Set(priorContents.flatMap(text => narrative(text).split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)))
  for (const paragraph of paragraphs) if (previousParagraphs.has(paragraph)) { issues.push({ code: 'REPEATED_PARAGRAPH', detail: '整段正文与前章重复', evidence: paragraph.slice(0, 100), blocking: false }); break }
  if (!previous.chapterPlans.some(plan => plan.chapter === chapter)) issues.push({ code: 'MISSING_CHAPTER_PLAN', detail: `第${chapter}章没有逐章计划`, blocking: false })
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
  else if (state.localArc.dueChapter <= chapters.length) issues.push({ code: 'LOCAL_ARC_OPEN', detail: state.localArc.goal, blocking: false })
  return issues
}

export function auditSerialChapter(state: SerialState, chapter: number, content: string, priorContent = ''): ContinuityIssue[] {
  const issues = inspectChapter(content, state, chapter, priorContent ? [priorContent] : [])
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
