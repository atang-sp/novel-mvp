import { z } from 'zod'

const evidence = z.object({ chapter: z.number().int().positive(), quote: z.string().min(1).max(300) })
const fact = z.object({ key: z.string().min(1), value: z.string().min(1), evidence })
const character = z.object({ id: z.string().min(1), name: z.string().min(1), aliases: z.array(z.string()).default([]), aliasEvidence: z.record(z.string(), evidence).optional(), role: z.string().min(1), physicalState: z.string().optional(), mentalState: z.string().optional(), evidence, stateEvidence: evidence.optional() })
const promise = z.object({ id: z.string().min(1), dueChapter: z.number().int().positive(), description: z.string().min(1), evidence, resolvedBy: evidence.optional() })
const resolvedThread = z.object({ key: z.string().min(1), value: z.string().min(1), openedBy: evidence, resolvedBy: evidence })
const plan = z.object({ chapter: z.number().int().positive(), objective: z.string().min(1), beats: z.array(z.string()).min(1), requiredPayoffs: z.array(z.string()).default([]) })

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
  chapterPlans: z.array(plan),
  localArc: z.object({ goal: z.string().min(1), dueChapter: z.number().int().positive(), resolvedBy: evidence.optional() }),
  lastReviewedChapter: z.number().int().nonnegative(),
})
export type SerialState = z.infer<typeof SerialStateSchema>
export type Evidence = z.infer<typeof evidence>
export type ContinuityIssue = { code: string; detail: string; evidence?: string; blocking: boolean }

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
  futurePlans: z.array(plan).max(5).default([]),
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
  const context = {
    pov: previous.pov,
    protagonist: previous.protagonist,
    characters: previous.characters.map(item => ({ id: item.id, name: item.name, aliases: item.aliases, role: item.role, physicalState: item.physicalState, mentalState: item.mentalState })),
    facts: previous.facts.map(item => ({ key: item.key, value: item.value })),
    timeline: previous.timeline.map(item => ({ key: item.key, value: item.value })),
    promises: previous.promises,
    unresolved: previous.unresolved.map(item => ({ key: item.key, value: item.value })),
    localArc: previous.localArc,
    chapterPlans: previous.chapterPlans.filter(item => item.chapter >= chapter),
  }
  return `你是小说事实编辑，只返回一个 JSON 对象，不要 Markdown。仅提取本章新增或明确兑现的事实，绝不重写全书档案。数组允许为空。\n字段严格为 characters、facts、timeline、promises、unresolved、resolvedThreads、localArcResolvedBy、futurePlans。\ncharacters 每项 {id,name,aliases:[],role,physicalState?:string,mentalState?:string,evidence:{chapter,quote}}；facts/timeline/unresolved 每项 {key,value,evidence:{chapter,quote}}；resolvedThreads 每项 {key,resolvedBy:{chapter,quote}}，只填写本章真正解决的旧线索，沿用旧 key；promises 每项 {id,dueChapter,description,evidence:{chapter,quote},resolvedBy?:{chapter,quote}}；localArcResolvedBy 为证据对象或 null；futurePlans 为新章 {chapter,objective,beats,requiredPayoffs}。\n最多 6 个角色、8 个关键事实、6 条时间点、6 个承诺、6 条悬念。key/id 必须稳定。quote 必须原样摘录本章正文，chapter 必须是 ${chapter}；旧承诺若兑现，必须原样复制旧承诺的 id、dueChapter、description、evidence，仅新增本章的 resolvedBy。不得把下章才会发生的事标为完成。仅记录影响后续连续性的关键变化；旧条目由程序保留，无需重复。futurePlans 可为空。\n[既有全书档案]\n${JSON.stringify(context)}\n[第${chapter}章正文]\n${content}`
}

function explicitCommitments(content: string, chapter: number): z.infer<typeof promise>[] {
  const items: z.infer<typeof promise>[] = []
  for (const match of content.matchAll(/“([^”]{0,140}明天[^”]{0,140})”/g)) {
    const quote = match[1]
    if (!/(?:交给|交到|放在|带上|来一趟|见面|赴约|开会|完成|核对)/.test(quote)) continue
    items.push({ id: `commitment:${chapter}:${match.index}`, dueChapter: chapter + 1, description: quote, evidence: { chapter, quote } })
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
  return JSON.parse(text)
}

export function normalizeSerialDeltaShape(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const result = { ...raw } as Record<string, unknown>
  for (const key of ['characters', 'facts', 'timeline', 'promises', 'unresolved', 'resolvedThreads', 'futurePlans']) {
    const value = result[key]
    if (value == null || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)) result[key] = []
    else if (!Array.isArray(value)) result[key] = [value]
  }
  return result
}

