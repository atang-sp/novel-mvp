import { detectExplicitPov, detectNarrativePov, hasRequiredLocalArc, type SerialState } from './serial-continuity'
import type { DisciplineLogEntry } from './serial-continuity-schema'
import { formatRecentDisciplineSummary } from './prompts/discipline-structures'
import { normalizePromptLocale } from './prompts/shared'
import type { Locale } from './prompts/types'

type LoreCard = {
  name: string
  aliases?: string[] | null
  category: string
  content: string
  entity_state?: { source?: string } | null
  archived?: boolean | null
  pinned?: boolean | null
}

function clampText(value: string | null | undefined, maxChars: number, fallback: string): string {
  const cleaned = (value ?? '').replace(/\s+/g, ' ').trim()
  if (!cleaned) return fallback
  const chars = [...cleaned]
  if (chars.length <= maxChars) return cleaned
  if (maxChars <= 1) return chars.slice(0, Math.max(0, maxChars)).join('')
  return `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`
}

export function normalizeChapterTitle(raw: string | null | undefined, maxChars = 100): string {
  const cleaned = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  const chars = [...cleaned]
  if (chars.length <= maxChars) return cleaned
  if (maxChars <= 1) return chars.slice(0, Math.max(0, maxChars)).join('')
  return `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`
}

export function serialMemoryCards(state: SerialState, previous?: SerialState) {
  // The atomic writer upserts supplied cards; unchanged cards already exist.
  // Keep the complete state separately for audits and chapter snapshots.
  const characters = new Map(previous?.characters.map(item => [item.id, item]))
  return [
    ...state.characters.filter(item => JSON.stringify(item) !== JSON.stringify(characters.get(item.id)))
      .map(item => ({
        name: clampText(item.name, 100, clampText(item.id, 100, '未命名角色')),
        aliases: item.aliases,
        category: 'character',
        content: clampText(item.role, 10000, '角色'),
        entity_state: { source: 'memory-worker', identityId: item.id, physicalState: item.physicalState, mentalState: item.mentalState, evidence: item.evidence, stateEvidence: item.stateEvidence, aliasEvidence: item.aliasEvidence },
      })),
  ]
}

export function recentOutline(outline: string | null | undefined, maxChars = 4000): string {
  if (!outline) return ''
  if (outline.length <= maxChars) return outline
  const tail = outline.slice(-maxChars)
  const nextChapter = tail.indexOf('\n第')
  return nextChapter >= 0 ? tail.slice(nextChapter + 1) : tail
}

export function authorOutline(settings: Record<string, unknown>, legacyOutline?: string | null): string {
  if (typeof settings.authorOutline === 'string') return settings.authorOutline.trim()
  // Older editors and the recap worker shared the same field. The chapter
  // heading alone cannot tell which lines were written by the author.
  return legacyOutline?.trim() || ''
}

const LEGACY_OUTLINE_CHAPTER = /^第\d+章[：:]/
export const LEGACY_OUTLINE_COMPRESS_THRESHOLD = 8000

/** Compress a long legacy outline by keeping a one-line skeleton for older
 *  chapters and full text for the most recent ones. */
export function compressLegacyOutline(legacy: string, recentCount = 10): string {
  const lines = legacy.split('\n')
  const chapterIndices: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (LEGACY_OUTLINE_CHAPTER.test(lines[i])) chapterIndices.push(i)
  }

  if (chapterIndices.length === 0) {
    return `${legacy.slice(0, 2000)}\n…\n${recentOutline(legacy, 5000)}`
  }

  const cutIndex = chapterIndices.length > recentCount
    ? chapterIndices[chapterIndices.length - recentCount]
    : 0

  let olderText = lines.slice(0, cutIndex)
    .map(line => LEGACY_OUTLINE_CHAPTER.test(line) ? line.slice(0, 100) : line)
    .join('\n')
  if (olderText.length > 2500) {
    olderText = recentOutline(olderText, 2500)
  }
  const recentText = lines.slice(cutIndex).join('\n')

  return olderText ? `${olderText}\n…\n${recentText}` : recentText
}

