import { hasRequiredLocalArc, type SerialState } from './serial-continuity'

type LoreCard = {
  name: string
  aliases?: string[] | null
  category: string
  content: string
  entity_state?: { source?: string } | null
  archived?: boolean | null
  pinned?: boolean | null
}

export function serialMemoryCards(state: SerialState, previous?: SerialState) {
  // The atomic writer upserts supplied cards; unchanged cards already exist.
  // Keep the complete state separately for audits and chapter snapshots.
  const characters = new Map(previous?.characters.map(item => [item.id, item]))
  return [
    ...state.characters.filter(item => JSON.stringify(item) !== JSON.stringify(characters.get(item.id)))
      .map(item => ({ name: item.name, aliases: item.aliases, category: 'character', content: item.role, entity_state: { source: 'memory-worker', identityId: item.id, physicalState: item.physicalState, mentalState: item.mentalState, evidence: item.evidence, stateEvidence: item.stateEvidence, aliasEvidence: item.aliasEvidence } })),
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

export function writingOutline(settings: Record<string, unknown>, outline?: string | null): string {
  if (typeof settings.authorOutline !== 'string') {
    const legacy = authorOutline(settings, outline)
    const context = legacy.length <= 50000 ? legacy : `${legacy.slice(0, 46000)}\n…\n${recentOutline(legacy)}`
    return context ? `[既有大纲与章节记录]\n${context}` : ''
  }
  const author = settings.authorOutline.trim()
  const savedThrough = typeof settings.authorOutlineSavedThrough === 'number' ? settings.authorOutlineSavedThrough : 0
  const recaps = recentOutline(outline?.split('\n').filter(line => {
    const heading = /^第(\d+)章：/.exec(line)
    return heading && Number(heading[1]) > savedThrough
  }).join('\n'))
  return [
    author ? `[作者长期大纲]\n${author}` : '',
    recaps ? `[近期章节摘要]\n${recaps}` : '',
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

export function writingMemory(state: SerialState, sequence: number, focusText: string, advanced = false) {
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
  const previous = sequence - 1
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

  return {
    handoff,
    archive: {
      pov: advanced ? undefined : state.pov,
      protagonist: advanced ? undefined : state.protagonist.slice(0, 100),
      localArc: !advanced && hasRequiredLocalArc(state) && !state.localArc.resolvedBy
        ? { goal: state.localArc.goal.slice(0, 500), dueChapter: state.localArc.dueChapter }
        : undefined,
      characters: select(characters, item => [item.name, ...item.aliases, item.role].join(' '), 1200),
      facts: select(facts, item => item.key + ' ' + item.value, 1800),
      timeline: select(timeline, item => item.key + ' ' + item.value, 600),
      openThreads: select(unresolved, item => item.key + ' ' + item.value, 700),
      duePromises: promises.filter(item => item.dueChapter <= sequence),
      upcomingPromises: promises.filter(item => item.dueChapter > sequence).slice(0, 6),
    },
  }
}
