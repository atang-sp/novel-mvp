import { detectExplicitPov, detectNarrativePov, hasRequiredLocalArc, type SerialState } from './serial-continuity'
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

  const olderText = lines.slice(0, cutIndex)
    .map(line => LEGACY_OUTLINE_CHAPTER.test(line) ? line.slice(0, 100) : line)
    .join('\n')
  const recentText = lines.slice(cutIndex).join('\n')

  return `${olderText}\n…\n${recentText}`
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
    const context = legacy.length <= 50000 ? legacy : compressLegacyOutline(legacy)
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

export type ContextBudgetOverrides = {
  maxDuePromises?: number
  maxWorldRuleChars?: number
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

  return {
    handoff,
    worldRules,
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
  },
}

/** Render structured serial memory as concise, localized, prompt-friendly prose blocks. */
export function formatWritingMemory(
  memory: WritingMemorySnapshot,
  localeInput?: string,
  options?: { establishedPov?: 'first' | 'third' },
): string {
  const locale = normalizePromptLocale(localeInput)
  const L = MEMORY_LABELS[locale]
  const sep = locale === 'en' ? ': ' : '：'
  const pipe = locale === 'en' ? ' | ' : '｜'
  const listJoin = locale === 'en' ? ', ' : '、'
  const openParen = locale === 'en' ? ' (' : '（'
  const closeParen = locale === 'en' ? ')' : '）'
  const sections: string[] = []
  const { handoff, worldRules, archive } = memory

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

  return sections.join('\n\n')
}
