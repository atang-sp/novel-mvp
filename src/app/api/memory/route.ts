import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError, sanitizeErrorText } from '@/lib/app-error-log'

export const runtime = 'nodejs'
const noStore = { 'Cache-Control': 'no-store' }
// Allow the worker's 150-second claim lease and the minute-by-minute scheduler
// time to recover before offering manual recovery.
const STALE_CLAIM_MS = 3 * 60 * 1000
const OVERDUE_JOB_MS = 3 * 60 * 1000

const statusSchema = z.object({ storyId: z.string().uuid(), sequence: z.number().int().positive() })

const requestSchema = z.object({
  storyId: z.string().uuid(),
  sequence: z.number().int().positive(),
  content: z.string().min(10).max(50000),
})

function summarizeMemoryFailure(lastError: string | null | undefined): { failureCategory: 'conflict' | 'transient'; errorSummary: string } | null {
  if (!lastError || typeof lastError !== 'string' || !lastError.trim()) return null
  const isConflict = /^(?:Continuity blocked:|Memory conflict:|Book audit blocked:)/.test(lastError) ||
    lastError.includes('409') || lastError.includes('conflict') || lastError.includes('irrecoverable') || lastError.includes('SCHEMA') || lastError.includes('INVALID')
  return {
    failureCategory: isConflict ? 'conflict' : 'transient',
    errorSummary: sanitizeErrorText(lastError, 180) ?? '',
  }
}

