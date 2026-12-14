const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')

test('OpenCode Go is pinned to DeepSeek V4.1 Flash across default and memory calls', async () => {
  const previousKey = process.env.OPENCODE_GO_API_KEY
  const previousModel = process.env.OPENCODE_GO_MODEL
  process.env.OPENCODE_GO_API_KEY = 'test-key'
  process.env.OPENCODE_GO_MODEL = 'kimi-k3'
  const config = { ACTIVE_AI_PROVIDER: 'opencode' }
  const warnings = []
  const originalWarn = console.warn
  console.warn = (...args) => warnings.push(args)
  let options
  try {
    const { aiModel, aiBaseURL } = loadTS('src/lib/ai-config.ts')
    assert.equal(aiModel, 'deepseek-v4.1-flash')
    assert.equal(aiBaseURL, 'https://opencode.ai/zen/go/v1')
    const { getAiModel } = loadTS('src/lib/ai-provider.ts', {
      'server-only': {},
      '@ai-sdk/google': { createGoogleGenerativeAI: () => () => ({}) },
      '@ai-sdk/openai-compatible': { createOpenAICompatible: input => {
        options = input
        return modelName => ({ modelName })
      } },
      '@/lib/config-db': { getSystemConfig: async key => config[key] ?? null },
      '@/lib/ai-config': { aiModel, aiBaseURL },
    })
    const first = await getAiModel()
    assert.equal(first.modelName, aiModel)
    await options.fetch('data:text/plain,first')
    await options.fetch('data:text/plain,retry')
    assert.equal(first.attempts, 2)
    assert.equal((await getAiModel()).attempts, 0)
    assert.equal(options.baseURL, aiBaseURL)
    assert.match(options.headers['x-opencode-session'], /^novel-mvp-[0-9a-f-]{36}$/)
    await assert.rejects(getAiModel({ modelName: 'kimi-k3' }), /restricted/)
    await assert.rejects(getAiModel({ modelName: 'glm-5.3-flash' }), /restricted/)

    config.AI_MODEL_GENERATE = 'kimi-k3'
    assert.equal((await getAiModel({ purpose: 'generate' })).modelName, aiModel)
    assert.ok(warnings.some(([tag, details]) => tag === '[ai.model.fallback]' &&
      details.requestedModel === 'kimi-k3' && details.purpose === 'generate'),
    'purpose models must fall back with a warning instead of throwing')

    const body = options.transformRequestBody({ model: aiModel })
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.equal(body.reasoning_effort, 'none')
    assert.throws(() => options.transformRequestBody({ model: 'mimo-v2.6-flash' }), /restricted/)
    assert.match(fs.readFileSync('src/app/api/internal/memory-jobs/route.ts', 'utf8'), /getAiModel\(\{ purpose: 'summarize' \}\)/)
  } finally {
    console.warn = originalWarn
    if (previousKey === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = previousKey
    if (previousModel === undefined) delete process.env.OPENCODE_GO_MODEL
    else process.env.OPENCODE_GO_MODEL = previousModel
  }
})

test('Google provider resolves the configured model for each purpose', async () => {
  const previousKey = process.env.GOOGLE_AI_API_KEY
  process.env.GOOGLE_AI_API_KEY = 'google-test-key'
  const config = { ACTIVE_AI_PROVIDER: 'google' }
  const requested = []
  try {
    const { getAiModel } = loadTS('src/lib/ai-provider.ts', {
      'server-only': {},
      '@ai-sdk/google': { createGoogleGenerativeAI: () => modelName => {
        requested.push(modelName)
        return { modelName }
      } },
      '@ai-sdk/openai-compatible': { createOpenAICompatible: () => () => ({}) },
      '@/lib/config-db': { getSystemConfig: async key => config[key] ?? null },
      '@/lib/ai-config': { aiModel: 'deepseek-v4.1-flash', aiBaseURL: 'https://opencode.ai/zen/go/v1' },
    })
    assert.equal((await getAiModel({ purpose: 'generate' })).modelName, 'gemini-3.1-pro')
    config.AI_MODEL_JUDGE = 'gemini-3.1-flash'
    assert.equal((await getAiModel({ purpose: 'judge' })).modelName, 'gemini-3.1-flash')
    assert.deepEqual(requested, ['gemini-3.1-pro', 'gemini-3.1-flash'])
  } finally {
    if (previousKey === undefined) delete process.env.GOOGLE_AI_API_KEY
    else process.env.GOOGLE_AI_API_KEY = previousKey
  }
})