export function initialSerialState(pov: 'first' | 'third', protagonist: string, localGoal: string, plans: z.infer<typeof plan>[]): SerialState {
  if (new Set(plans.map(p => p.chapter)).size !== plans.length || plans.length < 5 || !plans.some(p => p.chapter === 5)) throw new Error('Five distinct chapter plans are required')
  return SerialStateSchema.parse({ version: 1, pov, protagonist, characters: [], facts: [], timeline: [], promises: [], unresolved: [], chapterPlans: plans, localArc: { goal: localGoal, dueChapter: 5 }, lastReviewedChapter: 0 })
}

export function defaultSerialState(opening: string, premise: string): SerialState {
  const narration = opening.replace(/“[^”]*”|「[^」]*」|"[^"]*"/g, '')
  const pov = /我|\bI\b|\bmy\b/i.test(narration) ? 'first' : 'third'
  const protagonist = /(?:主角|主人公|姓名)[：:]\s*([\u4e00-\u9fa5]{2,4})/.exec(premise)?.[1] || '主角'
  return initialSerialState(pov, protagonist, '解决开篇的主要冲突，给出可核查的阶段结果', [
    { chapter: 1, objective: '建立主要冲突与明确的短期目标', beats: ['说明人物和事件起因', '让主角作出第一项具体行动'], requiredPayoffs: [] },
    { chapter: 2, objective: '调查并核对关键事实', beats: ['追查第一章留下的证据', '发现阻碍目标的新事实'], requiredPayoffs: [] },
    { chapter: 3, objective: '让人物针对事实正面交锋', beats: ['处理第二章发现的阻碍', '确定可执行的解决方案'], requiredPayoffs: [] },
    { chapter: 4, objective: '执行方案并承担后果', beats: ['落实第三章的决定', '让行动改变外部局面'], requiredPayoffs: [] },
    { chapter: 5, objective: '兑现开篇的局部目标', beats: ['交代主要冲突的阶段结果', '留下新的后续悬念'], requiredPayoffs: ['解决开篇的主要冲突，给出可核查的阶段结果'] },
  ])
}

function evidenceInText(item: Evidence, chapter: number, text: string): boolean {
  return item.chapter === chapter && text.includes(item.quote)
}

