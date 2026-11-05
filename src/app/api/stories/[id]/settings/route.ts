import { createClient } from '@/utils/supabase/server'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const { data, error } = await supabase.from('stories').select('premise, long_term_outline')
    .eq('id', id).eq('user_id', user.id).single()
  if (error || !data) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
  return Response.json({ premise: data.premise || '', outline: data.long_term_outline || '' }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