export function writingOutline(settings: Record<string, unknown>, outline?: string | null, localeInput?: string): string {
  const locale = normalizePromptLocale(localeInput)
  const labels = {
    zh: { legacy: '[既有大纲与章节记录]', author: '[作者长期大纲]', recaps: '[近期章节摘要]' },
    'zh-TW': { legacy: '[既有大綱與章節記錄]', author: '[作者長期大綱]', recaps: '[近期章節摘要]' },
    en: { legacy: '[Existing Outline & Chapter Recaps]', author: '[Author Long-Term Outline]', recaps: '[Recent Chapter Summaries]' },
    ja: { legacy: '【既存の構成・章ごとの要約】', author: '【作者の長期プロット】', recaps: '【直近の章の要約】' },
  }[locale]
  if (typeof settings.authorOutline !== 'string') {
    const legacy = authorOutline(settings, outline)
    const context = legacy.length <= LEGACY_OUTLINE_COMPRESS_THRESHOLD ? legacy : compressLegacyOutline(legacy)
    return context ? `${labels.legacy}\n${context}` : ''
  }
  const author = settings.authorOutline.trim()
  const savedThrough = typeof settings.authorOutlineSavedThrough === 'number' ? settings.authorOutlineSavedThrough : 0
  const recaps = recentOutline(outline?.split('\n').filter(line => {
    const heading = /^第(\d+)章：/.exec(line)
    return heading && Number(heading[1]) > savedThrough
  }).join('\n'))
  return [
    author ? `${labels.author}\n${author}` : '',
    recaps ? `${labels.recaps}\n${recaps}` : '',
  ].filter(Boolean).join('\n\n')
}

export function appendChapterOutline(outline: string | null | undefined, chapter: number, facts: string[]): string {
  const summary = facts.join('；').trim() || '本章已完成连续性检查'
  return `${outline ? `${outline.trimEnd()}\n` : ''}第${chapter}章：${summary}`
}

export function memoryLoreContext(cards: LoreCard[], maxChars = 4000): string {
  const selected: Pick<LoreCard, 'name' | 'aliases' | 'category' | 'content'>[] = []
  const sorted = cards.filter(card => !card.archived && card.entity_state?.source !== 'memory-worker' && card.name !== '全书连续性档案')
    .sort((left, right) => Number(!!right.pinned) - Number(!!left.pinned))
  for (const card of sorted) {
    const compact = { name: card.name.slice(0, 100), aliases: card.aliases?.slice(0, 10), category: card.category, content: card.content.slice(0, 1500) }
    if (JSON.stringify([...selected, compact]).length > maxChars) continue
    selected.push(compact)
  }
  return JSON.stringify(selected)
}

const writingTerms = new Intl.Segmenter(undefined, { granularity: 'word' })

function selectWorldRules(
  rules: { id: string; rule: string; source: string }[],
  maxChars = 2500,
) {
  const sorted = [...rules].sort((a, b) =>
    (a.source === 'premise' ? 0 : 1) - (b.source === 'premise' ? 0 : 1),
  )
  const selected: typeof rules = []
  let total = 0
  for (const r of sorted) {
    const len = r.rule.length + 2
    if (total + len > maxChars) continue
    selected.push(r)
    total += len
  }
  return selected
}

export const SP_DISCIPLINE_CONTINUITY_BUDGET = 1600
export const SP_ANTI_REPEAT_BUDGET = 900

export type ContextBudgetOverrides = {
  maxDuePromises?: number
  maxWorldRuleChars?: number
  maxDisciplineContinuityChars?: number
  maxAntiRepeatChars?: number
  includeSpContinuity?: boolean
}

export type DisciplineContinuitySnapshot = {
  sequence: number
  injuries: {
    who: string
    area: string
    severity: string
    sinceChapter: number
    expectedHealChapter?: number
    chapterDistance: number
  }[]
  houseRules: {
    rule: string
    violationCount: number
    escalation?: string
  }[]
  pendingPunishments: {
    who: string
    owedTo?: string
    description: string
    amount?: string
    dueTrigger?: string
  }[]
  relationships: {
    pair: [string, string]
    stage: string
    trust?: number
  }[]
}