// Memory is updated by the queued worker after the chapter is saved.
// Older clients can use this endpoint to inspect the durable processing state.
export async function GET(request: Request) {
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { headers: noStore, includeRequestIdInBody: false })
  const { data: ratePassed } = await supabase.rpc('check_rate_limit', { p_scope: 'memory:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 60 })
  if (ratePassed === false) return apiJsonError('RATE_LIMITED', 429, requestId, { headers: noStore, includeRequestIdInBody: false })
  const url = new URL(request.url)
  const parsed = statusSchema.safeParse({ storyId: url.searchParams.get('storyId'), sequence: Number(url.searchParams.get('sequence')) })
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId, { headers: noStore, includeRequestIdInBody: false })
  const { storyId, sequence } = parsed.data
  const { data: story, error: storyError } = await supabase.from('stories').select('last_memory_sequence, memory_rebuild_from').eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'memory_status', route: '/api/memory', errorCode: 'MEMORY_STATUS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: storyError })
    return apiJsonError('MEMORY_STATUS_UNAVAILABLE', 503, requestId, { headers: noStore, includeRequestIdInBody: false })
  }
  if (!story) return apiJsonError('STORY_NOT_FOUND', 404, requestId, { headers: noStore, includeRequestIdInBody: false })
  const { data: segment, error: segmentError } = await supabase.from('story_segments').select('id').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (segmentError) {
    await logAppError({ requestId, source: 'memory_status', route: '/api/memory', errorCode: 'MEMORY_STATUS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: segmentError })
    return apiJsonError('MEMORY_STATUS_UNAVAILABLE', 503, requestId, { headers: noStore, includeRequestIdInBody: false })
  }
  if (!segment) return apiJsonError('CHAPTER_NOT_SAVED', 404, requestId, { headers: noStore, includeRequestIdInBody: false })
  if (story.last_memory_sequence >= sequence) return withRequestId(Response.json({ status: 'complete' }, { headers: noStore }), requestId)
  const rebuild = story.memory_rebuild_from == null ? {} : { rebuilding: true }
  const cursor = story.last_memory_sequence
  const { data: jobs, error: jobError } = await supabase.from('memory_jobs')
    .select('sequence, status, attempts, locked_at, next_attempt_at, updated_at, last_error').eq('story_id', storyId)
    .gte('sequence', cursor).order('sequence').limit(2)
  if (jobError) {
    await logAppError({ requestId, source: 'memory_status', route: '/api/memory', errorCode: 'MEMORY_STATUS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: jobError })
    return apiJsonError('MEMORY_STATUS_UNAVAILABLE', 503, requestId, { headers: noStore, includeRequestIdInBody: false })
  }
  const job = jobs.find(item => item.sequence > cursor) as { sequence: number; status: string; attempts: number; locked_at: string; next_attempt_at: string; updated_at: string; last_error?: string | null } | undefined
  if (job?.status === 'failed') {
    const failureInfo = summarizeMemoryFailure(job.last_error)
    return withRequestId(Response.json({ status: 'failed', failedSequence: job.sequence, ...rebuild, ...(failureInfo ?? {}) }, { headers: noStore }), requestId)
  }
  if (!job || job.status === 'succeeded') {
    // A commit may have advanced the cursor since the story was read.
    return withRequestId(Response.json({ status: 'pending', ...rebuild }, { headers: noStore }), requestId)
  }

  // Rebuild jobs share an enqueue timestamp. The next one only becomes
  // eligible once the previous chapter commits.
  const predecessor = jobs.find(item => item.sequence === cursor && item.status === 'succeeded')
  const eligibleAt = Math.max(Date.parse(job.next_attempt_at), predecessor ? Date.parse(predecessor.updated_at) : 0)
  const now = Date.now()
  const stuck = job.status === 'running'
    ? now - Date.parse(job.locked_at) > STALE_CLAIM_MS
    : now - eligibleAt > OVERDUE_JOB_MS
  const jobStatus = job.status === 'retry' && job.attempts === 0 ? 'queued' : job.status
  const progress = { ...rebuild, pendingSequence: job.sequence, jobStatus }
  const retryFailure = job.status === 'retry' ? summarizeMemoryFailure(job.last_error) : null
  return withRequestId(Response.json(stuck
    ? { status: 'stuck', stuckSequence: job.sequence, ...progress, ...(retryFailure ?? {}) }
    : { status: 'pending', ...progress, ...(retryFailure ?? {}) }, { headers: noStore }), requestId)
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { headers: noStore, includeRequestIdInBody: false })
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId, { headers: noStore, includeRequestIdInBody: false })
  const { storyId, sequence, content } = parsed.data
  const { data: story, error: storyError } = await supabase.from('stories').select('id, last_memory_sequence').eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'memory_status', route: '/api/memory', errorCode: 'MEMORY_STATUS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: storyError })
    return apiJsonError('MEMORY_STATUS_UNAVAILABLE', 503, requestId, { headers: noStore, includeRequestIdInBody: false })
  }
  if (!story) return apiJsonError('STORY_NOT_FOUND', 404, requestId, { headers: noStore, includeRequestIdInBody: false })
  const { data: segment, error: segmentError } = await supabase.from('story_segments').select('id, content').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (segmentError) {
    await logAppError({ requestId, source: 'memory_status', route: '/api/memory', errorCode: 'MEMORY_STATUS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: segmentError })
    return apiJsonError('MEMORY_STATUS_UNAVAILABLE', 503, requestId, { headers: noStore, includeRequestIdInBody: false })
  }
  if (!segment || segment.content !== content) return apiJsonError('CHAPTER_NOT_SAVED', 409, requestId, { headers: noStore, includeRequestIdInBody: false })
  if (story.last_memory_sequence >= sequence) return withRequestId(Response.json({ success: true, status: 'complete' }, { headers: noStore }), requestId)
  const { data: failed, error: jobError } = await supabase.from('memory_jobs').select('sequence, last_error').eq('story_id', storyId)
    .lte('sequence', sequence).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
  if (jobError) {
    await logAppError({ requestId, source: 'memory_status', route: '/api/memory', errorCode: 'MEMORY_STATUS_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: jobError })
    return apiJsonError('MEMORY_STATUS_UNAVAILABLE', 503, requestId, { headers: noStore, includeRequestIdInBody: false })
  }
  const failedRow = failed as { sequence: number; last_error?: string | null } | null
  const failureInfo = failedRow ? summarizeMemoryFailure(failedRow.last_error) : null
  return withRequestId(Response.json({ success: false, ...(failedRow ? { status: 'failed', failedSequence: failedRow.sequence, ...(failureInfo ?? {}) } : { status: 'pending' }) }, { headers: noStore }), requestId)
}
