import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

const schema = z.object({ storyId: z.string().uuid() })

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请求无效。', { status: 400 })
  try { await getAiModel(); getSupabaseAdmin() }
  catch { return new Response('AI 创作服务暂未配置。', { status: 503 }) }
  const batchId = crypto.randomUUID()
  const requests = { psychology: crypto.randomUUID(), action: crypto.randomUUID(), plot: crypto.randomUUID() }
  const { data, error } = await supabase.rpc('reserve_generation_batch', {
    p_batch_id: batchId, p_story_id: parsed.data.storyId,
    p_psychology_id: requests.psychology, p_action_id: requests.action, p_plot_id: requests.plot,
  })
  if (error) {
    const message = error.message.toLowerCase()
    const walletMissing = message.includes('wallet')
    const status = message.includes('insufficient') ? 402 : walletMissing ? 409 : 400
    return Response.json({ error: status === 402 ? 'INSUFFICIENT_CREDITS' : walletMissing ? 'ACCOUNT_NOT_INITIALIZED' : 'RESERVATION_FAILED' }, { status })
  }
  return Response.json({ batchId, requests, remainingCredits: data?.[0]?.remaining_credits })
}
