const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

function accessFixture({ activated = true, terms = true, userDay = true, globalDay = true, failAt = null, tokenUsage = 0 } = {}) {
  const calls = []
  const admin = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      if (failAt === name) return { data: null, error: { message: 'database unavailable' } }
      if (name === 'ai_account_activated') return { data: activated, error: null }
      if (name === 'ai_terms_accepted') return { data: terms, error: null }
      if (name === 'ai_token_usage_since') return { data: tokenUsage, error: null }
      if (name === 'check_rate_limit') {
        return { data: args.p_scope === 'ai:user:day' ? userDay : globalDay, error: null }
      }
      return { data: true, error: null }
    },
  }
  const module = loadTS('src/lib/ai-access.ts', { '@/lib/supabase-admin': { getSupabaseAdmin: () => admin } })
  return { ...module, calls }
}

test('AI access requires activation and accepted terms', async () => {
  const allowed = accessFixture()
  assert.deepEqual(await allowed.checkAiAccess('user-1', 'generate'), { ok: true })
  assert.ok(allowed.calls.some(call => call.name === 'ai_terms_accepted' && call.args.p_terms_version === '2026-09-21'))

  const unactivated = accessFixture({ activated: false })
  assert.deepEqual(await unactivated.checkAiAccess('user-1', 'generate'), {
    ok: false, status: 403, error: 'INVITE_REQUIRED',
  })

  const noTerms = accessFixture({ terms: false })
  assert.deepEqual(await noTerms.checkAiAccess('user-1', 'generate'), {
    ok: false, status: 403, error: 'TERMS_ACCEPTANCE_REQUIRED',
  })
})

test('AI access enforces aggregate per-user and global daily caps', async () => {
  const userLimited = accessFixture({ userDay: false })
  assert.deepEqual(await userLimited.checkAiAccess('user-1', 'refine'), {
    ok: false, status: 429, error: 'RATE_LIMITED',
  })

  const globalLimited = accessFixture({ globalDay: false })
  assert.deepEqual(await globalLimited.checkAiAccess('user-1', 'evaluate'), {
    ok: false, status: 429, error: 'RATE_LIMITED',
  })
})

test('AI access fails closed when the database check is unavailable', async () => {
  const unavailable = accessFixture({ failAt: 'ai_account_activated' })
  assert.deepEqual(await unavailable.checkAiAccess('user-1', 'generate'), {
    ok: false, status: 503, error: 'AI_ACCESS_UNAVAILABLE', stage: 'activation',
  })
})

test('an optional global token fuse stops spend before the next call', async () => {
  const previous = process.env.AI_GLOBAL_DAILY_TOKEN_BUDGET
  try {
    process.env.AI_GLOBAL_DAILY_TOKEN_BUDGET = '1000'
    const exhausted = accessFixture({ tokenUsage: 1000 })
    assert.deepEqual(await exhausted.checkAiAccess('user-1', 'generate'), {
      ok: false, status: 503, error: 'AI_BUDGET_EXHAUSTED',
    })

    const within = accessFixture({ tokenUsage: 999 })
    assert.deepEqual(await within.checkAiAccess('user-1', 'generate'), { ok: true })
  } finally {
    if (previous === undefined) delete process.env.AI_GLOBAL_DAILY_TOKEN_BUDGET
    else process.env.AI_GLOBAL_DAILY_TOKEN_BUDGET = previous
  }
})

test('generation preflight logs a matching correlation ID without exposing session details', async () => {
  const events = []
  let persisted = false
  const { unassociatedGenerationRejection } = loadTS('src/lib/generation-diagnostics.ts', {
    '@/lib/supabase-admin': {},
    '@/lib/app-error-log': { logAppError: async event => {
      events.push(event)
      await new Promise(resolve => setImmediate(resolve))
      persisted = true
    } },
  })
  const response = await unassociatedGenerationRejection(undefined, 'UNAUTHORIZED', 401, { accessStage: 'session_missing' })
  assert.equal(persisted, true, 'response must wait for the bounded log write')
  assert.match(events[0].requestId, /^[0-9a-f-]{36}$/)
  assert.equal(events[0].details.accessStage, 'session_missing')
  assert.equal(response.headers.get('X-Request-Id'), events[0].requestId)
  assert.deepEqual(await response.json(), { requestId: events[0].requestId, error: 'UNAUTHORIZED' })
})
