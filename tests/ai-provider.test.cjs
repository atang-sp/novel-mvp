const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')

test('OpenCode Go is pinned to DeepSeek V4.1 Flash across default and memory calls', async () => {
  const previousKey = process.env.OPENCODE_GO_API_KEY
  const previousModel = process.env.OPENCODE_GO_MODEL
  process.env.OPENCODE_GO_API_KEY = 'test-key'
  process.env.OPENCODE_GO_MODEL = 'kimi-k3'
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
      '@/lib/config-db': { getSystemConfig: async () => 'opencode' },
      '@/lib/ai-config': { aiModel, aiBaseURL },
    })
    assert.equal((await getAiModel()).modelName, aiModel)
    assert.equal(options.baseURL, aiBaseURL)
    assert.match(options.headers['x-opencode-session'], /^novel-mvp-[0-9a-f-]{36}$/)
    await assert.rejects(getAiModel({ modelName: 'kimi-k3' }), /restricted/)
    await assert.rejects(getAiModel({ modelName: 'glm-5.3-flash' }), /restricted/)
    const body = options.transformRequestBody({ model: aiModel })
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.equal(body.reasoning_effort, 'none')
    assert.throws(() => options.transformRequestBody({ model: 'mimo-v2.6-flash' }), /restricted/)
    assert.match(fs.readFileSync('src/app/api/internal/memory-jobs/route.ts', 'utf8'), /const provider = await getAiModel\(\)/)
  } finally {
    if (previousKey === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = previousKey
    if (previousModel === undefined) delete process.env.OPENCODE_GO_MODEL
    else process.env.OPENCODE_GO_MODEL = previousModel
  }
})