// An extraction is a delta. Missing entries never erase established book facts.
export function mergeSerialState(previous: SerialState, proposed: SerialState, chapter: number, content: string): { state: SerialState; issues: ContinuityIssue[] } {
  const issues: ContinuityIssue[] = []
  const next = structuredClone(previous)
  if (proposed.pov !== previous.pov || proposed.protagonist !== previous.protagonist) issues.push({ code: 'BOOK_IDENTITY_CHANGED', detail: '叙述人称或主角被改动', blocking: true })
  if (chapter !== previous.lastReviewedChapter + 1) issues.push({ code: 'OUT_OF_ORDER', detail: '记忆章节不连续', blocking: true })
  for (const item of proposed.chapterPlans) {
    const old = next.chapterPlans.find(plan => plan.chapter === item.chapter)
    if (old && JSON.stringify(old) !== JSON.stringify(item)) issues.push({ code: 'PLAN_CHANGED', detail: `第${item.chapter}章计划被改写`, blocking: true })
    else if (!old && item.chapter > chapter) next.chapterPlans.push(item)
  }
  const mergeFacts = (field: 'facts' | 'timeline' | 'unresolved') => {
    const map = new Map(next[field].map(item => [item.key, item]))
    for (const item of proposed[field]) {
      const old = map.get(item.key)
      if (old && old.value === item.value) continue
      if (!evidenceInText(item.evidence, chapter, content)) { issues.push({ code: 'UNSUPPORTED_FACT', detail: `${field}: ${item.key}`, evidence: item.evidence.quote, blocking: true }); continue }
      if (old && old.value !== item.value) { issues.push({ code: 'FACT_CONFLICT', detail: `${item.key}: ${old.value} → ${item.value}`, evidence: item.evidence.quote, blocking: true }); continue }
      map.set(item.key, item)
    }
    next[field] = [...map.values()]
  }
  mergeFacts('facts'); mergeFacts('timeline'); mergeFacts('unresolved')
  for (const item of proposed.resolvedThreads) {
    if (next.resolvedThreads.some(old => old.key === item.key)) continue
    const open = next.unresolved.find(point => point.key === item.key)
    if (!open || open.value !== item.value || JSON.stringify(open.evidence) !== JSON.stringify(item.openedBy)) {
      issues.push({ code: 'UNKNOWN_THREAD_RESOLUTION', detail: item.key, blocking: true }); continue
    }
    if (!evidenceInText(item.resolvedBy, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_THREAD_RESOLUTION', detail: item.key, evidence: item.resolvedBy.quote, blocking: true }); continue
    }
    next.unresolved = next.unresolved.filter(point => point.key !== item.key)
    next.resolvedThreads.push(item)
  }
  const names = new Map<string, string>()
  for (const item of next.characters) for (const name of [item.name, ...item.aliases]) names.set(name, item.id)
  for (const item of proposed.characters) {
    const old = next.characters.find(character => character.id === item.id)
    if (old && old.name !== item.name) { issues.push({ code: 'NAME_CONFLICT', detail: `${old.name}被改为${item.name}`, evidence: item.evidence.quote, blocking: true }); continue }
    if (old && old.role === item.role && item.aliases.every(alias => old.aliases.includes(alias)) && !item.physicalState && !item.mentalState) continue
    if (!evidenceInText(item.evidence, chapter, content)) { issues.push({ code: 'UNSUPPORTED_IDENTITY', detail: item.name, blocking: true }); continue }
    if (item.aliases.some(alias => !old?.aliases.includes(alias) && !content.includes(alias))) { issues.push({ code: 'UNSUPPORTED_ALIAS', detail: item.name, blocking: true }); continue }
    const collision = [item.name, ...item.aliases].find(name => names.has(name) && names.get(name) !== item.id)
    if (collision) { issues.push({ code: 'ALIAS_CONFLICT', detail: `${collision}指向不同角色`, blocking: true }); continue }
    if (old && old.role !== item.role) { issues.push({ code: 'ROLE_CONFLICT', detail: `${item.name}身份改变: ${old.role} → ${item.role}`, evidence: item.evidence.quote, blocking: true }); continue }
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
      issues.push({ code: 'PROMISE_RESOLUTION_CONFLICT', detail: item.id, evidence: item.resolvedBy.quote, blocking: true }); continue
    }
    if ((!old && !evidenceInText(item.evidence, chapter, content)) || (item.resolvedBy && !evidenceInText(item.resolvedBy, chapter, content))) { issues.push({ code: 'UNSUPPORTED_PROMISE', detail: item.description, blocking: true }); continue }
    if (old && (old.description !== item.description || old.dueChapter !== item.dueChapter)) { issues.push({ code: 'PROMISE_CONFLICT', detail: item.id, blocking: true }); continue }
    promises.set(item.id, old ? { ...old, resolvedBy: old.resolvedBy || item.resolvedBy } : item)
  }
  next.promises = [...promises.values()]
  next.promises = reconcileExplicitCommitments(next, chapter, content).promises
  if (proposed.localArc.resolvedBy && JSON.stringify(proposed.localArc.resolvedBy) !== JSON.stringify(previous.localArc.resolvedBy)) {
    if (evidenceInText(proposed.localArc.resolvedBy, chapter, content)) next.localArc.resolvedBy = proposed.localArc.resolvedBy
    else issues.push({ code: 'UNSUPPORTED_ARC_PAYOFF', detail: previous.localArc.goal, blocking: true })
  }
  for (const item of next.promises) if (!item.resolvedBy && item.dueChapter <= chapter) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, evidence: item.evidence.quote, blocking: true })
  if (chapter >= next.localArc.dueChapter && !next.localArc.resolvedBy) issues.push({ code: 'LOCAL_ARC_OPEN', detail: next.localArc.goal, blocking: true })
  if (!issues.some(item => item.blocking)) next.lastReviewedChapter = chapter
  return { state: next, issues }
}

