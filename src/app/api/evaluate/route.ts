import { generateText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { EVAL_JUDGE_PROMPT, checkNeedsRevision, type EvalResult } from '@/lib/eval-judge'

export const maxDuration = 60
export const runtime = 'nodejs'

const requestSchema = z.object({
  storyId: z.string().uuid().optional(),
  content: z.string().max(50000).optional(),
  text: z.string().max(50000).optional(),
}).refine(data => !!(data.content?.trim() || data.text?.trim()), {
  message: 'content or text must be provided'
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return new Response('请先登录。', { status: 401 })
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  }

  const rawText = (parsed.data.content || parsed.data.text || '').trim()
  if (rawText.length < 10) {
    return Response.json({ error: 'TEXT_TOO_SHORT', message: '文字过短，无需质检。' }, { status: 400 })
  }

  let ai
  try {
    ai = await getAiModel()
  } catch (error) {
    console.error('[eval.config]', error instanceof Error ? error.message : 'AI provider config error')
    return new Response('AI 质检服务暂未配置。', { status: 503 })
  }

  try {
    const response = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: ai.model as any,
      system: EVAL_JUDGE_PROMPT,
      prompt: `请对以下小说文本进行严格质检打分：\n\n${rawText}`,
      temperature: 0.1,
    })

    let clean = response.text.trim()
    if (clean.startsWith('```json')) clean = clean.substring(7)
    if (clean.startsWith('```')) clean = clean.substring(3)
    if (clean.endsWith('```')) clean = clean.substring(0, clean.length - 3)

    const evalResult = JSON.parse(clean.trim()) as EvalResult
    const needsRevision = checkNeedsRevision(evalResult)

    return Response.json({
      ...evalResult,
      needsRevision,
    })
  } catch (error) {
    console.error('[eval.run]', error instanceof Error ? error.message : 'unknown error')
    return Response.json({
      base_score: 100,
      evaluations: [],
      final_score: 80,
      feedback: '主编打分暂时超时，可直接保存或手动点击重新打分。',
      needsRevision: false,
    }, { status: 200 })
  }
}
