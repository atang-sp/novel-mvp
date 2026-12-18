import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isSameOriginJsonRequest, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'
import { keyedHash, requestIp } from '@/lib/request-security'

const schema = z.object({
  requestId: z.string().max(128).optional(),
  source: z.string().trim().min(1).max(64),
  errorCode: z.string().trim().min(1).max(64),
  message: z.string().trim().max(500).optional(),
  route: z.string().trim().max(200).optional(),
  storyId: z.string().uuid().optional(),
  httpStatus: z.number().int().min(100).max(599).optional(),
  details: z.record(z.string().max(64), z.union([z.string().max(300), z.number(), z.boolean(), z.null()])).optional(),
})

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  if (!isSameOriginJsonRequest(request)) {
    return withRequestId(Response.json({ error: 'INVALID_ORIGIN' }, { status: 403 }), requestId)
  }

  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return withRequestId(Response.json({ error: 'INVALID_REQUEST' }, { status: 400 }), requestId)
  }

  let userId: string | null = null
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    userId = user?.id ?? null
  } catch { /* Allow unauthenticated page/boundary crash reports. */ }

  try {
    const admin = getSupabaseAdmin()
    const subject = userId ?? keyedHash(requestIp(request)) ?? `ip:${requestIp(request)}`
    const limit = await admin.rpc('check_rate_limit', {
      p_scope: 'client-error:minute',
      p_subject_hash: subject,
      p_window_seconds: 60,
      p_limit: 30,
    })
    if (limit.error) {
      console.warn('[client-error.rate-limit]', limit.error.message)
    } else if (limit.data === false) {
      return withRequestId(Response.json({ error: 'RATE_LIMITED' }, { status: 429 }), requestId)
    }
  } catch { /* Best-effort rate limit when admin client is unavailable. */ }

  const payload = parsed.data
  const reportedId = payload.requestId || requestId
  await logAppError({
    requestId: reportedId,
    source: `client:${payload.source}`.slice(0, 64),
    route: payload.route || 'browser',
    level: payload.errorCode === 'GENERATION_CONNECTION_INTERRUPTED' && payload.details?.transportPhase
      ? 'warn' : 'error',
    errorCode: payload.errorCode,
    httpStatus: payload.httpStatus ?? null,
    userId,
    storyId: payload.storyId ?? null,
    message: payload.message,
    details: payload.details,
  })

  return withRequestId(Response.json({ ok: true, requestId: reportedId }, { status: 202 }), reportedId)
}