function buildDisciplineContinuity(
  state: SerialState,
  sequence: number,
  maxChars: number,
): DisciplineContinuitySnapshot | undefined {
  const result: DisciplineContinuitySnapshot = {
    sequence,
    injuries: [],
    houseRules: [],
    pendingPunishments: [],
    relationships: [],
  }
  let used = 0
  const tryPush = <K extends 'injuries' | 'houseRules' | 'pendingPunishments' | 'relationships'>(
    key: K,
    item: DisciplineContinuitySnapshot[K][number],
  ) => {
    const cost = JSON.stringify(item).length + 4
    if (used + cost > maxChars) return false
    result[key] = [...result[key], item] as DisciplineContinuitySnapshot[K]
    used += cost
    return true
  }

  const activeInjuries = (state.injuries ?? [])
    .filter(item => !item.healedBy && item.sinceChapter < sequence)
    .sort((a, b) => b.sinceChapter - a.sinceChapter)
  for (const item of activeInjuries) {
    tryPush('injuries', {
      who: item.who.slice(0, 80),
      area: item.area.slice(0, 80),
      severity: item.severity.slice(0, 80),
      sinceChapter: item.sinceChapter,
      expectedHealChapter: item.expectedHealChapter,
      chapterDistance: Math.max(1, sequence - item.sinceChapter),
    })
  }

  const rules = [...(state.houseRules ?? [])]
    .filter(item => item.evidence.chapter < sequence)
    .sort((a, b) => b.violations.length - a.violations.length || a.evidence.chapter - b.evidence.chapter)
  for (const item of rules) {
    tryPush('houseRules', {
      rule: item.rule.slice(0, 180),
      violationCount: item.violations.length,
      escalation: item.escalation?.slice(0, 120),
    })
  }

  const debts = (state.pendingPunishments ?? [])
    .filter(item => !item.resolvedBy && item.evidence.chapter < sequence)
    .sort((a, b) => a.evidence.chapter - b.evidence.chapter)
  for (const item of debts) {
    tryPush('pendingPunishments', {
      who: item.who.slice(0, 80),
      owedTo: item.owedTo?.slice(0, 80),
      description: item.description.slice(0, 180),
      amount: item.amount?.slice(0, 80),
      dueTrigger: item.dueTrigger?.slice(0, 120),
    })
  }

  const rels = (state.relationships ?? [])
    .filter(item => item.lastShift.chapter < sequence)
    .sort((a, b) => b.lastShift.chapter - a.lastShift.chapter)
  for (const item of rels) {
    tryPush('relationships', {
      pair: [item.pair[0].slice(0, 80), item.pair[1].slice(0, 80)],
      stage: item.stage.slice(0, 120),
      trust: item.trust,
    })
  }

  const hasAny =
    result.injuries.length > 0 ||
    result.houseRules.length > 0 ||
    result.pendingPunishments.length > 0 ||
    result.relationships.length > 0
  return hasAny ? result : undefined
}

