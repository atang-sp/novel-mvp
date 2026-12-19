export type ActivatableLoreCard = {
  name: string
  aliases: string[] | null
  pinned: boolean
  archived?: boolean
}

const INTERNAL_STATE_KEYS = new Set(['source', 'identityId', 'evidence', 'stateEvidence', 'aliasEvidence'])

const STATE_FIELD_LABELS: Record<string, Record<string, string>> = {
  zh: { aliases: '别名', physicalState: '身体状态', physical_state: '身体状态', mentalState: '心理状态', mental_state: '心理状态', title: '称谓', catchphrase: '口头禅', lectureStyle: '训话风格', bottomLine: '底线' },
  'zh-TW': { aliases: '別名', physicalState: '身體狀態', physical_state: '身體狀態', mentalState: '心理狀態', mental_state: '心理狀態', title: '稱謂', catchphrase: '口頭禪', lectureStyle: '訓話風格', bottomLine: '底線' },
  en: { aliases: 'Aliases', physicalState: 'Physical state', physical_state: 'Physical state', mentalState: 'Mental state', mental_state: 'Mental state', title: 'Address/Title', catchphrase: 'Catchphrase', lectureStyle: 'Lecture style', bottomLine: 'Bottom line' },
  ja: { aliases: '別名', physicalState: '身体状態', physical_state: '身体状態', mentalState: '心理状態', mental_state: '心理状態', title: '呼称', catchphrase: '口癖', lectureStyle: '説諭スタイル', bottomLine: '一線' },
}

export function formatLoreEntityState(state: unknown, locale = 'zh', aliases?: string[] | null): string {
  const fields = state && typeof state === 'object' && !Array.isArray(state) ? Object.entries(state) : []
  const labels = STATE_FIELD_LABELS[locale] || STATE_FIELD_LABELS.zh
  const colon = locale === 'en' ? ': ' : '：'
  const separator = locale === 'en' ? '; ' : '；'
  const formattedAliases = aliases?.map(alias => alias.trim()).filter(Boolean).join(locale === 'en' ? ', ' : '、')
  const parts = formattedAliases ? [`${labels.aliases}${colon}${formattedAliases}`] : []

  for (const [key, value] of fields) {
    if (key === 'aliases' && formattedAliases) continue
    if (INTERNAL_STATE_KEYS.has(key) || value === null || value === undefined) continue
    let formatted = ''
    if (typeof value === 'string') {
      formatted = value.trim()
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      formatted = String(value)
    } else if (Array.isArray(value)) {
      if (value.length === 0) continue
      formatted = JSON.stringify(value)
    } else if (typeof value === 'object') {
      if (Object.keys(value).length === 0) continue
      formatted = JSON.stringify(value)
    }
    if (!formatted) continue
    const label = labels[key] || key
    parts.push(`${label}${colon}${formatted}`)
  }

  return parts.join(separator)
}

