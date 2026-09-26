const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

test('memory model override disables hidden reasoning without changing the default model', async () => {
  const previousKey = process.env.OPENCODE_GO_API_KEY
  process.env.OPENCODE_GO_API_KEY = 'test-key'
  let options
  try {
    const { getAiModel } = loadTS('src/lib/ai-provider.ts', {
      'server-only': {},
      '@ai-sdk/google': { createGoogleGenerativeAI: () => () => ({}) },
      '@ai-sdk/openai-compatible': { createOpenAICompatible: input => {
        options = input
        return modelName => ({ modelName })
      } },
      '@/lib/config-db': { getSystemConfig: async () => 'opencode' },
      '@/lib/ai-config': { aiBaseURL: 'https://example.invalid/v1', aiModel: 'deepseek-v4-flash' },
    })
    assert.equal((await getAiModel()).modelName, 'deepseek-v4-flash')
    assert.equal((await getAiModel({ modelName: 'kimi-k3' })).modelName, 'kimi-k3')
    assert.deepEqual(options.transformRequestBody({ model: 'deepseek-v4-flash' }).thinking, { type: 'disabled' })
    assert.equal(options.transformRequestBody({ model: 'deepseek-v4-flash' }).reasoning_effort, 'none')
    assert.equal(options.transformRequestBody({ model: 'kimi-k3' }).reasoning_effort, 'none')
  } finally {
    if (previousKey === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = previousKey
  }
})
