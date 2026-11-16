export type ActivatableLoreCard = {
  name: string
  aliases: string[] | null
  pinned: boolean
  archived?: boolean
}

export function isLoreCardActive(card: ActivatableLoreCard, searchText: string): boolean {
  if (card.pinned) return true
  const normalized = searchText.toLocaleLowerCase()
  return [card.name, ...(card.aliases || [])].some(name => {
    const key = name.trim().toLocaleLowerCase()
    return key.length > 0 && normalized.includes(key)
  })
}

export function activeLorePrompt<T extends ActivatableLoreCard & { category: string; content: string; entity_state: unknown }>(
  cards: T[], searchText: string, format: (card: T) => string, maxChars = 8000,
): string {
  const parts: string[] = []
  let size = 0
  const active = cards.filter(card => !card.archived && card.name !== '全书连续性档案' && isLoreCardActive(card, searchText))
    .sort((left, right) => Number(right.pinned) - Number(left.pinned))
  for (const card of active) {
    const remaining = maxChars - size
    if (remaining <= 0) break
    const rendered = format(card).slice(0, Math.min(2000, remaining))
    if (!rendered) continue
    parts.push(rendered)
    size += rendered.length + 1
  }
  return parts.join('\n') || '无'
}
