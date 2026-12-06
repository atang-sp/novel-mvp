import type { SupabaseClient } from '@supabase/supabase-js'
import type { WorldRule } from '@/lib/serial-continuity'

type SeedCard = {
  story_id: string
  name: string
  aliases: string[]
  category: string
  content: string
  pinned: boolean
  entity_state: { source: 'premise-seed' }
}

const PREMISE_SEED = { source: 'premise-seed' as const }

function parseAdvancedCharacterCards(characterCards: string): { name: string; content: string }[] {
  if (!characterCards.trim()) return []
  const blocks = characterCards.split(/(?=【人物设定[：:]|(?:\[Character Setting[：:]?))/i).filter(Boolean)
  const results: { name: string; content: string }[] = []
  for (const block of blocks) {
    const trimmed = block.trim()
    if (!trimmed) continue
    const nameMatch = trimmed.match(/(?:【人物设定[：:]|(?:\[Character Setting[：:]?))\s*(.+?)(?:[（(]|】|\])/i)
    const name = nameMatch?.[1]?.trim()
    if (name && name.length <= 100) {
      results.push({ name, content: trimmed })
    } else if (trimmed.length > 20) {
      const firstLine = trimmed.split('\n')[0].slice(0, 60).trim()
      results.push({ name: firstLine || '角色设定', content: trimmed })
    }
  }
  return results
}

function parseQuickPairingCharacters(background: string): { name: string; content: string }[] {
  const results: { name: string; content: string }[] = []
  const sections = background.split(/(?=\[角色[A-Z]|(?:\[Character [A-Z]))/i)
  for (const section of sections) {
    const trimmed = section.trim()
    if (!trimmed) continue
    const headerMatch = trimmed.match(/\[角色[A-Z][：:]\s*(.+?)\]|\[Character [A-Z][：:]\s*(.+?)\]/i)
    const name = (headerMatch?.[1] || headerMatch?.[2])?.trim()
    if (name && name.length <= 100) {
      results.push({ name, content: trimmed })
    }
  }
  return results
}

export function buildSeedCards(
  storyId: string,
  settings: {
    creationMode: string
    characterCards?: string
    background?: string
    tagIds?: string[]
    pairingId?: string
    notes?: string
  },
  extractedRules?: WorldRule[],
): SeedCard[] {
  const cards: SeedCard[] = []
  const mode = settings.creationMode

  if (mode === 'advanced' && settings.characterCards) {
    const parsed = parseAdvancedCharacterCards(settings.characterCards)
    for (const char of parsed) {
      cards.push({
        story_id: storyId,
        name: char.name.slice(0, 100),
        aliases: [],
        category: 'character',
        content: char.content.slice(0, 3000),
        pinned: true,
        entity_state: PREMISE_SEED,
      })
    }
  }

  if (mode === 'quick' && settings.background) {
    const parsed = parseQuickPairingCharacters(settings.background)
    for (const char of parsed) {
      cards.push({
        story_id: storyId,
        name: char.name.slice(0, 100),
        aliases: [],
        category: 'character',
        content: char.content.slice(0, 3000),
        pinned: true,
        entity_state: PREMISE_SEED,
      })
    }
  }

  if (extractedRules && extractedRules.length > 0) {
    for (const rule of extractedRules) {
      cards.push({
        story_id: storyId,
        name: rule.rule.slice(0, 100),
        aliases: [],
        category: 'rule',
        content: rule.rule.slice(0, 5000),
        pinned: true,
        entity_state: PREMISE_SEED,
      })
    }
  } else if (settings.background && settings.background.trim().length > 30) {
    const bgName = mode === 'tag' ? '标签设定' : '世界观设定'
    cards.push({
      story_id: storyId,
      name: bgName,
      aliases: [],
      category: 'rule',
      content: settings.background.slice(0, 5000),
      pinned: true,
      entity_state: PREMISE_SEED,
    })
  }

  return cards
}

export async function seedLoreFromPremise(
  supabase: SupabaseClient,
  storyId: string,
  settings: {
    creationMode: string
    characterCards?: string
    background?: string
    tagIds?: string[]
    pairingId?: string
    notes?: string
  },
  extractedRules?: WorldRule[],
): Promise<void> {
  const cards = buildSeedCards(storyId, settings, extractedRules)
  if (cards.length === 0) return
  const { error } = await supabase.from('lore_cards').insert(cards)
  if (error) {
    console.error('[premise-seed] Failed to seed lore cards', { storyId, count: cards.length, error: error.message })
  }
}
