import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { keyedHash, requestIp } from '@/lib/request-security'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

const schema = z.object({ reason: z.enum(['underage', 'nonconsensual', 'illegal', 'other']), details: z.string().max(1000).default('') })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const input = schema.safeParse(await request.json().catch(() => null))
  if (!input.success) return apiJsonError('INVALID_REQUEST', 400, requestId)
  const { id } = await params
  const ipHash = keyedHash(requestIp(request))
  if (!ipHash) return apiJsonError('RATE_LIMIT_UNAVAILABLE', 503, requestId)
  const admin = getSupabaseAdmin()
  const rate = await admin.rpc('check_rate_limit', { p_scope: 'report:day', p_subject_hash: ipHash, p_window_seconds: 86400, p_limit: 5 })
  if (rate.error) {
    await logAppError({ requestId, source: 'share_report', route: '/api/share/[id]/report', errorCode: 'RATE_LIMIT_UNAVAILABLE', httpStatus: 503, storyId: id, error: rate.error })
    return apiJsonError('RATE_LIMIT_UNAVAILABLE', 503, requestId)
  }
  if (!rate.data) return apiJsonError('RATE_LIMITED', 429, requestId)
  const { data: story, error: storyError } = await admin.from('stories').select('id').eq('id', id).eq('is_public', true).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'share_report', route: '/api/share/[id]/report', errorCode: 'REPORT_FAILED', httpStatus: 503, storyId: id, error: storyError })
    return apiJsonError('REPORT_FAILED', 503, requestId)
  }
  if (!story) return apiJsonError('NOT_FOUND', 404, requestId)
  const { error } = await admin.from('public_story_reports').insert({ story_id: id, reason: input.data.reason, details: input.data.details, ip_hash: ipHash })
  if (error) {
    await logAppError({ requestId, source: 'share_report', route: '/api/share/[id]/report', errorCode: 'REPORT_FAILED', httpStatus: 500, storyId: id, error })
    return apiJsonError('REPORT_FAILED', 500, requestId)
  }
  return withRequestId(Response.json({ success: true }), requestId)
}
