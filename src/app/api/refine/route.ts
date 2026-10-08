import { generateText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { parseJsonObject } from '@/lib/serial-continuity'
import { acquireAiRequestGuard } from '@/lib/ai-request-guard'

export const maxDuration = 60
export const runtime = 'nodejs'

const requestSchema = z.object({
  originalText: z.string().min(20).max(50000),
  feedback: z.string().min(1).max(8000),
  issueCode: z.string().max(100).optional(),
  evidence: z.string().max(300).optional(),
})
const replacementSchema = z.object({ old: z.string().min(1), replacement: z.string().min(1) })

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const guard = await acquireAiRequestGuard(user.id, 'refine')
  if (!guard.ok) return Response.json({ error: guard.error, retryable: guard.status === 503 }, { status: guard.status })
  try {
  let ai
  try { ai = await getAiModel() }
  catch { return new Response('AI 服务暂未配置。', { status: 503 }) }
  const { originalText, feedback, issueCode, evidence } = parsed.data
  try {
    const response = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: ai.model as any,
      system: '你是连载小说编辑。只修复一个具体问题。仅返回 JSON 对象 {"old":"正文中唯一的一段原文","replacement":"替换文本"}，不得重写其他内容。old 应是正文里连续、唯一且尽量短的原文片段，通常不超过 1000 字；replacement 不能与 old 相同。',
      prompt: `[全章正文]\n${originalText}\n[需要修复的问题]\n${feedback}\n[问题类型]\n${issueCode || '文学评价'}\n[定位证据]\n${evidence || '无'}\n请精确复制要替换的原文字串，保持其他章节事实、日期和角色身份。`,
      temperature: 0.4,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(52000)]),
      maxOutputTokens: 5000,
      maxRetries: 0,
    })
    console.info('[ai.refine.finish]', { provider: ai.provider, model: ai.modelName, finishReason: response.finishReason, usage: response.usage })
    const fix = replacementSchema.parse(parseJsonObject(response.text))
    if (originalText.split(fix.old).length !== 2 || (issueCode !== 'POV_SWITCH' && fix.old.length > originalText.length * 0.45)) {
      return Response.json({ error: 'TARGET_NOT_UNIQUE' }, { status: 422 })
    }
    if (fix.old === fix.replacement) return Response.json({ error: 'NO_CHANGE' }, { status: 422 })
    return Response.json(fix)
  } catch (error) {
    console.error('[ai.refine]', error instanceof Error ? error.message : 'unknown')
    return Response.json({ error: 'REFINE_INCOMPLETE' }, { status: 503 })
  }
  } finally {
    await guard.release()
  }
}