export function writingMemory(state: SerialState, sequence: number, focusText: string, advanced = false, budgets?: ContextBudgetOverrides) {
  const focus = focusText.toLocaleLowerCase()
  const terms = new Set([...writingTerms.segment(focus)].filter(part => part.isWordLike && part.segment.length > 1)
    .map(part => part.segment))
  const characters = state.characters.map(item => ({
    chapter: (item.stateEvidence ?? item.evidence).chapter,
    name: item.name.slice(0, 100),
    aliases: item.aliases.slice(0, 10).map(alias => alias.slice(0, 100)),
    role: item.role.slice(0, 300),
    physicalState: item.physicalState?.slice(0, 160),
    mentalState: item.mentalState?.slice(0, 160),
  }))
  const compactFact = (item: SerialState['facts'][number]) => ({
    chapter: item.evidence.chapter, key: item.key.slice(0, 100), value: item.value.slice(0, 280),
  })
  const facts = state.facts.map(compactFact)
  const timeline = state.timeline.map(compactFact)
  const unresolved = state.unresolved.map(compactFact)
  const previous = Math.min(sequence - 1, state.lastReviewedChapter)
  const handoff = previous > 0 ? {
    chapter: previous,
    characters: characters.filter(item => item.chapter === previous),
    facts: facts.filter(item => item.chapter === previous),
    timeline: timeline.filter(item => item.chapter === previous),
    openThreads: unresolved.filter(item => item.chapter === previous),
  } : undefined

  function select<T extends { chapter: number }>(items: T[], text: (item: T) => string, maxChars: number) {
    const ranked = items.filter(item => item.chapter < previous).map(item => ({
      item, rank: [...writingTerms.segment(text(item).toLocaleLowerCase())]
        .filter(part => terms.has(part.segment)).length,
    })).sort((left, right) => right.rank - left.rank || right.item.chapter - left.item.chapter)
    const selected: T[] = []
    let remaining = maxChars
    for (const { item } of ranked) {
      const size = JSON.stringify(item).length + 1
      if (size > remaining) continue
      selected.push(item)
      remaining -= size
    }
    return selected
  }
  const promises = state.promises.filter(item => !item.resolvedBy && item.evidence.chapter < sequence)
    .sort((left, right) => left.dueChapter - right.dueChapter)
    .map(item => ({ dueChapter: item.dueChapter, description: item.description.slice(0, 280) }))

  const maxDue = budgets?.maxDuePromises ?? 8
  const worldRules = selectWorldRules(
    state.worldRules.map(r => ({ id: r.id, rule: r.rule.slice(0, 300), source: r.source })),
    budgets?.maxWorldRuleChars,
  )
  const includeSp = budgets?.includeSpContinuity ?? !advanced
  const disciplineContinuity = includeSp
    ? buildDisciplineContinuity(
        state,
        sequence,
        budgets?.maxDisciplineContinuityChars ?? SP_DISCIPLINE_CONTINUITY_BUDGET,
      )
    : undefined
  const recentPunishments: DisciplineLogEntry[] = includeSp
    ? (state.disciplineLog ?? [])
        .filter(item => item.chapter < sequence)
        .sort((a, b) => a.chapter - b.chapter)
        .slice(-5)
    : []
  const antiRepeatBudget = budgets?.maxAntiRepeatChars ?? SP_ANTI_REPEAT_BUDGET

  return {
    handoff,
    worldRules,
    disciplineContinuity,
    recentPunishments,
    antiRepeatBudget,
    archive: {
      pov: advanced ? undefined : state.pov,
      protagonist: advanced ? undefined : state.protagonist.slice(0, 100),
      localArc: !advanced && hasRequiredLocalArc(state) && !state.localArc.resolvedBy
        ? { goal: state.localArc.goal.slice(0, 500), dueChapter: state.localArc.dueChapter }
        : undefined,
      characters: select(characters, item => [item.name, ...item.aliases, item.role, item.physicalState, item.mentalState].filter(Boolean).join(' '), 1200),
      facts: select(facts, item => item.key + ' ' + item.value, 1800),
      timeline: select(timeline, item => item.key + ' ' + item.value, 600),
      openThreads: select(unresolved, item => item.key + ' ' + item.value, 700),
      duePromises: promises.filter(item => item.dueChapter <= sequence).slice(-maxDue),
      upcomingPromises: promises.filter(item => item.dueChapter > sequence).slice(0, 6),
    },
  }
}

export type WritingMemorySnapshot = ReturnType<typeof writingMemory>

/** Resolve an established POV while respecting explicit turn-level overrides and avoiding unconfirmed defaults. */
export function resolveEstablishedPov(params: {
  state: SerialState
  advanced?: boolean
  brief?: string
  directions?: string[]
  existingProse?: string
}): 'first' | 'third' | undefined {
  const explicitInDirections = detectExplicitPov((params.directions ?? []).filter(Boolean).join('\n'))
  if (explicitInDirections) return explicitInDirections
  if (!params.advanced) return params.state.pov
  if (params.state.povConfirmed) return params.state.pov
  const explicitInBrief = detectExplicitPov(params.brief || '')
  if (explicitInBrief) return explicitInBrief
  if (params.existingProse?.trim()) {
    const prosePov = detectNarrativePov(params.existingProse)
    if (prosePov) return prosePov
  }
  return undefined
}

/** Collect clean search terms from handoff state without leaking JSON structure. */
export function formatHandoffSearchText(memory: WritingMemorySnapshot): string {
  const h = memory.handoff
  if (!h) return ''
  return [
    ...h.characters.flatMap(c => [c.name, ...c.aliases, c.role, c.physicalState, c.mentalState]),
    ...h.facts.flatMap(f => [f.key, f.value]),
    ...h.timeline.flatMap(t => [t.key, t.value]),
    ...h.openThreads.flatMap(u => [u.key, u.value]),
  ].filter(Boolean).join('\n')
}

