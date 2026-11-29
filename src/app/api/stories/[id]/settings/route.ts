import { createClient } from '@/utils/supabase/server'
import { authorOutline } from '@/lib/memory-context'
import { z } from 'zod'

const settingsUpdate = z.object({
  reviewPreferences: z.string().trim().max(4000).optional(),
  reviewPreferencesVersion: z.number().int().nonnegative().optional(),
  premise: z.string().trim().max(40000).optional(),
  outline: z.string().trim().max(50000).optional(),
}).refine(data => {
  const hasPreferences = data.reviewPreferences !== undefined || data.reviewPreferencesVersion !== undefined
  const validPreferences = !hasPreferences || (data.reviewPreferences !== undefined && data.reviewPreferencesVersion !== undefined)
  const hasStoryFields = data.premise !== undefined || data.outline !== undefined
  return validPreferences && (hasPreferences || hasStoryFields)
})

const privateResponse = { headers: { 'Cache-Control': 'private, no-store' } }
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: RouteContext) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { id } = await params
  const { data, error } = await supabase.from('stories').select('premise, long_term_outline, settings, review_preferences, review_preferences_version')
    .eq('id', id).eq('user_id', user.id).single()
  if (error || !data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
  return Response.json({
    premise: data.premise || '', outline: authorOutline(data.settings || {}, data.long_term_outline),
    reviewPreferences: data.review_preferences, reviewPreferencesVersion: data.review_preferences_version,
  }, privateResponse)
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { id } = await params
  const update = settingsUpdate.safeParse(await request.json().catch(() => null))
  if (!z.uuid().safeParse(id).success || !update.success) {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }
  const { reviewPreferences, reviewPreferencesVersion, premise, outline } = update.data
  const hasPreferences = reviewPreferences !== undefined && reviewPreferencesVersion !== undefined
  const hasStoryFields = premise !== undefined || outline !== undefined

  let preferencesResult: { reviewPreferences: string; reviewPreferencesVersion: number } | undefined
  if (hasPreferences) {
    const { data, error } = await supabase.from('stories').update({ review_preferences: reviewPreferences })
      .eq('id', id).eq('user_id', user.id).eq('review_preferences_version', reviewPreferencesVersion)
      .select('review_preferences, review_preferences_version').maybeSingle()
    if (error) return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
    if (!data) {
      const current = await supabase.from('stories').select('review_preferences, review_preferences_version')
        .eq('id', id).eq('user_id', user.id).maybeSingle()
      if (current.error) return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
      if (!current.data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
      return Response.json({
        error: 'REVIEW_PREFERENCES_CHANGED', reviewPreferences: current.data.review_preferences,
        reviewPreferencesVersion: current.data.review_preferences_version,
      }, { ...privateResponse, status: 409 })
    }
    preferencesResult = {
      reviewPreferences: data.review_preferences,
      reviewPreferencesVersion: data.review_preferences_version,
    }
    if (!hasStoryFields) {
      return Response.json(preferencesResult, privateResponse)
    }
  }

  const owned = await supabase.from('stories')
    .select('id, premise, long_term_outline, settings')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (owned.error) return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
  if (!owned.data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })

  let updatedPremise = premise ?? (owned.data.premise || '')
  let updatedOutline = outline ?? authorOutline(owned.data.settings || {}, owned.data.long_term_outline)

  const rpcResult = await supabase.rpc('update_story_author_outline', {
    p_story_id: id,
    p_premise: premise ?? null,
    p_outline: outline ?? null,
  })
  if (rpcResult.error) {
    if (rpcResult.error.code === '42883' && premise !== undefined && outline === undefined) {
      const fallback = await supabase.from('stories').update({ premise })
        .eq('id', id).eq('user_id', user.id)
        .select('premise, long_term_outline, settings').maybeSingle()
      if (fallback.error) return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
      if (!fallback.data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
      updatedPremise = fallback.data.premise || ''
      updatedOutline = authorOutline(fallback.data.settings || {}, fallback.data.long_term_outline)
    } else {
      return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
    }
  } else {
    const row = Array.isArray(rpcResult.data) ? rpcResult.data[0] : rpcResult.data
    if (row && typeof row === 'object') {
      if ('premise' in row && typeof row.premise === 'string') updatedPremise = row.premise
      if ('author_outline' in row && typeof row.author_outline === 'string') updatedOutline = row.author_outline
    }
  }

  return Response.json({
    premise: updatedPremise,
    outline: updatedOutline,
    ...(preferencesResult ?? {}),
  }, privateResponse)
}
