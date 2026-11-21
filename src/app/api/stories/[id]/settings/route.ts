import { createClient } from '@/utils/supabase/server'
import { z } from 'zod'

const preferenceUpdate = z.object({
  reviewPreferences: z.string().trim().max(4000),
  reviewPreferencesVersion: z.number().int().nonnegative(),
})

const privateResponse = { headers: { 'Cache-Control': 'private, no-store' } }
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: RouteContext) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { id } = await params
  const { data, error } = await supabase.from('stories').select('premise, long_term_outline, review_preferences, review_preferences_version')
    .eq('id', id).eq('user_id', user.id).single()
  if (error || !data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
  return Response.json({
    premise: data.premise || '', outline: data.long_term_outline || '',
    reviewPreferences: data.review_preferences, reviewPreferencesVersion: data.review_preferences_version,
  }, privateResponse)
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { id } = await params
  const update = preferenceUpdate.safeParse(await request.json().catch(() => null))
  if (!z.uuid().safeParse(id).success || !update.success) {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }
  const { reviewPreferences, reviewPreferencesVersion } = update.data
  const { data, error } = await supabase.from('stories').update({ review_preferences: reviewPreferences })
    .eq('id', id).eq('user_id', user.id).eq('review_preferences_version', reviewPreferencesVersion)
    .select('review_preferences, review_preferences_version').maybeSingle()
  if (error) return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
  if (data) return Response.json({
    reviewPreferences: data.review_preferences, reviewPreferencesVersion: data.review_preferences_version,
  }, privateResponse)

  const current = await supabase.from('stories').select('review_preferences, review_preferences_version')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (current.error) return Response.json({ error: 'STORY_SETTINGS_UNAVAILABLE' }, { status: 503 })
  if (!current.data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
  return Response.json({
    error: 'REVIEW_PREFERENCES_CHANGED', reviewPreferences: current.data.review_preferences,
    reviewPreferencesVersion: current.data.review_preferences_version,
  }, { ...privateResponse, status: 409 })
}
