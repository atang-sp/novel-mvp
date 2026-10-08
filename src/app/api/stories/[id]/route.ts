import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { data: story, error } = await client.from('stories').select('id, title, settings, last_memory_sequence')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (error) return Response.json({ error: 'STORY_UNAVAILABLE' }, { status: 503 })
  if (!story) return Response.json({ error: 'NOT_FOUND' }, { status: 404 })
  const [{ data: latest, error: chapterError }, { data: jobs, error: jobError }] = await Promise.all([
    client.from('story_segments').select('id, sequence, title, content').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    client.from('memory_jobs').select('sequence, status, attempts').eq('story_id', id).neq('status', 'succeeded').order('sequence').limit(1),
  ])
  if (chapterError || jobError) return Response.json({ error: 'STORY_UNAVAILABLE' }, { status: 503 })
  return Response.json({ story, latest, memory: jobs?.[0] || null }, { headers: { 'Cache-Control': 'private, no-store' } })
}
