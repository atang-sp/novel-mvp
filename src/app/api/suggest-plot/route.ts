import { generateObject } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { getSystemConfig } from '@/lib/config-db'
import { createClient } from '@/utils/supabase/server'
import { aiBaseURL, aiModel } from '@/lib/ai-config'
import { z } from 'zod'

export const runtime = 'nodejs'
export const maxDuration = 30



export async function POST(req: Request) {
  const supabase = createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return new Response('请先登录。', { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body.text !== 'string') {
    return new Response('缺少文本上下文。', { status: 400 })
  }

  const activeProvider = (await getSystemConfig('ACTIVE_AI_PROVIDER')) || process.env.ACTIVE_AI_PROVIDER || 'opencode'
  const opencodeKey = (await getSystemConfig('OPENCODE_GO_API_KEY')) || process.env.OPENCODE_GO_API_KEY || ''
  const googleKey = (await getSystemConfig('GOOGLE_AI_API_KEY')) || process.env.GOOGLE_AI_API_KEY || ''

  let activeModel;
  if (activeProvider === 'google') {
    if (!googleKey) return new Response('剧情顾问服务暂未就绪，请稍后重试或前往窈歌家园论坛（https://atang-sp.run.place）反馈。', { status: 503 })
    const google = createGoogleGenerativeAI({ apiKey: googleKey })
    activeModel = google('gemini-3.1-pro')
  } else {
    if (!opencodeKey) return new Response('剧情顾问服务暂未就绪，请稍后重试或前往窈歌家园论坛（https://atang-sp.run.place）反馈。', { status: 503 })
    const opencodeGo = createOpenAICompatible({
      name: 'opencode',
      apiKey: opencodeKey,
      baseURL: aiBaseURL,
      headers: { 'User-Agent': 'novel-mvp/0.1.0' },
    })
    activeModel = opencodeGo(aiModel)
  }

  const prompt = `根据以下小说前文，提供 3 个极简短的、不同方向的下一步剧情发展提示，供作者点击后作为下一步创作的指引。
要求：每个提示不超过15个字。以数组形式返回。
前文：
${body.text.slice(-3000)}
`

  try {
    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: activeModel as any,
      schema: z.object({
        suggestions: z.array(z.string()).length(3)
      }),
      prompt,
    })

    return Response.json(object.suggestions)
  } catch (err) {
    console.error('[ai.suggest-plot.error]', err)
    return Response.json([]) // 失败时不阻塞，返回空
  }
}
