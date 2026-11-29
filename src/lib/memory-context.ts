import type { SerialState } from './serial-continuity'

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
