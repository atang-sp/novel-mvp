import { createClient } from '@/utils/supabase/server'
import { seedLoreFromPremise } from '@/lib/premise-seed'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId)

  const { data: story, error } = await supabase.from('stories').select('settings')
    .eq('id', id).eq('user_id', user.id).single()
  if (error && error.code !== 'PGRST116') {
    await logAppError({ requestId, source: 'reseed_lore', route: '/api/stories/[id]/reseed-lore', errorCode: 'STORY_READ_FAILED', httpStatus: 503, userId: user.id, storyId: id, error })
    return apiJsonError('STORY_READ_FAILED', 503, requestId)
  }
  if (error || !story) return apiJsonError('STORY_NOT_FOUND', 404, requestId)

  const settings = story.settings as Record<string, unknown> | null
  if (!settings) return apiJsonError('NO_SETTINGS', 400, requestId)

  const { data: existing, error: existingError } = await supabase.from('lore_cards').select('id')
    .eq('story_id', id).eq('entity_state->>source', 'premise-seed').limit(1)
  if (existingError) {
    await logAppError({ requestId, source: 'reseed_lore', route: '/api/stories/[id]/reseed-lore', errorCode: 'LORE_READ_FAILED', httpStatus: 503, userId: user.id, storyId: id, error: existingError })
    return apiJsonError('LORE_READ_FAILED', 503, requestId)
  }
  if (existing && existing.length > 0) {
    return apiJsonError('ALREADY_SEEDED', 409, requestId, { extra: { count: existing.length } })
  }

  try {
    await seedLoreFromPremise(supabase, id, {
      creationMode: String(settings.creationMode || 'advanced'),
      characterCards: String(settings.characterCards || ''),
      background: String(settings.background || ''),
      tagIds: Array.isArray(settings.tagIds) ? settings.tagIds.map(String) : undefined,
      pairingId: typeof settings.pairingId === 'string' ? settings.pairingId : undefined,
      notes: typeof settings.notes === 'string' ? settings.notes : undefined,
    })
  } catch (seedError) {
    await logAppError({ requestId, source: 'reseed_lore', route: '/api/stories/[id]/reseed-lore', errorCode: 'RESEED_LORE_FAILED', httpStatus: 500, userId: user.id, storyId: id, error: seedError })
    return apiJsonError('RESEED_LORE_FAILED', 500, requestId)
  }

  return withRequestId(Response.json({ ok: true }), requestId)
}
