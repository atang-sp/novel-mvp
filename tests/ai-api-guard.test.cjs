const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

function authClient() {
  return { auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) } }
}

test('evaluate and refine reject rate-limited requests before calling a model', async () => {
  let evaluateCalls = 0
  const evaluate = loadTS('src/app/api/evaluate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => authClient() },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({}) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: false, status: 429, error: 'RATE_LIMITED' }) },
    ai: { generateText: async () => { evaluateCalls++; return { text: '' } } },
  })
  const evaluateResponse = await evaluate.POST(new Request('http://localhost/api/evaluate', {
    method: 'POST', body: JSON.stringify({ text: 'This chapter is long enough to reach evaluation.' }),
  }))
  assert.equal(evaluateResponse.status, 429)
  assert.equal(evaluateCalls, 0)

  let refineCalls = 0
  const refine = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': { createClient: async () => authClient() },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({}) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: false, status: 503, error: 'RATE_LIMIT_UNAVAILABLE' }) },
    ai: { generateText: async () => { refineCalls++; return { text: '' } } },
  })
  const refineResponse = await refine.POST(new Request('http://localhost/api/refine', {
    method: 'POST', body: JSON.stringify({ originalText: 'This chapter is long enough to refine safely.', feedback: 'Fix the timeline.' }),
  }))
  assert.equal(refineResponse.status, 503)
  assert.equal(refineCalls, 0)
})
