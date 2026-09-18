import { streamText } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createClient } from '@/utils/supabase/server'
import { aiBaseURL, aiModel } from '@/lib/ai-config'

export const maxDuration = 300
export const runtime = 'nodejs'

const opencodeGo = createOpenAI({
  apiKey: process.env.OPENCODE_GO_API_KEY,
  baseURL: aiBaseURL,
  headers: { 'User-Agent': 'novel-mvp/0.1.0' },
})

export async function POST(req: Request) {
  const supabase = createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return new Response('请先登录。', { status: 401 })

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

  const result = streamText({
    model: opencodeGo.chat(aiModel),
    prompt: body.prompt,
    headers: { 'x-opencode-session': story.id },
    abortSignal: req.signal,
    maxOutputTokens: 4096,
    maxRetries: 1,
    onError: ({ error }) => {
      console.error('[ai.generate]', error instanceof Error ? error.message : 'Unknown provider error')
    },
  })

  return result.toUIMessageStreamResponse({
    onError: () => '生成失败，请稍后重试。具体原因请查看服务器日志。',
  })
}
