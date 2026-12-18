import 'server-only'

import type { LanguageModel } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { getSystemConfig } from '@/lib/config-db'
import { aiBaseURL, aiModel } from '@/lib/ai-config'

export type AiModelPurpose = 'generate' | 'judge' | 'summarize'

const purposeConfigKeys: Record<AiModelPurpose, string> = {
  generate: 'AI_MODEL_GENERATE',
  judge: 'AI_MODEL_JUDGE',
  summarize: 'AI_MODEL_SUMMARIZE',
}

export async function getAiModel(options: { modelName?: string; reasoning?: 'off' | 'low'; purpose?: AiModelPurpose } = {},
  onHttp?: (ms: number, status: number) => void): Promise<{ model: LanguageModel; provider: string; modelName: string; readonly attempts: number }> {
  let attempts = 0
  const countedFetch: typeof fetch = (input, init) => {
    attempts++
    const started = performance.now()
    return fetch(input, init).then(response => {
      onHttp?.(Math.round(performance.now() - started), response.status)
      return response
    }, error => {
      onHttp?.(Math.round(performance.now() - started), 0)
      throw error
    })
  }
  const [configuredProvider, purposeModel] = await Promise.all([
    getSystemConfig('ACTIVE_AI_PROVIDER'),
    options.purpose ? getSystemConfig(purposeConfigKeys[options.purpose]) : null,
  ])
  const provider = configuredProvider || process.env.ACTIVE_AI_PROVIDER || 'opencode'
  if (provider === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    const modelName = options.modelName || purposeModel || 'gemini-3.1-pro'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { model: createGoogleGenerativeAI({ apiKey, fetch: countedFetch })(modelName) as any, provider, modelName, get attempts() { return attempts } }
  }
  if (provider !== 'opencode') throw new Error('Unsupported AI provider')
  if (options.modelName && options.modelName !== aiModel) throw new Error(`OpenCode Go model is restricted to ${aiModel}`)
  if (purposeModel && purposeModel !== aiModel) {
    console.warn('[ai.model.fallback]', { provider, requestedModel: purposeModel, modelName: aiModel, purpose: options.purpose ?? null })
  }
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({
    name: 'opencode', apiKey, fetch: countedFetch, baseURL: aiBaseURL,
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
  return { model: client(modelName), provider, modelName, get attempts() { return attempts } }
}
