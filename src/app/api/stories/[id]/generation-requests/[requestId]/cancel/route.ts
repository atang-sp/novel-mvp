import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isSameOriginJsonRequest as isSameOriginJson } from '@/lib/api-error'

const uuid = z.string().uuid()
const headers = { 'Cache-Control': 'private, no-store' }
const errors: Record<string, number> = {
  STORY_NOT_FOUND: 404,
  CANCELLATION_NOT_ALLOWED: 403,
  CANCELLATION_NOT_SUPPORTED: 409,
  CANCELLATION_RATE_LIMITED: 429,
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  const { id, requestId } = await params
  const error = (code: string, status: number) => Response.json({ error: code, requestId }, { status, headers })
  if (!isSameOriginJson(request)) return error('INVALID_ORIGIN', 403)
  if (!uuid.safeParse(id).success || !uuid.safeParse(requestId).success) return error('INVALID_REQUEST', 400)

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError && (authError.status ?? 0) >= 500) return error('CANCELLATION_UNAVAILABLE', 503)
  if (!user) return error('UNAUTHORIZED', 401)

  try {
    const { data, error: rpcError } = await getSupabaseAdmin().rpc('request_generation_cancellation', {
      p_request_id: requestId, p_story_id: id, p_user_id: user.id,
    }).abortSignal(AbortSignal.timeout(5000))
    if (rpcError) throw rpcError
    if (data?.error && Object.hasOwn(errors, data.error)) return error(data.error, errors[data.error])
    if (['requested', 'cancelled', 'already_settled'].includes(data?.result)) {
      return Response.json({ requestId, ...data }, { status: data.result === 'requested' ? 202 : 200, headers })
    }
  } catch (cause) {
    console.error('[generation.cancel.failed]', { storyId: id, requestId, code: (cause as { code?: string })?.code })
  }
  return error('CANCELLATION_UNAVAILABLE', 503)
}
