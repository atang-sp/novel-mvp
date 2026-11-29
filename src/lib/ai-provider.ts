import 'server-only'

import type { LanguageModel } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { getSystemConfig } from '@/lib/config-db'
import { aiBaseURL, aiModel } from '@/lib/ai-config'

export async function getAiModel(options: { modelName?: string; reasoning?: 'off' | 'low' } = {}): Promise<{ model: LanguageModel; provider: string; modelName: string }> {
  const provider = (await getSystemConfig('ACTIVE_AI_PROVIDER')) || process.env.ACTIVE_AI_PROVIDER || 'opencode'
  if (provider === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { model: createGoogleGenerativeAI({ apiKey })('gemini-3.1-pro') as any, provider, modelName: 'gemini-3.1-pro' }
  }
  if (provider !== 'opencode') throw new Error('Unsupported AI provider')
  if (options.modelName && options.modelName !== aiModel) throw new Error(`OpenCode Go model is restricted to ${aiModel}`)
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({
    name: 'opencode', apiKey, baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp/0.1.0', 'x-opencode-session': `novel-mvp-${crypto.randomUUID()}` }, includeUsage: true,
    transformRequestBody: body => {
      if (body.model !== aiModel) throw new Error(`OpenCode Go model is restricted to ${aiModel}`)
      if (options.reasoning === 'low') {
        return { ...body, thinking: { type: 'enabled' }, reasoning_effort: 'low' }
      }
      return { ...body, thinking: { type: 'disabled' }, reasoning_effort: 'none' }
    },
  })
  const modelName = aiModel
  return { model: client(modelName), provider, modelName }
}
