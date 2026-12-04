import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId)
  const { data: batch, error: batchError } = await supabase.from('generation_batches').select('id').eq('id', id).eq('user_id', user.id).single()
  if (batchError && batchError.code !== 'PGRST116') {
    await logAppError({
      requestId,
      source: 'gacha_cancel',
      route: '/api/gacha/[id]/cancel',
      errorCode: 'GACHA_STATUS_UNAVAILABLE',
      httpStatus: 500,
      userId: user.id,
      error: batchError,
      details: { batchId: id },
    })
    return apiJsonError('GACHA_STATUS_UNAVAILABLE', 500, requestId)
  }
  if (!batch) return apiJsonError('BATCH_NOT_FOUND', 404, requestId)
  const { data: requests, error } = await supabase.from('generation_requests').select('id, status').eq('batch_id', id).eq('user_id', user.id)
  if (error) {
    await logAppError({
      requestId,
      source: 'gacha_cancel',
      route: '/api/gacha/[id]/cancel',
      errorCode: 'GACHA_STATUS_UNAVAILABLE',
      httpStatus: 500,
      userId: user.id,
      error,
      details: { batchId: id },
    })
    return apiJsonError('GACHA_STATUS_UNAVAILABLE', 500, requestId)
  }
  const admin = getSupabaseAdmin()
  const results = await Promise.all((requests || []).filter(item => item.status === 'reserved').map(item => admin.rpc('refund_reserved_generation', { p_request_id: item.id, p_user_id: user.id, p_batch_id: id, p_error_code: 'batch_canceled_before_start' })))
  if (results.some(result => result.error || result.data === 'refund_pending')) {
    await logAppError({
      requestId,
      source: 'gacha_cancel',
      route: '/api/gacha/[id]/cancel',
      errorCode: 'GACHA_REFUND_PENDING',
      httpStatus: 500,
      userId: user.id,
      details: { batchId: id, errors: results.filter(r => r.error).map(r => r.error?.message) },
    })
    return withRequestId(Response.json({ success: false, compensationPending: true, requestId }, { status: 500 }), requestId)
  }
  return withRequestId(Response.json({ success: true, refunded: results.filter(result => result.data === 'refunded').length }), requestId)
}
