import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'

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

// Memory is updated by the queued worker after the chapter is saved.
// Older clients can use this endpoint to inspect the durable processing state.
export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const url = new URL(request.url)
  const parsed = statusSchema.safeParse({ storyId: url.searchParams.get('storyId'), sequence: Number(url.searchParams.get('sequence')) })
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400, headers: noStore })
  const { storyId, sequence } = parsed.data
  const { data: story, error: storyError } = await supabase.from('stories').select('last_memory_sequence, memory_rebuild_from').eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (!story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404, headers: noStore })
  const { data: segment, error: segmentError } = await supabase.from('story_segments').select('id').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (segmentError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (!segment) return Response.json({ error: 'CHAPTER_NOT_SAVED' }, { status: 404, headers: noStore })
  if (story.last_memory_sequence >= sequence) return Response.json({ status: 'complete' }, { headers: noStore })
  const rebuild = story.memory_rebuild_from == null ? {} : { rebuilding: true }
  const cursor = story.last_memory_sequence
  const { data: jobs, error: jobError } = await supabase.from('memory_jobs')
    .select('sequence, status, attempts, locked_at, next_attempt_at, updated_at').eq('story_id', storyId)
    .gte('sequence', cursor).order('sequence').limit(2)
  if (jobError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  const job = jobs.find(item => item.sequence > cursor)
  if (job?.status === 'failed') {
    return Response.json({ status: 'failed', failedSequence: job.sequence, ...rebuild }, { headers: noStore })
  }
  if (!job || job.status === 'succeeded') {
    // A commit may have advanced the cursor since the story was read.
    return Response.json({ status: 'pending', ...rebuild }, { headers: noStore })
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
  return Response.json(stuck
    ? { status: 'stuck', stuckSequence: job.sequence, ...progress }
    : { status: 'pending', ...progress }, { headers: noStore })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const { storyId, sequence, content } = parsed.data
  const { data: story, error: storyError } = await supabase.from('stories').select('id, last_memory_sequence').eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (!story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
  const { data: segment, error: segmentError } = await supabase.from('story_segments').select('id, content').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (segmentError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (!segment || segment.content !== content) return Response.json({ error: 'CHAPTER_NOT_SAVED' }, { status: 409 })
  if (story.last_memory_sequence >= sequence) return Response.json({ success: true, status: 'complete' }, { headers: noStore })
  const { data: failed, error: jobError } = await supabase.from('memory_jobs').select('sequence').eq('story_id', storyId)
    .lte('sequence', sequence).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
  if (jobError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  return Response.json({ success: false, ...(failed ? { status: 'failed', failedSequence: failed.sequence } : { status: 'pending' }) }, { headers: noStore })
}
