import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const runtime = 'nodejs'
const noStore = { 'Cache-Control': 'no-store' }
const STUCK_THRESHOLD_MS = 3 * 60 * 1000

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
  const { data: story, error: storyError } = await supabase.from('stories').select('last_memory_sequence').eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (!story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404, headers: noStore })
  const { data: segment, error: segmentError } = await supabase.from('story_segments').select('id').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (segmentError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (!segment) return Response.json({ error: 'CHAPTER_NOT_SAVED' }, { status: 404, headers: noStore })
  if (story.last_memory_sequence >= sequence) return Response.json({ status: 'complete' }, { headers: noStore })
  const { data: failed, error: jobError } = await supabase.from('memory_jobs').select('sequence').eq('story_id', storyId)
    .lte('sequence', sequence).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
  if (jobError) return Response.json({ error: 'MEMORY_STATUS_UNAVAILABLE' }, { status: 503, headers: noStore })
  if (failed) return Response.json({ status: 'failed', failedSequence: failed.sequence }, { headers: noStore })
  try {
    const admin = getSupabaseAdmin()
    const { data: stuck } = await admin.from('memory_jobs').select('sequence, locked_at').eq('story_id', storyId)
      .lte('sequence', sequence).eq('status', 'running').order('sequence').limit(1).maybeSingle()
    if (stuck?.locked_at && Date.now() - new Date(stuck.locked_at).getTime() > STUCK_THRESHOLD_MS) {
      return Response.json({ status: 'stuck', stuckSequence: stuck.sequence }, { headers: noStore })
    }
  } catch { /* Fall through to pending if admin is unavailable. */ }
  return Response.json({ status: 'pending' }, { headers: noStore })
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
