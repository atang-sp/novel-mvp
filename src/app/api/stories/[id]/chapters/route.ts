import { createClient } from '@/utils/supabase/server'
import { CHAPTER_BATCH_SIZE } from '@/lib/chapter-pages'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const url = new URL(request.url)
  const after = Number(url.searchParams.get('after') || 0)
  const directory = url.searchParams.get('directory') === '1'
  const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined
  const limit = Number(url.searchParams.get('limit') || (directory ? CHAPTER_BATCH_SIZE : 1))
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isSafeInteger(after) || after < 0 || (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) || !Number.isSafeInteger(limit) || limit < 1 || limit > CHAPTER_BATCH_SIZE) {
    return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  }
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const { data: story, error: storyError } = await client.from('stories').select('id').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'chapters_read', route: '/api/stories/[id]/chapters', errorCode: 'CHAPTERS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error: storyError })
    return apiJsonError('CHAPTERS_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  if (!story) return apiJsonError('NOT_FOUND', 404, requestId, { includeRequestIdInBody: false })
  let query = client.from('story_segments').select(directory ? 'id, sequence, title' : 'id, sequence, title, content, review_status, visibility_version').eq('story_id', id)
  query = before === undefined ? query.gt('sequence', after) : query.lt('sequence', before)
  const { data, error } = await query.order('sequence', { ascending: before === undefined }).limit(limit)
  if (error) {
    await logAppError({ requestId, source: 'chapters_read', route: '/api/stories/[id]/chapters', errorCode: 'CHAPTERS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error })
    return apiJsonError('CHAPTERS_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  return withRequestId(Response.json({ chapters: before === undefined ? data || [] : [...(data || [])].reverse() }, { headers: { 'Cache-Control': 'private, no-store' } }), requestId)
}
