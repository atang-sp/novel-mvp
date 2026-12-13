const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

function guardFixture({ minute = true, day = true, lease = true, failAt = null } = {}) {
  const calls = []
  const admin = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      if (failAt === name) return { data: null, error: { message: 'database unavailable' } }
      if (name === 'check_rate_limit') return { data: args.p_window_seconds === 60 ? minute : day, error: null }
      if (name === 'acquire_ai_request_lease') return { data: lease, error: null }
      return { data: true, error: null }
    },
  }
  const module = loadTS('src/lib/ai-request-guard.ts', { '@/lib/supabase-admin': { getSupabaseAdmin: () => admin } })
  return { ...module, calls }
}

test('evaluation and refine budgets are checked per endpoint and fail closed on RPC errors', async () => {
  const allowed = guardFixture()
  const accepted = await allowed.acquireAiRequestGuard('user-1', 'evaluate')
  assert.equal(accepted.ok, true)
  const scopes = allowed.calls.filter(call => call.name === 'check_rate_limit').map(call => call.args.p_scope)
  assert.deepEqual(scopes, ['ai:user:day', 'ai:global:day', 'evaluate:minute', 'evaluate:day'])
  assert.equal(allowed.calls.find(call => call.name === 'acquire_ai_request_lease').args.p_ttl_seconds, 240)
  await accepted.release()
  assert.ok(allowed.calls.some(call => call.name === 'release_ai_request_lease'))

  const limited = guardFixture({ day: false })
  const denied = await limited.acquireAiRequestGuard('user-1', 'refine')
  assert.deepEqual([denied.ok, denied.status, denied.error], [false, 429, 'RATE_LIMITED'])
  assert.equal(limited.calls.some(call => call.name === 'acquire_ai_request_lease'), false)

  const unavailable = guardFixture({ failAt: 'check_rate_limit' })
  const failedClosed = await unavailable.acquireAiRequestGuard('user-1', 'evaluate')
  assert.deepEqual([failedClosed.ok, failedClosed.status, failedClosed.error], [false, 503, 'AI_ACCESS_UNAVAILABLE'])
})

test('both AI endpoints share the database-backed two-request concurrency cap', async () => {
  const limited = guardFixture({ lease: false })
  const result = await limited.acquireAiRequestGuard('user-1', 'refine')
  assert.deepEqual([result.ok, result.status, result.error], [false, 429, 'AI_CONCURRENCY_LIMITED'])

  const unavailable = guardFixture({ failAt: 'acquire_ai_request_lease' })
  const failedClosed = await unavailable.acquireAiRequestGuard('user-1', 'evaluate')
  assert.deepEqual([failedClosed.ok, failedClosed.status], [false, 503])
})
