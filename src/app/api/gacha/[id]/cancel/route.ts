import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const { data: batch } = await supabase.from('generation_batches').select('id').eq('id', id).eq('user_id', user.id).single()
  if (!batch) return new Response('抽卡批次不存在。', { status: 404 })
  const { data: requests, error } = await supabase.from('generation_requests').select('id, status').eq('batch_id', id).eq('user_id', user.id)
  if (error) return new Response('读取抽卡状态失败。', { status: 500 })
  const admin = getSupabaseAdmin()
  const results = await Promise.all((requests || []).filter(item => item.status === 'reserved').map(item => admin.rpc('refund_reserved_generation', { p_request_id: item.id, p_user_id: user.id, p_batch_id: id, p_error_code: 'batch_canceled_before_start' })))
  if (results.some(result => result.error || result.data === 'refund_pending')) return Response.json({ success: false, compensationPending: true }, { status: 500 })
  return Response.json({ success: true, refunded: results.filter(result => result.data === 'refunded').length })
}
