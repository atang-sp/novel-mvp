import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { REVISION_PROMPT, type EvalItem } from '@/lib/eval-judge'

export const maxDuration = 60
export const runtime = 'nodejs'

const requestSchema = z.object({
  storyId: z.string().uuid().optional(),
  content: z.string().max(50000).optional(),
  originalText: z.string().max(50000).optional(),
  evaluations: z.array(z.object({
    rule: z.string(),
    violated: z.boolean(),
    detail: z.string(),
    deduction: z.number(),
  })).optional(),
  feedback: z.string().optional(),
}).refine(data => !!(data.content?.trim() || data.originalText?.trim()), {
  message: 'content or originalText must be provided'
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  }
  const { evaluations, feedback } = parsed.data
  const rawText = (parsed.data.content || parsed.data.originalText || '').trim()

  let ai
  try {
    ai = await getAiModel()
  } catch (error) {
    console.error('[ai.refine.config]', error instanceof Error ? error.message : 'unknown configuration error')
    return new Response('AI 服务暂未配置。', { status: 503 })
  }

  const violations = (evaluations as EvalItem[] || []).filter(v => v.violated)
  const feedbackStr = violations.length > 0
    ? violations.map(v => `违反规则：${v.rule} (扣${v.deduction}分)\n扣分原因：${v.detail}`).join('\n\n')
    : (feedback || '优化节奏、克制冷感描写并修正潜在的人体工学与逻辑硬伤。')

  const prompt = `【当前文本】\n${rawText}\n\n【主编扣分反馈与具体修改要求】\n${feedbackStr}\n\n请修复上述扣分项并输出完整修订后正文。`

  try {
    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: ai.model as any,
      system: REVISION_PROMPT,
      prompt,
      temperature: 0.4,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(55000)]),
      maxOutputTokens: 4000,
    })

    return result.toTextStreamResponse()
  } catch (error) {
    console.error('[ai.refine.setup]', error instanceof Error ? error.message : 'unknown')
    return new Response('精修服务连接失败，请稍后重试。', { status: 500 })
  }
}