export function formatPinnedLorePrefix(category: string, name: string, locale = 'zh'): string {
  const normalized = category.trim().toLowerCase()
  if (locale === 'zh-TW') {
    if (normalized === 'character') return `[全局常駐角色：${name}。即使只出現代詞，也應保持身份與性格；不要擅自改名。]`
    if (normalized === 'rule') return `[全局常駐規則：${name}。創作中必須持續遵守此規則。]`
    if (normalized === 'location') return `[全局常駐地點：${name}。保持該地點的環境特徵與空間關係一致。]`
    if (normalized === 'item') return `[全局常駐道具：${name}。保持該道具的屬性、外觀與持有狀態一致。]`
    if (normalized === 'voice') return `[全局常駐聲線卡：${name}。保持該角色的稱謂、口頭禪、訓話風格與底線一致。]`
    return `[全局常駐設定：${name}]`
  }
  if (locale === 'en') {
    if (normalized === 'character') return `[Pinned character: ${name}. Preserve identity and personality even when only pronouns appear; do not rename arbitrarily.]`
    if (normalized === 'rule') return `[Pinned rule: ${name}. Follow this rule consistently throughout writing.]`
    if (normalized === 'location') return `[Pinned location: ${name}. Keep this location's features and spatial layout consistent.]`
    if (normalized === 'item') return `[Pinned item: ${name}. Keep this item's traits, appearance, and possession state consistent.]`
    if (normalized === 'voice') return `[Pinned voice card: ${name}. Maintain this character's address forms, catchphrases, lecture style, and hard boundaries.]`
    return `[Pinned lore: ${name}]`
  }
  if (locale === 'ja') {
    if (normalized === 'character') return `[常駐キャラクター：${name}。代名詞のみで言及される場合も同一人物として設定と性格を維持し、勝手に改名しないでください。]`
    if (normalized === 'rule') return `[常駐ルール：${name}。執筆中は常にこのルールを厳守してください。]`
    if (normalized === 'location') return `[常駐ロケーション：${name}。この場所の特徴や空間配置を一貫して維持してください。]`
    if (normalized === 'item') return `[常駐アイテム：${name}。このアイテムの特性・外観・所持状態を一貫して維持してください。]`
    if (normalized === 'voice') return `[常駐ボイスカード：${name}。この人物の呼称・口癖・説諭スタイル・譲れない一線を維持してください。]`
    return `[常駐設定：${name}]`
  }
  if (normalized === 'character') return `[全局常驻角色：${name}。即使只出现代词，也应保持身份与性格；不要擅自改名。]`
  if (normalized === 'rule') return `[全局常驻规则：${name}。创作中必须持续遵守此规则。]`
  if (normalized === 'location') return `[全局常驻地点：${name}。保持该地点的环境特征与空间关系一致。]`
  if (normalized === 'item') return `[全局常驻道具：${name}。保持该道具的属性、外观与持有状态一致。]`
  if (normalized === 'voice') return `[全局常驻声线卡：${name}。保持该角色的称谓、口头禅、训话风格与底线一致。]`
  return `[全局常驻设定：${name}]`
}

function loreMentioned(card: ActivatableLoreCard, normalized: string): boolean {
  return [card.name, ...(card.aliases || [])].some(name => {
    const key = name.trim().toLocaleLowerCase()
    return key.length > 0 && normalized.includes(key)
  })
}

export function isLoreCardActive(card: ActivatableLoreCard, searchText: string): boolean {
  return card.pinned || loreMentioned(card, searchText.toLocaleLowerCase())
}

export function activeLorePrompt<T extends ActivatableLoreCard & { category: string; content: string; entity_state: unknown }>(
  cards: T[], searchText: string, format: (card: T) => string, maxChars = 8000, focusText = '',
): string {
  const parts: string[] = []
  let size = 0
  const search = searchText.toLocaleLowerCase()
  const focus = focusText.toLocaleLowerCase()
  const active = cards.filter(card => !card.archived && card.name !== '全书连续性档案')
    .map(card => ({ card, rank: card.pinned ? 3 : loreMentioned(card, focus) ? 2 : loreMentioned(card, search) ? 1 : 0 }))
    .filter(item => item.rank)
    .sort((left, right) => {
      if (right.rank !== left.rank) return right.rank - left.rank
      if (left.card.pinned && right.card.pinned) {
        const leftId = (left.card as { id?: unknown }).id
        const rightId = (right.card as { id?: unknown }).id
        if (typeof leftId === 'string' && typeof rightId === 'string') {
          return leftId.localeCompare(rightId)
        }
      }
      return 0
    })
  for (const { card } of active) {
    const remaining = maxChars - size
    if (remaining <= 0) break
    const rendered = format(card).slice(0, Math.min(2000, remaining))
    if (!rendered) continue
    parts.push(rendered)
    size += rendered.length + 1
  }
  return parts.join('\n') || '无'
}
