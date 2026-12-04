import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const { data: story, error } = await client.from('stories').select('id, title, settings, last_memory_sequence')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (error) {
    await logAppError({ requestId, source: 'story_read', route: '/api/stories/[id]', errorCode: 'STORY_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error })
    return apiJsonError('STORY_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  if (!story) return apiJsonError('NOT_FOUND', 404, requestId, { includeRequestIdInBody: false })
  const [{ data: latest, error: chapterError }, { data: jobs, error: jobError }] = await Promise.all([
    client.from('story_segments').select('id, sequence, title, content').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    client.from('memory_jobs').select('sequence, status, attempts').eq('story_id', id).neq('status', 'succeeded').order('sequence').limit(1),
  ])
  if (chapterError || jobError) {
    await logAppError({ requestId, source: 'story_read', route: '/api/stories/[id]', errorCode: 'STORY_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error: chapterError || jobError })
    return apiJsonError('STORY_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  return withRequestId(Response.json({ story, latest, memory: jobs?.[0] || null }, { headers: { 'Cache-Control': 'private, no-store' } }), requestId)
}
