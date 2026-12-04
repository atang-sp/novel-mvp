import { isAdvancedStory } from '@/lib/prompts/advanced'
import { cookies } from 'next/headers'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isReviewedShareReady } from '@/lib/serial-continuity'
import { CHAPTER_BATCH_SIZE } from '@/lib/chapter-pages'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const url = new URL(request.url)
  const after = Number(url.searchParams.get('after') || 0)
  const directory = url.searchParams.get('directory') === '1'
  const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined
  const limit = Number(url.searchParams.get('limit') || (directory ? CHAPTER_BATCH_SIZE : 1))
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isSafeInteger(after) || after < 0 || (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) || !Number.isSafeInteger(limit) || limit < 1 || limit > CHAPTER_BATCH_SIZE) {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }
  if ((await cookies()).get('age_confirmed')?.value !== '1') return Response.json({ error: 'AGE_CONFIRMATION_REQUIRED' }, { status: 403 })
  const admin = getSupabaseAdmin()
  const { data: story } = await admin.from('stories').select('settings, last_memory_sequence').eq('id', id).eq('is_public', true).maybeSingle()
  if (!story) return Response.json({ error: 'NOT_FOUND' }, { status: 404 })
  const { data: latest, error: latestError } = await admin.from('shared_story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle()
  if (latestError) return Response.json({ error: 'CHAPTERS_UNAVAILABLE' }, { status: 503 })
  const settings = story.settings as Record<string, unknown> | null
  if (!isReviewedShareReady(settings?.serialState, story.last_memory_sequence, latest?.sequence || 0, isAdvancedStory(settings))) {
    return Response.json({ error: 'SHARE_UNAVAILABLE' }, { status: 404 })
  }
  let query = admin.from('shared_story_segments').select(directory ? 'id, sequence, title' : 'id, sequence, title, content').eq('story_id', id)
  query = before === undefined ? query.gt('sequence', after) : query.lt('sequence', before)
  const { data, error } = await query.order('sequence', { ascending: before === undefined }).limit(limit)
  if (error) return Response.json({ error: 'CHAPTERS_UNAVAILABLE' }, { status: 503 })
  return Response.json({ chapters: before === undefined ? data || [] : [...(data || [])].reverse() }, { headers: { 'Cache-Control': 'no-store' } })
}
