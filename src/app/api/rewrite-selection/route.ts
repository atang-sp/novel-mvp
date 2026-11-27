import { advancedStoryInstruction } from '@/lib/prompts/advanced'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { throttledGenerateText, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { REVISION_INSTRUCTION_PRIORITY } from '@/lib/refine-review'

export const maxDuration = 60
export const runtime = 'nodejs'

const schema = z.object({
  storyId: z.string().uuid(),
  selectedText: z.string().trim().min(2).max(2000),
  before: z.string().max(300),
  after: z.string().max(300),
  mode: z.enum(['pressure', 'sensory', 'show', 'custom']),
  instruction: z.string().trim().max(4000).optional(),
})

const instructions = {
  pressure: '加重心理压迫感：用克制的动作、停顿、视线和空间关系增强威压，不改变人物身份、事件事实或对话意图。',
  sensory: '补充感官：在现有动作中加入贴切的听觉、触觉、痛觉或温度细节，遵守人体与场景逻辑，避免堆砌。',
  show: 'Show Not Tell：把直接说明情绪的句子改成具体可观察的生理反应、动作和对话细节，保留原有情绪与因果。',
  custom: '按用户本次要求修改，保留用户指定的内容和无需改动的上下文。',
} as const

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const input = parsed.data
  if (input.mode === 'custom' && !input.instruction) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })

  const { data: story, error: storyError } = await supabase.from('stories').select('id, premise, settings')
    .eq('id', input.storyId).eq('user_id', user.id).single()
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })

  const authorInstruction = advancedStoryInstruction(story.settings || {}, story.premise || '')
  if (authorInstruction !== undefined && input.mode !== 'custom') {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  const [minute, daily] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'selection:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 20 }),
    admin.rpc('check_rate_limit', { p_scope: 'selection:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 200 }),
  ])
  if (minute.error || daily.error) return new Response('限流服务暂不可用。', { status: 503 })
  if (!minute.data || !daily.data) return new Response('局部改写请求过于频繁，请稍后再试。', { status: 429 })

  try {
    const provider = await getAiModel()
    const result = await throttledGenerateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any,
      system: '你是小说局部精修编辑。只输出可直接替换选中文本的正文，不要标题、引号、解释或前后文。保持原文语言和用户未要求改变的人称、角色、事件及事实；明确要求改变剧情时可在选中范围内修改。' +
        REVISION_INSTRUCTION_PRIORITY +
        (authorInstruction === undefined ? '严格保持成年人、虚构与明确同意边界。' : '遵守适用的安全要求。'),
      prompt: `${authorInstruction === undefined ? '' : `【作者创作要求】\n${authorInstruction}\n\n`}【局部改写任务】\n${instructions[input.mode]}\n\n【选中片段前文】\n${input.before || '无'}\n\n【仅改写这段】\n${input.selectedText}\n\n【选中片段后文】\n${input.after || '无'}\n\n【用户本次要求（包括需保留内容）】\n${input.instruction || '无'}\n\n仅输出选中片段的替换文本。`,
      temperature: 0.5, maxOutputTokens: 2000, maxRetries: 0,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(50000)]),
    })
    const replacement = result.text.trim()
    if (!replacement || replacement.length > 4000) return Response.json({ error: 'EMPTY_RESULT' }, { status: 502 })
    return Response.json({ replacement })
  } catch (error) {
    if (error instanceof AiThrottleTimeoutError) {
      console.warn('[ai.selection-rewrite.throttle]', error.message)
      return Response.json({ error: 'SERVER_BUSY' }, { status: 503 })
    }
    console.error('[ai.selection-rewrite]', error instanceof Error ? error.message : 'unknown')
    return Response.json({ error: 'REWRITE_FAILED' }, { status: 503 })
  }
}