function narrative(text: string): string {
  return text.replace(/“[^”]*”|「[^」]*」|\"[^\"]*\"/g, '')
}

export function inspectChapter(content: string, previous: SerialState, chapter: number, priorContents: string[] = []): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  const prose = narrative(content)
  const first = (prose.match(/我(?:的|们|想|看|听|知|说|站|走|手|心|把|抬|低|又|没|不|在|是|被|能|要|只|还|忽|终|感|身|闭|睁|转|坐|起|记)/g) || []).length
  const third = (prose.match(new RegExp(`${escapeRegExp(previous.protagonist)}|她(?:的|想|看|听|知|说|站|走|手|心|把|抬|低|又|没|不|在|是|被|能|要|只|还|忽|终|感|身|闭|睁|转|坐|起|记)`, 'g')) || []).length
  if (previous.pov === 'first' && third >= 8 && third > first * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章主体变成第三人称`, blocking: true })
  if (previous.pov === 'third' && first >= 8 && first > third * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章主体变成第一人称`, blocking: true })
  const weekday = /周([一二三四五六日天])/.exec(content.slice(0, 180))?.[1]
  const weekdayIndex: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }
  const explicitToday = [...content.matchAll(/今天(?:是|为)?周([一二三四五六日天])/g)]
  for (const match of content.matchAll(/明天(?:是)?周([一二三四五六日天])/g)) {
    const currentDay = explicitToday.filter(item => item.index < match.index).at(-1)
    if (currentDay && /(?:第二天|次日|隔天)/.test(content.slice(currentDay.index + currentDay[0].length, match.index))) continue
    const reference = currentDay?.[1] || weekday
    if (reference && weekdayIndex[match[1]] !== weekdayIndex[reference] % 7 + 1)
      issues.push({ code: 'DAY_CONFLICT', detail: `周${reference}的明天被写成周${match[1]}`, evidence: match[0], blocking: true })
  }
  const priorDay = [...(priorContents.at(-1)?.slice(-350) || '').matchAll(/今天(?:是|为)?周([一二三四五六日天])/g)].at(-1)?.[1]
  const followingDay = /(?:第二天|次日|隔天)[^。！？\n]{0,30}?周([一二三四五六日天])/.exec(content.slice(0, 220))
  if (priorDay && followingDay && weekdayIndex[followingDay[1]] !== weekdayIndex[priorDay] % 7 + 1) {
    issues.push({ code: 'CROSS_CHAPTER_DAY_CONFLICT', detail: `前章今天是周${priorDay}，次日被写成周${followingDay[1]}`, evidence: followingDay[0], blocking: true })
  }
  const paragraphs = prose.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)
  const previousParagraphs = new Set(priorContents.flatMap(text => narrative(text).split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)))
  for (const paragraph of paragraphs) if (previousParagraphs.has(paragraph)) { issues.push({ code: 'REPEATED_PARAGRAPH', detail: '整段正文与前章重复', evidence: paragraph.slice(0, 100), blocking: true }); break }
  if (!previous.chapterPlans.some(plan => plan.chapter === chapter)) issues.push({ code: 'MISSING_CHAPTER_PLAN', detail: `第${chapter}章没有逐章计划`, blocking: true })
  return issues
}

function escapeRegExp(text: string): string { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export function planContext(state: SerialState, chapter: number): string {
  const plan = state.chapterPlans.find(item => item.chapter === chapter)
  if (!plan) throw new Error(`Missing plan for chapter ${chapter}`)
  return JSON.stringify({ pov: state.pov, protagonist: state.protagonist, characters: state.characters, facts: state.facts, timeline: state.timeline, promises: state.promises.filter(item => !item.resolvedBy), unresolved: state.unresolved, localArc: state.localArc, chapterPlan: plan }, null, 2)
}

export function auditSerialBook(state: SerialState, chapters: string[]): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  if (chapters.length !== state.lastReviewedChapter) issues.push({ code: 'CHAPTER_COUNT_MISMATCH', detail: '正文与记忆章节数不一致', blocking: true })
  chapters.forEach((content, index) => issues.push(...inspectChapter(content, state, index + 1, chapters.slice(0, index))))
  const check = (item: Evidence, label: string) => {
    if (!chapters[item.chapter - 1]?.includes(item.quote)) issues.push({ code: 'BROKEN_EVIDENCE', detail: label, evidence: item.quote, blocking: true })
  }
  for (const item of [...state.characters, ...state.facts, ...state.timeline, ...state.unresolved]) check(item.evidence, '全书事实证据不在正文中')
  for (const item of state.resolvedThreads) { check(item.openedBy, `线索提出：${item.key}`); check(item.resolvedBy, `线索解决：${item.key}`) }
  for (const item of state.characters) if (item.stateEvidence) check(item.stateEvidence, `角色状态：${item.name}`)
  for (const item of state.characters) for (const [alias, source] of Object.entries(item.aliasEvidence || {})) check(source, `角色别名：${alias}`)
  for (const item of state.promises) {
    check(item.evidence, `承诺：${item.description}`)
    if (item.resolvedBy) check(item.resolvedBy, `承诺兑现：${item.description}`)
    else if (item.dueChapter <= chapters.length) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: true })
  }
  chapters.forEach((content, index) => {
    for (const candidate of explicitCommitments(content, index + 1)) if (!commitmentAlreadyTracked(candidate, state.promises)) {
      issues.push({ code: 'UNTRACKED_COMMITMENT', detail: candidate.description, evidence: candidate.evidence.quote, blocking: true })
    }
  })
  if (state.localArc.resolvedBy) check(state.localArc.resolvedBy, `局部目标：${state.localArc.goal}`)
  else if (state.localArc.dueChapter <= chapters.length) issues.push({ code: 'LOCAL_ARC_OPEN', detail: state.localArc.goal, blocking: true })
  return issues
}
