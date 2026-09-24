import 'server-only'

import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { getSystemConfig } from '@/lib/config-db'
import { aiBaseURL, aiModel } from '@/lib/ai-config'

export async function getAiModel() {
  const provider = (await getSystemConfig('ACTIVE_AI_PROVIDER')) || process.env.ACTIVE_AI_PROVIDER || 'opencode'
  if (provider === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    return { model: createGoogleGenerativeAI({ apiKey })('gemini-3.1-pro'), provider, modelName: 'gemini-3.1-pro' }
  }
  if (provider !== 'opencode') throw new Error('Unsupported AI provider')
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({
    name: 'opencode', apiKey, baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp/0.1.0', 'x-opencode-session': crypto.randomUUID() }, includeUsage: true,
    transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-')
      ? { ...body, thinking: { type: 'disabled' } } : body,
  })
  return { model: client(aiModel), provider, modelName: aiModel }
}
