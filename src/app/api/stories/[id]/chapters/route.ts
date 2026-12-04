import { createClient } from '@/utils/supabase/server'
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
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { data: story } = await client.from('stories').select('id').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (!story) return Response.json({ error: 'NOT_FOUND' }, { status: 404 })
  let query = client.from('story_segments').select(directory ? 'id, sequence, title' : 'id, sequence, title, content, review_status, visibility_version').eq('story_id', id)
  query = before === undefined ? query.gt('sequence', after) : query.lt('sequence', before)
  const { data, error } = await query.order('sequence', { ascending: before === undefined }).limit(limit)
  if (error) return Response.json({ error: 'CHAPTERS_UNAVAILABLE' }, { status: 503 })
  return Response.json({ chapters: before === undefined ? data || [] : [...(data || [])].reverse() }, { headers: { 'Cache-Control': 'private, no-store' } })
}
