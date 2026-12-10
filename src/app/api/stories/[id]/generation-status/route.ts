import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'

const uuid = z.string().uuid()
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { searchParams } = new URL(request.url)
  const requestId = searchParams.get('requestId')
  const includeOutput = searchParams.get('includeOutput') === '1'
  const error = (code: string, status: number) => Response.json({ error: code, requestId }, { status, headers })
  if (!uuid.safeParse(id).success || ((includeOutput || requestId !== null) && !uuid.safeParse(requestId).success)) return error('INVALID_REQUEST', 400)

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return error('UNAUTHORIZED', 401)

  if (includeOutput) {
    const { data: output, error: outputError } = await supabase.rpc('read_story_generation_output', {
      p_story_id: id, p_request_id: requestId,
    }).abortSignal(AbortSignal.timeout(5000))
    if (outputError) {
      console.error('[generation.output.read_failed]', { storyId: id, requestId, code: outputError.code })
      return error('GENERATION_OUTPUT_UNAVAILABLE', 503)
    }
    if (!output) return error('GENERATION_OUTPUT_NOT_FOUND', 404)
    return Response.json(output, { headers })
  }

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