const MEMORY_LABELS: Record<Locale, {
  identity: string
  povFirst: string
  povThird: string
  protagonist: string
  localArc: (chapter: number) => string
  handoff: (chapter: number) => string
  handoffCharFallback: (chapter: number) => string
  characters: string
  aliases: string
  physical: string
  mental: string
  updatedAtChapter: (chapter: number) => string
  timelinePrefix: string
  unresolvedPrefix: string
  promises: string
  dueNow: (chapter: number) => string
  dueLater: (chapter: number) => string
  worldRules: string
  worldRulePremise: string
  worldRuleChapter: string
  facts: string
  unresolved: string
  chapterSuffix: (chapter: number) => string
  disciplineContinuity: string
  injuryLine: (i: DisciplineContinuitySnapshot['injuries'][number], currentSeq: number) => string
  houseRuleLine: (r: DisciplineContinuitySnapshot['houseRules'][number]) => string
  pendingLine: (p: DisciplineContinuitySnapshot['pendingPunishments'][number]) => string
  relationshipLine: (rel: DisciplineContinuitySnapshot['relationships'][number]) => string
}> = {
  zh: {
    identity: '[叙事与主线设定]',
    povFirst: '叙述人称：第一人称（严禁跨章飘移为其他人称）',
    povThird: '叙述人称：第三人称（严禁跨章飘移为其他人称）',
    protagonist: '核心主角：',
    localArc: c => `当前阶段主线（第${c}章前）：`,
    handoff: c => `[上一章交接状态]（第${c}章末）`,
    handoffCharFallback: c => `第${c}章末人物状态已更新（详见下方人物伤情与心理）`,
    characters: '[在场/相关人物当前伤情与心理]',
    aliases: '别名：',
    physical: '身体/伤情：',
    mental: '心理状态：',
    updatedAtChapter: c => `第${c}章状态`,
    timelinePrefix: '时间线：',
    unresolvedPrefix: '章末悬置：',
    promises: '[待兑现承诺]',
    dueNow: c => `【本轮已到期｜第${c}章】`,
    dueLater: c => `【后续待兑现｜第${c}章前】`,
    worldRules: '[全书世界规则——创作中必须持续遵守]',
    worldRulePremise: '设定',
    worldRuleChapter: '正文确立',
    facts: '[已确立关键事实]',
    unresolved: '[未解线索]',
    chapterSuffix: c => `（第${c}章）`,
    disciplineContinuity: '[训诫连续性]',
    injuryLine: (i, seq) => {
      const stage = i.expectedHealChapter && seq >= i.expectedHealChapter
        ? '已近预期愈合期，若尚未痊愈仍应有残余酸痛或小心护伤'
        : i.chapterDistance <= 1
          ? '新伤初成，触碰或坐卧仍应有剧烈痛感与活动受限'
          : '仍处于恢复期，不可无视伤处活动或毫无不适地坐下'
      return `- 未痊愈伤势：${i.who}｜${i.area}（${i.severity}，第${i.sinceChapter}章起，距今${i.chapterDistance}章；${stage}）`
    },
    houseRuleLine: r => {
      const repeat = r.violationCount >= 2
        ? `；累犯，应体现加重${r.escalation ? `（升级规则：${r.escalation}）` : ''}`
        : r.escalation ? `（违例升级：${r.escalation}）` : ''
      return `- 生效家规：${r.rule}｜已违规 ${r.violationCount} 次${repeat}`
    },
    pendingLine: p => `- 未结清欠账：${p.who}${p.owedTo ? `→${p.owedTo}` : ''}｜${p.description}${p.amount ? `（${p.amount}）` : ''}${p.dueTrigger ? `｜触发时机：${p.dueTrigger}` : ''}`,
    relationshipLine: rel => `- 关系阶段：${rel.pair.join(' / ')}｜${rel.stage}${rel.trust !== undefined ? `（信任度 ${rel.trust}/10）` : ''}`,
  },
  'zh-TW': {
    identity: '[敘事與主線設定]',
    povFirst: '敘述人稱：第一人稱（嚴禁跨章飄移為其他人稱）',
    povThird: '敘述人稱：第三人稱（嚴禁跨章飄移為其他人稱）',
    protagonist: '核心主角：',
    localArc: c => `當前階段主線（第${c}章前）：`,
    handoff: c => `[上一章交接狀態]（第${c}章末）`,
    handoffCharFallback: c => `第${c}章末人物狀態已更新（詳見下方人物傷情與心理）`,
    characters: '[在場／相關人物當前傷情與心理]',
    aliases: '別名：',
    physical: '身體／傷情：',
    mental: '心理狀態：',
    updatedAtChapter: c => `第${c}章狀態`,
    timelinePrefix: '時間線：',
    unresolvedPrefix: '章末懸置：',
    promises: '[待兌現承諾]',
    dueNow: c => `【本輪已到期｜第${c}章】`,
    dueLater: c => `【後續待兌現｜第${c}章前】`,
    worldRules: '[全書世界規則——創作中必須持續遵守]',
    worldRulePremise: '設定',
    worldRuleChapter: '正文確立',
    facts: '[已確立關鍵事實]',
    unresolved: '[未解線索]',
    chapterSuffix: c => `（第${c}章）`,
    disciplineContinuity: '[訓誡連續性]',
    injuryLine: (i, seq) => {
      const stage = i.expectedHealChapter && seq >= i.expectedHealChapter
        ? '已近預期癒合期，若尚未痊癒仍應有殘餘痠痛'
        : i.chapterDistance <= 1
          ? '新傷初成，觸碰或坐臥仍應有明顯痛感與受限'
          : '仍在恢復期，不可無視傷處活動'
      return `- 未痊癒傷勢：${i.who}｜${i.area}（${i.severity}，第${i.sinceChapter}章起，距今${i.chapterDistance}章；${stage}）`
    },
    houseRuleLine: r => {
      const repeat = r.violationCount >= 2
        ? `；累犯，應體現加重${r.escalation ? `（升級：${r.escalation}）` : ''}`
        : ''
      return `- 生效家規：${r.rule}｜已違規 ${r.violationCount} 次${repeat}`
    },
    pendingLine: p => `- 未結清欠帳：${p.who}${p.owedTo ? `→${p.owedTo}` : ''}｜${p.description}${p.amount ? `（${p.amount}）` : ''}${p.dueTrigger ? `｜觸發時機：${p.dueTrigger}` : ''}`,
    relationshipLine: rel => `- 關係階段：${rel.pair.join(' / ')}｜${rel.stage}${rel.trust !== undefined ? `（信任度 ${rel.trust}/10）` : ''}`,
  },
  en: {
    identity: '[Narrative & Arc Baseline]',
    povFirst: 'Narrative POV: First person (maintain consistently across chapters)',
    povThird: 'Narrative POV: Third person (maintain consistently across chapters)',
    protagonist: 'Protagonist: ',
    localArc: c => `Local story arc (due Ch ${c}): `,
    handoff: c => `[Previous Chapter Handoff State] (End of Ch ${c})`,
    handoffCharFallback: c => `End-of-chapter ${c} character states updated below.`,
    characters: '[Present / Relevant Characters: Injuries & Psychology]',
    aliases: 'Aliases: ',
    physical: 'Physical/Injuries: ',
    mental: 'Mental State: ',
    updatedAtChapter: c => `Ch ${c}`,
    timelinePrefix: 'Timeline: ',
    unresolvedPrefix: 'Hanging thread: ',
    promises: '[Pending Promises & Payoffs]',
    dueNow: c => `[Due now (Ch ${c})] `,
    dueLater: c => `[Upcoming (by Ch ${c})] `,
    worldRules: '[World Rules — Must be followed consistently throughout writing]',
    worldRulePremise: 'From premise',
    worldRuleChapter: 'Established in prose',
    facts: '[Established Key Facts]',
    unresolved: '[Open Threads]',
    chapterSuffix: c => ` (Ch ${c})`,
    disciplineContinuity: '[Discipline Continuity Ledger]',
    injuryLine: (i, seq) => {
      const stage = i.expectedHealChapter && seq >= i.expectedHealChapter
        ? 'nearing expected recovery window, still tender if unhealed'
        : i.chapterDistance <= 1
          ? 'fresh injury, sharp soreness and restricted movement/sitting'
          : 'still healing across chapters, must affect posture and movement'
      return `- Unhealed injury: ${i.who} | ${i.area} (${i.severity}, since Ch ${i.sinceChapter}, ${i.chapterDistance} ch ago; ${stage})`
    },
    houseRuleLine: r => {
      const repeat = r.violationCount >= 2
        ? `; repeat offense — reflect escalation${r.escalation ? ` (${r.escalation})` : ''}`
        : ''
      return `- Active house rule: ${r.rule} | violations: ${r.violationCount}${repeat}`
    },
    pendingLine: p => `- Unsettled punishment debt: ${p.who}${p.owedTo ? ` -> ${p.owedTo}` : ''} | ${p.description}${p.amount ? ` (${p.amount})` : ''}${p.dueTrigger ? ` | trigger: ${p.dueTrigger}` : ''}`,
    relationshipLine: rel => `- Relationship stage: ${rel.pair.join(' / ')} | ${rel.stage}${rel.trust !== undefined ? ` (trust ${rel.trust}/10)` : ''}`,
  },
  ja: {
    identity: '【語り口と物語の基軸】',
    povFirst: '語り手の人称：一人称（章をまたいでも視点をぶれさせないこと）',
    povThird: '語り手の人称：三人称（章をまたいでも視点をぶれさせないこと）',
    protagonist: '主人公：',
    localArc: c => `現在の章目標ライン（第${c}章まで）：`,
    handoff: c => `【前章からの引き継ぎ状態】（第${c}章末）`,
    handoffCharFallback: c => `第${c}章末の人物状態を下記に反映`,
    characters: '【登場・関連人物の現在の負傷と心理】',
    aliases: '別名：',
    physical: '身体・負傷：',
    mental: '心理状態：',
    updatedAtChapter: c => `第${c}章時点`,
    timelinePrefix: '時系列：',
    unresolvedPrefix: '章末保留：',
    promises: '【未回収の約束】',
    dueNow: c => `【今回期限｜第${c}章】`,
    dueLater: c => `【今後の期限｜第${c}章まで】`,
    worldRules: '【全編の世界ルール——執筆中は常に厳守すること】',
    worldRulePremise: '設定由来',
    worldRuleChapter: '本文で確立',
    facts: '【確定済みの重要事実】',
    unresolved: '【未解決の伏線】',
    chapterSuffix: c => `（第${c}章）`,
    disciplineContinuity: '【訓戒の連続性台帳】',
    injuryLine: (i, seq) => {
      const stage = i.expectedHealChapter && seq >= i.expectedHealChapter
        ? '回復予定時期に近いが完治未確認のため違和感が残る'
        : i.chapterDistance <= 1
          ? '新しい負傷のため強い痛みと動作制限が残る'
          : '回復途上のため姿勢や着座に影響が残る'
      return `- 未完治の負傷：${i.who}｜${i.area}（${i.severity}、第${i.sinceChapter}章より${i.chapterDistance}章経過；${stage}）`
    },
    houseRuleLine: r => {
      const repeat = r.violationCount >= 2
        ? `；再犯のため加重を反映すること${r.escalation ? `（${r.escalation}）` : ''}`
        : ''
      return `- 有効な規律：${r.rule}｜違反回数 ${r.violationCount} 回${repeat}`
    },
    pendingLine: p => `- 未精算の罰：${p.who}${p.owedTo ? `→${p.owedTo}` : ''}｜${p.description}${p.amount ? `（${p.amount}）` : ''}${p.dueTrigger ? `｜実行条件：${p.dueTrigger}` : ''}`,
    relationshipLine: rel => `- 関係段階：${rel.pair.join(' / ')}｜${rel.stage}${rel.trust !== undefined ? `（信頼度 ${rel.trust}/10）` : ''}`,
  },
}

