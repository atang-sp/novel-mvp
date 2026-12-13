import { isAdvancedStory } from '@/lib/prompts/advanced'
import { cookies } from 'next/headers'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isReviewedShareReady } from '@/lib/serial-continuity'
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
  if ((await cookies()).get('age_confirmed')?.value !== '1') return apiJsonError('AGE_CONFIRMATION_REQUIRED', 403, requestId, { includeRequestIdInBody: false })
  const admin = getSupabaseAdmin()
  const { data: story, error: storyError } = await admin.from('stories').select('settings, last_memory_sequence').eq('id', id).eq('is_public', true).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'share_chapters', route: '/api/share/[id]/chapters', errorCode: 'CHAPTERS_UNAVAILABLE', httpStatus: 503, storyId: id, error: storyError })
    return apiJsonError('CHAPTERS_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  if (!story) return apiJsonError('NOT_FOUND', 404, requestId, { includeRequestIdInBody: false })
  const { data: latest, error: latestError } = await admin.from('shared_story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle()
  if (latestError) {
    await logAppError({ requestId, source: 'share_chapters', route: '/api/share/[id]/chapters', errorCode: 'CHAPTERS_UNAVAILABLE', httpStatus: 503, storyId: id, error: latestError })
    return apiJsonError('CHAPTERS_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  const settings = story.settings as Record<string, unknown> | null
  if (!isReviewedShareReady(settings?.serialState, story.last_memory_sequence, latest?.sequence || 0, isAdvancedStory(settings))) {
    return apiJsonError('SHARE_UNAVAILABLE', 404, requestId, { includeRequestIdInBody: false })
  }
  let query = admin.from('shared_story_segments').select(directory ? 'id, sequence, title' : 'id, sequence, title, content').eq('story_id', id)
  query = before === undefined ? query.gt('sequence', after) : query.lt('sequence', before)
  const { data, error } = await query.order('sequence', { ascending: before === undefined }).limit(limit)
  if (error) {
    await logAppError({ requestId, source: 'share_chapters', route: '/api/share/[id]/chapters', errorCode: 'CHAPTERS_UNAVAILABLE', httpStatus: 503, storyId: id, error })
    return apiJsonError('CHAPTERS_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  return withRequestId(Response.json({ latestSequence: latest?.sequence || 0, chapters: before === undefined ? data || [] : [...(data || [])].reverse() }, { headers: { 'Cache-Control': 'no-store' } }), requestId)
}
