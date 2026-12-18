import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'
import { gachaEnabled } from '@/lib/feature-flags'

const schema = z.object({
  onDemand: z.boolean().optional(),
  storyId: z.string().uuid(), batchId: z.string().uuid(),
  requests: z.object({ psychology: z.string().uuid(), action: z.string().uuid(), plot: z.string().uuid() }),
})

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  if (!gachaEnabled()) return apiJsonError('GACHA_DISABLED', 403, requestId)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId)
  const admin = getSupabaseAdmin()
  const rateCheck = await admin.rpc('check_rate_limit', { p_scope: 'gacha:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 10 })
  if (rateCheck.data === false) return apiJsonError('RATE_LIMITED', 429, requestId)
  const access = await checkAiAccess(user.id, 'gacha')
  if (!access.ok) return apiJsonError(access.error, access.status, requestId)
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId)
  try { await getAiModel(); getSupabaseAdmin() }
  catch (configError) {
    await logAppError({
      requestId,
      source: 'gacha_start',
      route: '/api/gacha/start',
      errorCode: 'AI_NOT_CONFIGURED',
      httpStatus: 503,
      userId: user.id,
      storyId: parsed.data.storyId,
      error: configError,
    })
    return apiJsonError('AI_NOT_CONFIGURED', 503, requestId)
  }
  const { batchId, requests } = parsed.data
  const { data, error } = await supabase.rpc(parsed.data.onDemand ? 'reserve_gacha_round' : 'reserve_generation_batch', {
    p_batch_id: batchId, p_story_id: parsed.data.storyId,
    p_psychology_id: requests.psychology, p_action_id: requests.action, p_plot_id: requests.plot,
  })
  if (error) {
    const message = error.message.toLowerCase()
    const walletMissing = message.includes('wallet')
    const active = message.includes('already running')
    const terms = message.includes('adult terms')
    const status = message.includes('insufficient') ? 402 : terms || walletMissing ? 403 : active ? 409 : 400
    const code = status === 402 ? 'INSUFFICIENT_CREDITS' : terms ? 'TERMS_ACCEPTANCE_REQUIRED' : walletMissing ? 'INVITE_REQUIRED' : active ? 'GENERATION_IN_PROGRESS' : 'RESERVATION_FAILED'
    await logAppError({
      requestId,
      source: 'gacha_start',
      route: '/api/gacha/start',
      level: status >= 500 ? 'error' : 'warn',
      errorCode: code,
      httpStatus: status,
      userId: user.id,
      storyId: parsed.data.storyId,
      error,
      details: { batchId },
    })
    return apiJsonError(code, status, requestId)
  }
  return withRequestId(Response.json({ batchId, requests, remainingCredits: data?.[0]?.remaining_credits, requestId }), requestId)
}
