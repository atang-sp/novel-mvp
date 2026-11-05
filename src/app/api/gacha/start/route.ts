import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

const schema = z.object({
  storyId: z.string().uuid(), batchId: z.string().uuid(),
  requests: z.object({ psychology: z.string().uuid(), action: z.string().uuid(), plot: z.string().uuid() }),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请求无效。', { status: 400 })
  try { await getAiModel(); getSupabaseAdmin() }
  catch { return new Response('AI 创作服务暂未配置。', { status: 503 }) }
  const { batchId, requests } = parsed.data
  const { data, error } = await supabase.rpc('reserve_generation_batch', {
    p_batch_id: batchId, p_story_id: parsed.data.storyId,
    p_psychology_id: requests.psychology, p_action_id: requests.action, p_plot_id: requests.plot,
  })
  if (error) {
    const message = error.message.toLowerCase()
    const walletMissing = message.includes('wallet')
    const active = message.includes('already running')
    const terms = message.includes('adult terms')
    const status = message.includes('insufficient') ? 402 : terms ? 403 : active || walletMissing ? 409 : 400
    return Response.json({ error: status === 402 ? 'INSUFFICIENT_CREDITS' : terms ? 'TERMS_ACCEPTANCE_REQUIRED' : active ? 'GENERATION_IN_PROGRESS' : walletMissing ? 'ACCOUNT_NOT_INITIALIZED' : 'RESERVATION_FAILED' }, { status })
  }
  return Response.json({ batchId, requests, remainingCredits: data?.[0]?.remaining_credits })
}
