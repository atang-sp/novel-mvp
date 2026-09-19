import { streamText } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createClient } from '@/utils/supabase/server'
import { aiBaseURL, aiModel } from '@/lib/ai-config'
import { chapterStreamResponse } from '@/lib/chapter-stream'
import { chapterLengths } from '@/lib/chapter-lengths'

export const maxDuration = 300
export const runtime = 'nodejs'

const opencodeGo = createOpenAICompatible({
  name: 'opencode',
  apiKey: process.env.OPENCODE_GO_API_KEY,
  baseURL: aiBaseURL,
  headers: { 'User-Agent': 'novel-mvp/0.1.0' },
  includeUsage: true,
  transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-')
    ? { ...body, thinking: { type: 'disabled' } }
    : body,
})

export async function POST(req: Request) {
  const supabase = createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return new Response('请先登录。', { status: 401 })

  // ── 检查余额 ──────────────────────────────────────────────
  const { data: balance, error: balanceError } = await supabase
    .from('user_balances')
    .select('credits')
    .eq('user_id', user.id)
    .single()

  if (balanceError || !balance) {
    return new Response('未找到账户余额，请重新登录或联系支持。', { status: 403 })
  }
  if (balance.credits <= 0) {
    return new Response('生成次数已用完，请联系管理员获取更多额度。', { status: 402 })
  }
  // ─────────────────────────────────────────────────────────

  const body = await req.json().catch(() => null)
  if (!body || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 100000) {
    return new Response('请输入有效的创作要求（最多 100000 字符）。', { status: 400 })
  }
  if (!process.env.OPENCODE_GO_API_KEY) {
    return new Response('尚未配置 AI 服务。', { status: 503 })
  }
  if (typeof body.storyId !== 'string') return new Response('缺少小说 ID。', { status: 400 })
  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id').eq('id', body.storyId).eq('user_id', user.id).single()
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })

  // ── 扣除余额（先扣再生成，防止重复请求绕过限制）──────────
  const { error: deductError } = await supabase.rpc('deduct_credit', {
    p_user_id: user.id,
  })
  if (deductError) {
    console.error('[credits.deduct]', deductError.message)
    return new Response('扣除额度失败，请稍后重试。', { status: 500 })
  }
  // ─────────────────────────────────────────────────────────

  const length = body.length === 'standard' ? chapterLengths.standard : chapterLengths.short
  const startedAt = Date.now()
  let firstTextMs: number | undefined
  let characters = 0
  const result = streamText({
    model: opencodeGo(aiModel),
    prompt: body.prompt,
    headers: { 'x-opencode-session': story.id },
    abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(180000)]),
    maxOutputTokens: length.tokens,
    maxRetries: 0,
    onChunk: ({ chunk }) => {
      if (chunk.type === 'text-delta') {
        firstTextMs ??= Date.now() - startedAt
        characters += chunk.text.length
      }
    },
    onFinish: ({ finishReason, usage }) => {
      console.info('[ai.generate.finish]', { model: aiModel, finishReason, characters, firstTextMs,
        totalMs: Date.now() - startedAt, outputTokens: usage.outputTokens, reasoningTokens: usage.reasoningTokens })
    },
    onError: ({ error }) => {
      console.error('[ai.generate]', error instanceof Error ? error.message : 'Unknown provider error')
    },
  })

  return chapterStreamResponse(result.fullStream)
}
