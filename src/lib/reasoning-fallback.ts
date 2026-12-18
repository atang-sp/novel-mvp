import { getAiModel } from '@/lib/ai-provider'

type Provider = Awaited<ReturnType<typeof getAiModel>>
type Part = { type: string; text?: string; finishReason?: string; totalUsage?: unknown }

// Keep both attempts inside the caller's existing stream, deadline, slot and settlement.
export function reasoningFallback<T extends Part>(options: {
  timing?: import('./generation-timing').GenerationTiming
  provider: Provider
  reasoning: 'low' | 'off'
  requestId: string
  deadlineAt: number
  beforeModel: () => Promise<void>
  open: (model: Provider['model'], retries: number) => AsyncIterable<T>
}) {
  function observed(provider: Provider, reasoning: string, retries: number) {
    const timer = options.timing?.round(reasoning)
    const source = options.open(provider.model, retries)
    return (async function* () {
      let outcome = 'interrupted'
      try {
        for await (const part of source) {
          if (part.type === 'text-delta' && part.text?.trim()) timer?.delta()
          if (part.type === 'finish') {
            outcome = part.finishReason ?? 'unknown'
            timer?.end(outcome)
          }
          if (part.type === 'error' || part.type === 'abort') outcome = part.type
          yield part
        }
      } finally { timer?.end(outcome) }
    })()
  }
  const initial = observed(options.provider, options.reasoning, 1)
  let retried = false
  let firstUsage: unknown
  const enoughTime = () => options.deadlineAt - Date.now() >= 90_000
  async function* stream() {
    let emittedText = false
    for await (const part of initial) {
      if (part.type === 'text-delta' && part.text?.trim()) emittedText = true
      if (part.type === 'finish' && part.finishReason === 'length' && !emittedText &&
          options.provider.provider === 'opencode' && options.reasoning === 'low' && enoughTime()) {
        firstUsage = part.totalUsage
        await options.beforeModel()
        const fallback = await getAiModel({ purpose: 'generate', reasoning: 'off' }, options.timing?.http('fallback'))
        await options.beforeModel()
        if (fallback.provider === options.provider.provider && fallback.modelName === options.provider.modelName && enoughTime()) {
          retried = true
          console.info('[generation.reasoning-fallback]', { requestId: options.requestId, firstUsage })
          yield* observed(fallback, 'off', 0)
          return
        }
        firstUsage = undefined
      }
      yield part
    }
  }
  return {
    fullStream: stream(),
    get retried() { return retried },
    get details() { return retried ? { reasoning: 'off', firstAttempt: { reasoning: 'low', finishReason: 'length', usage: firstUsage } } : {} },
    usage: (last: unknown) => mergeGenerationUsage(firstUsage, last),
  }
}

export function mergeGenerationUsage(primary: unknown, secondary: unknown): unknown {
  if (!secondary || typeof secondary !== 'object') return primary
  if (!primary || typeof primary !== 'object') return secondary
  const readNum = (obj: Record<string, unknown>, ...keys: string[]) => {
    for (const k of keys) {
      const v = obj[k]
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v
    }
    return undefined
  }
  const p = primary as Record<string, unknown>
  const s = secondary as Record<string, unknown>
  const pIn = readNum(p, 'inputTokens', 'promptTokens')
  const sIn = readNum(s, 'inputTokens', 'promptTokens')
  const pOut = readNum(p, 'outputTokens', 'completionTokens')
  const sOut = readNum(s, 'outputTokens', 'completionTokens')
  const pDetails = p.inputTokenDetails && typeof p.inputTokenDetails === 'object' ? p.inputTokenDetails as Record<string, unknown> : undefined
  const sDetails = s.inputTokenDetails && typeof s.inputTokenDetails === 'object' ? s.inputTokenDetails as Record<string, unknown> : undefined
  const pCached = (pDetails ? readNum(pDetails, 'cacheReadTokens') : undefined) ?? readNum(p, 'cachedInputTokens')
  const sCached = (sDetails ? readNum(sDetails, 'cacheReadTokens') : undefined) ?? readNum(s, 'cachedInputTokens')
  return {
    ...p,
    ...(pIn !== undefined || sIn !== undefined ? { inputTokens: (pIn ?? 0) + (sIn ?? 0) } : {}),
    ...(pOut !== undefined || sOut !== undefined ? { outputTokens: (pOut ?? 0) + (sOut ?? 0) } : {}),
    ...(pCached !== undefined || sCached !== undefined ? { inputTokenDetails: { ...(pDetails ?? {}), cacheReadTokens: (pCached ?? 0) + (sCached ?? 0) } } : {}),
  }
}