/** Render structured serial memory as concise, localized, prompt-friendly prose blocks. */
export function formatWritingMemory(
  memory: WritingMemorySnapshot,
  localeInput?: string,
  options?: {
    establishedPov?: 'first' | 'third'
    negatesPunishment?: boolean
    sequence?: number
    advanced?: boolean
    includeSpContinuity?: boolean
    requireExecution?: boolean
  },
): string {
  const locale = normalizePromptLocale(localeInput)
  const L = MEMORY_LABELS[locale]
  const sep = locale === 'en' ? ': ' : '：'
  const pipe = locale === 'en' ? ' | ' : '｜'
  const listJoin = locale === 'en' ? ', ' : '、'
  const openParen = locale === 'en' ? ' (' : '（'
  const closeParen = locale === 'en' ? ')' : '）'
  const sections: string[] = []
  const { handoff, worldRules, disciplineContinuity, recentPunishments, antiRepeatBudget, archive } = memory

  const pov = options?.establishedPov ?? archive.pov
  const identityLines = [
    pov ? (pov === 'first' ? L.povFirst : L.povThird) : '',
    archive.protagonist ? `${L.protagonist}${archive.protagonist}` : '',
    archive.localArc ? `${L.localArc(archive.localArc.dueChapter)}${archive.localArc.goal}` : '',
  ].filter(Boolean)
  if (identityLines.length > 0) {
    sections.push(`${L.identity}\n${identityLines.map(line => `- ${line}`).join('\n')}`)
  }

  if (worldRules && worldRules.length > 0) {
    const ruleLines = worldRules.map(r => {
      const tag = r.source === 'premise' ? L.worldRulePremise : L.worldRuleChapter
      return `- ${r.rule}${openParen}${tag}${closeParen}`
    })
    sections.push(`${L.worldRules}\n${ruleLines.join('\n')}`)
  }

  if (handoff) {
    const handoffLines = [
      ...handoff.facts.map(item => `- ${item.key}${sep}${item.value}`),
      ...handoff.timeline.map(item => `- ${L.timelinePrefix}${item.key}${sep}${item.value}`),
      ...handoff.openThreads.map(item => `- ${L.unresolvedPrefix}${item.key}${sep}${item.value}`),
    ]
    if (handoffLines.length === 0 && handoff.characters.length > 0) {
      handoffLines.push(`- ${L.handoffCharFallback(handoff.chapter)}`)
    }
    if (handoffLines.length > 0) {
      sections.push(`${L.handoff(handoff.chapter)}\n${handoffLines.join('\n')}`)
    }
  }

  const allCharacters = [
    ...(handoff?.characters ?? []),
    ...archive.characters,
  ]
  const seenNames = new Set<string>()
  const characterLines: string[] = []
  for (const c of allCharacters) {
    const key = `${c.name}#${c.chapter}`
    if (seenNames.has(key)) continue
    seenNames.add(key)
    const parts = [
      c.name,
      c.aliases.length ? `${openParen}${L.aliases}${c.aliases.join(listJoin)}${closeParen}` : '',
      `${pipe}${c.role}`,
      c.physicalState ? `${pipe}${L.physical}${c.physicalState}` : '',
      c.mentalState ? `${pipe}${L.mental}${c.mentalState}` : '',
      `${pipe}${L.updatedAtChapter(c.chapter)}`,
    ].filter(Boolean)
    characterLines.push(`- ${parts.join('')}`)
  }
  if (characterLines.length > 0) {
    sections.push(`${L.characters}\n${characterLines.join('\n')}`)
  }

  const includeSp = options?.includeSpContinuity ?? !options?.advanced

  if (includeSp && disciplineContinuity) {
    const seq = options?.sequence ?? disciplineContinuity.sequence
    const continuityLines = [
      ...disciplineContinuity.injuries.map(i => L.injuryLine(i, seq)),
      ...disciplineContinuity.houseRules.map(r => L.houseRuleLine(r)),
      ...disciplineContinuity.pendingPunishments.map(p => L.pendingLine(p)),
      ...disciplineContinuity.relationships.map(rel => L.relationshipLine(rel)),
    ]
    if (continuityLines.length > 0) {
      sections.push(`${L.disciplineContinuity}\n${continuityLines.join('\n')}`)
    }
  }

  const promiseLines = [
    ...archive.duePromises.map(p => `- ${L.dueNow(p.dueChapter)}${p.description}`),
    ...archive.upcomingPromises.map(p => `- ${L.dueLater(p.dueChapter)}${p.description}`),
  ]
  if (promiseLines.length > 0) {
    sections.push(`${L.promises}\n${promiseLines.join('\n')}`)
  }

  const factLines = [
    ...archive.facts.map(f => `- ${f.key}${sep}${f.value}${L.chapterSuffix(f.chapter)}`),
    ...archive.timeline.map(t => `- ${L.timelinePrefix}${t.key}${sep}${t.value}${L.chapterSuffix(t.chapter)}`),
  ]
  if (factLines.length > 0) {
    sections.push(`${L.facts}\n${factLines.join('\n')}`)
  }

  const unresolvedLines = archive.openThreads.map(u => `- ${u.key}${sep}${u.value}${L.chapterSuffix(u.chapter)}`)
  if (unresolvedLines.length > 0) {
    sections.push(`${L.unresolved}\n${unresolvedLines.join('\n')}`)
  }

  if (!options?.negatesPunishment && includeSp && recentPunishments && recentPunishments.length > 0) {
    const antiRepeat = formatRecentDisciplineSummary(
      recentPunishments,
      options?.sequence ?? 1,
      locale,
      antiRepeatBudget,
      { requireExecution: options?.requireExecution },
    )
    if (antiRepeat) sections.push(antiRepeat)
  }

  return sections.join('\n\n')
}
