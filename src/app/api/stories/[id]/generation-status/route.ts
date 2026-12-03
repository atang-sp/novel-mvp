import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'

const uuid = z.string().uuid()
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const requestId = new URL(request.url).searchParams.get('requestId')
  const error = (code: string, status: number) => Response.json({ error: code, requestId }, { status, headers })
  if (!uuid.safeParse(id).success || (requestId !== null && !uuid.safeParse(requestId).success)) return error('INVALID_REQUEST', 400)

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return error('UNAUTHORIZED', 401)

  const { data, error: statusError } = await supabase.rpc('story_generation_status', {
    p_story_id: id, p_request_id: requestId,
  })
  if (statusError) {
    console.error('[generation.status.read_failed]', { storyId: id, requestId, code: statusError.code })
    return error('GENERATION_STATUS_UNAVAILABLE', 503)
  }
  if (!data) return error('STORY_NOT_FOUND', 404)
  return Response.json(data, { headers })
}
