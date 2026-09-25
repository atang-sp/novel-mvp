export type ActivatableLoreCard = {
  name: string
  aliases: string[] | null
  pinned: boolean
}

export function isLoreCardActive(card: ActivatableLoreCard, searchText: string): boolean {
  if (card.pinned) return true
  const normalized = searchText.toLocaleLowerCase()
  return [card.name, ...(card.aliases || [])].some(name => {
    const key = name.trim().toLocaleLowerCase()
    return key.length > 0 && normalized.includes(key)
  })
}
