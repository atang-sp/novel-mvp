import { generateObject } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'

const schema = z.object({ storyId: z.string().uuid(), segmentId: z.string().uuid() })

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请求无效。', { status: 400 })

  const { data: segment } = await supabase.from('story_segments').select('id, content, story_id').eq('id', parsed.data.segmentId).eq('story_id', parsed.data.storyId).single()
  if (!segment) return new Response('章节不存在或无权访问。', { status: 404 })
  const admin = getSupabaseAdmin()
  const { data: cached } = await admin.from('plot_suggestions').select('suggestions').eq('segment_id', segment.id).maybeSingle()
  if (cached) return Response.json(cached.suggestions)

  const [minute, daily] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'plot:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 10 }),
    admin.rpc('check_rate_limit', { p_scope: 'plot:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 100 }),
  ])
  if (minute.error || daily.error) return new Response('限流服务暂不可用。', { status: 503 })
  if (!minute.data || !daily.data) return new Response('请求过于频繁。', { status: 429 })

  const claim = await admin.from('plot_suggestions').insert({ segment_id: segment.id, user_id: user.id, suggestions: [] })
  if (claim.error?.code === '23505') {
    const { data: existing } = await admin.from('plot_suggestions').select('suggestions').eq('segment_id', segment.id).single()
    return Response.json(existing?.suggestions || [])
  }
  if (claim.error) return new Response('剧情建议任务创建失败。', { status: 500 })

  try {
    const provider = await getAiModel()
    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any,
      schema: z.object({ suggestions: z.array(z.string().max(30)).length(3) }),
      prompt: `根据以下小说章节提供 3 个不同方向的下一步剧情提示，每个不超过 15 个汉字。\n\n${segment.content.slice(-3000)}`,
    })
    const { data, error } = await admin.from('plot_suggestions').update({ suggestions: object.suggestions }).eq('segment_id', segment.id).select('suggestions').single()
    if (error) throw error
    return Response.json(data.suggestions)
  } catch (error) {
    await admin.from('plot_suggestions').delete().eq('segment_id', segment.id).eq('user_id', user.id)
    console.error('[ai.suggest-plot.error]', error instanceof Error ? error.message : 'unknown')
    return Response.json([], { status: 503 })
  }
}
