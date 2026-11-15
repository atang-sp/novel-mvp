import { createClient } from '@/utils/supabase/server'
import { seedLoreFromPremise } from '@/lib/premise-seed'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })

  const { data: story, error } = await supabase.from('stories').select('settings')
    .eq('id', id).eq('user_id', user.id).single()
  if (error || !story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })

  const settings = story.settings as Record<string, unknown> | null
  if (!settings) return Response.json({ error: 'NO_SETTINGS' }, { status: 400 })

  const { data: existing } = await supabase.from('lore_cards').select('id')
    .eq('story_id', id).eq('entity_state->>source', 'premise-seed').limit(1)
  if (existing && existing.length > 0) {
    return Response.json({ error: 'ALREADY_SEEDED', count: existing.length }, { status: 409 })
  }

  await seedLoreFromPremise(supabase, id, {
    creationMode: String(settings.creationMode || 'advanced'),
    characterCards: String(settings.characterCards || ''),
    background: String(settings.background || ''),
    tagIds: Array.isArray(settings.tagIds) ? settings.tagIds.map(String) : undefined,
    pairingId: typeof settings.pairingId === 'string' ? settings.pairingId : undefined,
    notes: typeof settings.notes === 'string' ? settings.notes : undefined,
  })

  return Response.json({ ok: true })
}
