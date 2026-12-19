const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'

test('error-classify redacts credentials and classifies provider, config, timeout, and safety errors', () => {
  const { classifyAiProviderError, extractErrorInfo, sanitizeErrorText } = loadTS('src/lib/error-classify.ts')

  const scrubbed = sanitizeErrorText('Bearer supersecret12345 sk-abcdefghij123456 postgres://user:pw@db.local:5432/app')
  assert.doesNotMatch(scrubbed, /supersecret12345|abcdefghij123456|user:pw/)
  assert.match(scrubbed, /Bearer \[REDACTED\]/)

  assert.equal(classifyAiProviderError(Object.assign(new Error('rate'), { statusCode: 429 })).code, 'PROVIDER_RATE_LIMITED')
  assert.equal(classifyAiProviderError(Object.assign(new Error('unauthorized'), { statusCode: 401 })).code, 'PROVIDER_AUTH_FAILED')
  assert.equal(classifyAiProviderError(Object.assign(new Error('forbidden'), { statusCode: 403 })).code, 'PROVIDER_AUTH_FAILED')
  assert.equal(classifyAiProviderError(Object.assign(new Error('bad input'), { statusCode: 400 })).code, 'PROVIDER_BAD_REQUEST')
  assert.equal(classifyAiProviderError(Object.assign(new Error('upstream down'), { statusCode: 503 })).code, 'PROVIDER_UNAVAILABLE')
  assert.equal(classifyAiProviderError(Object.assign(new Error('aborted'), { name: 'TimeoutError' })).code, 'GENERATION_TIMEOUT')
  assert.equal(classifyAiProviderError(new Error('Content safety filter blocked output')).code, 'GENERATION_CONTENT_FILTERED')
  const cfgErr = new Error('Missing AI key')
  cfgErr.name = 'ServerConfigurationError'
  assert.equal(classifyAiProviderError(cfgErr).code, 'AI_NOT_CONFIGURED')

  const info = extractErrorInfo({ code: '23505', message: 'duplicate key Bearer topsecret999', hint: 'check constraint' })
  assert.equal(info.dbCode, '23505')
  assert.doesNotMatch(info.message, /topsecret999/)
})

test('logAppError persists sanitized rows safely and never throws when persistence fails', async () => {
  const inserted = []
  const { logAppError } = loadTS('src/lib/app-error-log.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        from(table) {
          assert.equal(table, 'app_error_logs')
          return {
            insert(row) {
              inserted.push(row)
              return { abortSignal: async () => ({ error: null }) }
            },
          }
        },
      }),
    },
  })

  await logAppError({
    requestId,
    source: 'unit_test',
    route: '/api/test',
    errorCode: 'TEST_FAILURE',
    httpStatus: 503,
    userId: 'not-a-uuid',
    storyId,
    provider: 'opencode',
    error: Object.assign(new Error('Boom Bearer token12345'), { statusCode: 502 }),
    details: { extra: 42 },
  })

  assert.equal(inserted.length, 1)
  assert.equal(inserted[0].request_id, requestId)
  assert.equal(inserted[0].user_id, null)
  assert.equal(inserted[0].story_id, storyId)
  assert.equal(inserted[0].upstream_status, 502)
  assert.doesNotMatch(inserted[0].message, /token12345/)
  assert.equal(inserted[0].details.extra, 42)

  // Missing DB or throwing admin must not propagate errors to callers
  const broken = loadTS('src/lib/app-error-log.ts', {
    '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('DB down') } },
  })
  await assert.doesNotReject(() => broken.logAppError({ source: 's', route: 'r', errorCode: 'E', message: 'm' }))
})

test('client-errors route enforces same-origin JSON, rate limits, and persists reported errors', async () => {
  const inserted = []
  let allowed = true
  const route = loadTS('src/app/api/client-errors/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: userId } } }) } }) },
    '@/lib/request-security': { keyedHash: v => `hash:${v}`, requestIp: () => '127.0.0.1' },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: async () => ({ data: allowed, error: null }),
        from: () => ({ insert: row => { inserted.push(row); return Promise.resolve({ error: null }) } }),
      }),
    },
  })

  const badOrigin = await route.POST(new Request('https://app.example/api/client-errors', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'ui', errorCode: 'ERR' }),
  }))
  assert.equal(badOrigin.status, 403)

  const invalidBody = await route.POST(new Request('https://app.example/api/client-errors', {
    method: 'POST',
    headers: { Origin: 'https://app.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '' }),
  }))
  assert.equal(invalidBody.status, 400)

  const ok = await route.POST(new Request('https://app.example/api/client-errors', {
    method: 'POST',
    headers: { Origin: 'https://app.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, source: 'gacha_option', errorCode: 'PROVIDER_RATE_LIMITED', storyId, httpStatus: 503 }),
  }))
  assert.equal(ok.status, 202)
  assert.equal(ok.headers.get('X-Request-Id'), requestId)
  assert.equal((await ok.json()).ok, true)
  assert.equal(inserted.length, 1)
  assert.equal(inserted[0].source, 'client:gacha_option')
  assert.equal(inserted[0].error_code, 'PROVIDER_RATE_LIMITED')

  allowed = false
  const limited = await route.POST(new Request('https://app.example/api/client-errors', {
    method: 'POST',
    headers: { Origin: 'https://app.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'ui', errorCode: 'ERR' }),
  }))
  assert.equal(limited.status, 429)
})

test('generate and stage routes settle credits and log error if post-claim setup crashes', async () => {
  const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')
  const state = defaultSerialState('前章结尾', '设定')
  state.chapterPlans.push({ chapter: 1, objective: '推进', beats: ['第一步', '第二步'], requiredPayoffs: [] })

  for (const [routePath, body] of [
    ['src/app/api/generate/route.ts', { requestId, storyId, instruction: '继续', length: 'short', sequence: 1 }],
    ['src/app/api/generate/stage/route.ts', { requestId, storyId, draftId: requestId, stage: 1, context: '', partial: '', instruction: '继续', length: 'short' }],
  ]) {
    const rpcCalls = []
    const logged = []
    const client = {
      auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
      from: table => {
        const storyRow = { id: storyId, premise: '设定', settings: { serialState: state }, last_memory_sequence: 0, chapter_visibility_revision: 0 }
        const q = {
          select: () => q,
          eq: () => q,
          lt: () => q,
          lte: () => q,
          gte: () => q,
          order: () => q,
          limit: () => q,
          single: async () => ({ data: table === 'stories' ? storyRow : null, error: null }),
          maybeSingle: async () => ({ data: table === 'stories' ? storyRow : null, error: null }),
          then: r => r({ data: table === 'stories' ? [storyRow] : [], error: null }),
        }
        return q
      },
      rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
    }
    const admin = {
      rpc: (name, args) => {
        rpcCalls.push({ name, args })
        const data = name === 'reserve_cancellable_generation' ? 'claimed'
          : name === 'settle_cancellable_generation' ? { ledgerStatus: 'refunded' }
          : true
        const result = Promise.resolve({ data, error: null })
        return Object.assign(result, { abortSignal: () => result })
      },
      from: () => ({ insert: row => { logged.push(row); return Promise.resolve({ error: null }) } }),
    }
    const route = loadTS(routePath, {
      '@/utils/supabase/server': { createClient: async () => client },
      '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
      '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test' }) },
      '@/lib/chapter-planning': { checkChapterPlanLimit: async () => ({ ok: true, status: 200 }), ensureChapterPlan: async () => ({ ok: true, state }) },
      '@/lib/prompts': {
        getPromptProvider: () => { throw new Error('unexpected prompt builder crash') },
      },
    })

    const res = await route.POST(new Request('http://localhost/api/test', { method: 'POST', body: JSON.stringify(body) }))
    assert.equal(res.headers.get('X-Request-Id'), requestId)
    if (routePath === 'src/app/api/generate/route.ts') {
      assert.equal(res.status, 200)
      assert.match(await res.text(), /GENERATION_SETUP_FAILED/)
    } else {
      assert.equal(res.status, 500)
      const payload = await res.json()
      assert.equal(payload.error, 'GENERATION_SETUP_FAILED')
      assert.equal(payload.requestId, requestId)
    }

    const settle = rpcCalls.find(call => call.name === 'settle_cancellable_generation')
    assert.ok(settle, `${routePath} must settle generation after post-claim crash`)
    assert.equal(settle.args.p_error_code, 'GENERATION_SETUP_FAILED')
    assert.ok(logged.some(entry => entry.error_code === 'GENERATION_SETUP_FAILED'))
  }
})

test('ensureChapterPlan repairs fenced/trailing-comma JSON and retries malformed output once', async () => {
  const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')
  const state = defaultSerialState('前章', '设定')
  const admin = {
    rpc: async (_name, args) => ({
      data: [{ status: 'stored', serial_state: { ...state, chapterPlans: [...state.chapterPlans, args.p_plan] } }],
      error: null,
    }),
  }

  // Case 1: fenced JSON with trailing comma repairs without a second AI call
  let calls = 0
  const mod1 = loadTS('src/lib/chapter-planning.ts', {
    ai: { generateText: async () => { calls++; return { text: '```json\n{"objective":"完成交接测试计划","beats":["查看账本","核对签名",],"requiredPayoffs":[],}\n```' } } },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test' }) },
  })
  const repaired = await mod1.ensureChapterPlan({ admin, storyId, userId, sequence: 6, premise: '审计', settings: { serialState: state } })
  assert.equal(repaired.ok, true)
  assert.equal(calls, 1)

  // Case 2: unparseable first output recovers on targeted JSON repair retry
  let retryCalls = 0
  const mod2 = loadTS('src/lib/chapter-planning.ts', {
    ai: {
      generateText: async () => {
        retryCalls++
        if (retryCalls === 1) return { text: 'not valid json at all' }
        return { text: JSON.stringify({ objective: '重试恢复测试计划', beats: ['第一拍', '第二拍'], requiredPayoffs: [] }) }
      },
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test' }) },
  })
  const retried = await mod2.ensureChapterPlan({ admin, storyId, userId, sequence: 6, premise: '审计', settings: { serialState: state } })
  assert.equal(retried.ok, true)
  assert.equal(retryCalls, 2)
})

test('memory GET reports failureCategory/errorSummary when last_error exists and gacha start returns JSON errors with logs', async () => {
  const jobs = [{ sequence: 1, status: 'failed', last_error: 'Continuity blocked: POV_SWITCH Bearer secret_key_999' }]
  const makeClient = () => ({
    auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
    rpc: async name => { assert.equal(name, 'check_rate_limit'); return { data: true } },
    from(table) {
      const q = {
        select: () => q, eq: () => q, gte: () => q, order: () => q, limit: () => q,
        then: r => r({ data: jobs }),
        maybeSingle: async () => ({ data: table === 'stories' ? { last_memory_sequence: 0 } : { id: 'seg-1' } }),
      }
      return q
    },
  })
  const memoryRoute = loadTS('src/app/api/memory/route.ts', {
    '@/utils/supabase/server': { createClient: async () => makeClient() },
  })
  const memRes = await memoryRoute.GET(new Request(`http://localhost/api/memory?storyId=${storyId}&sequence=2`))
  assert.equal(memRes.status, 200)
  const memJson = await memRes.json()
  assert.equal(memJson.status, 'failed')
  assert.equal(memJson.failureCategory, 'conflict')
  assert.match(memJson.errorSummary, /POV_SWITCH/)
  assert.doesNotMatch(memJson.errorSummary, /secret_key_999/)

  const logged = []
  const gachaRoute = loadTS('src/app/api/gacha/start/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
        rpc: async name => {
          assert.equal(name, 'reserve_gacha_round')
          return { data: null, error: { message: 'insufficient credits' } }
        },
      }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: async name => {
          if (name === 'check_rate_limit' || name === 'ai_account_activated' || name === 'ai_terms_accepted') {
            return { data: true }
          }
          throw new Error(`unexpected rpc ${name}`)
        },
        from: () => ({ insert: row => { logged.push(row); return Promise.resolve({ error: null }) } }),
      }),
    },
  })
  const batchId = '00000000-0000-4000-8000-000000000010'
  const gachaRes = await gachaRoute.POST(new Request('http://localhost/api/gacha/start', {
    method: 'POST',
    body: JSON.stringify({
      storyId,
      batchId,
      onDemand: true,
      requests: {
        psychology: '00000000-0000-4000-8000-000000000011',
        action: '00000000-0000-4000-8000-000000000012',
        plot: '00000000-0000-4000-8000-000000000013',
      },
    }),
  }))
  assert.equal(gachaRes.status, 402)
  const gachaJson = await gachaRes.json()
  assert.equal(gachaJson.error, 'INSUFFICIENT_CREDITS')
  assert.ok(gachaJson.requestId)
  assert.equal(gachaRes.headers.get('X-Request-Id'), gachaJson.requestId)
  assert.equal(logged.length, 1)
  assert.equal(logged[0].error_code, 'INSUFFICIENT_CREDITS')
})

test('expected preflight cancellation is informational and does not feed error alerts', async t => {
  const info = t.mock.method(console, 'info', () => {})
  let writes = 0
  const { logAppError } = loadTS('src/lib/app-error-log.ts', {
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ from: () => ({ insert() { writes++ } }) }) },
  })
  await logAppError({ requestId, source: 'generate_preflight', route: '/api/generate', httpStatus: 409, errorCode: 'GENERATION_CANCELLED' })
  assert.equal(writes, 0)
  assert.equal(info.mock.calls[0].arguments[1].requestId, requestId)
})

test('logAppError omits details.stack when includeStack is false while retaining metadata', async () => {
  const inserted = []
  const { logAppError } = loadTS('src/lib/app-error-log.ts', {
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        from: () => ({
          insert(row) {
            inserted.push(row)
            return { abortSignal: async () => ({ error: null }) }
          },
        }),
      }),
    },
  })

  const err = Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials', status: 400 })
  err.name = 'AuthApiError'

  await logAppError({
    source: 'auth_login',
    route: 'actions/login',
    level: 'warn',
    errorCode: 'invalid_credentials',
    httpStatus: 400,
    error: err,
    includeStack: false,
    details: { ipHash: 'a1b2c3d4e5f6', emailHash: '0123456789ab' },
  })

  assert.equal(inserted.length, 1)
  assert.equal(inserted[0].message, 'Invalid login credentials')
  assert.equal(inserted[0].details.errorName, 'AuthApiError')
  assert.equal(inserted[0].details.dbCode, 'invalid_credentials')
  assert.equal(inserted[0].details.ipHash, 'a1b2c3d4e5f6')
  assert.equal(inserted[0].details.emailHash, '0123456789ab')
  assert.equal('stack' in inserted[0].details, false)

  await logAppError({
    source: 'auth_login',
    route: 'actions/login',
    level: 'warn',
    errorCode: 'unexpected_error',
    httpStatus: 500,
    error: new Error('Unexpected auth failure'),
  })

  assert.equal(inserted.length, 2)
  assert.equal(typeof inserted[1].details.stack, 'string')
  assert.ok(inserted[1].details.stack.length > 0)
})

test('login action omits stack and adds correlation hashes on expected auth failures only', async () => {
  const logged = []
  const redirects = []
  const secretEmail = 'sensitive-user@example.com'
  const ipDigest = 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890'
  let authError = null

  const { login } = loadTS('src/app/[locale]/login/actions.ts', {
    'next/cache': { revalidatePath: () => {} },
    'next/navigation': {
      redirect(url) {
        redirects.push(url)
        throw new Error(`NEXT_REDIRECT:${url}`)
      },
    },
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: {
          signInWithPassword: async () => ({ error: authError }),
        },
      }),
    },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: async () => ({ data: true, error: null }),
      }),
    },
    '@/lib/request-security': { safeInternalPath: p => p || '/stories' },
    '@/lib/feature-flags': { emailSignupEnabled: () => true },
    '@/lib/request-origin': {
      clientAddressHash: async () => ipDigest,
      requestOrigin: async () => 'https://example.com',
    },
    'next-intl/server': {
      getTranslations: async () => key => key,
    },
    '@/lib/app-error-log': {
      logAppError: async entry => { logged.push(entry) },
    },
  })

  const makeFormData = () => {
    const fd = new FormData()
    fd.set('locale', 'zh')
    fd.set('email', secretEmail)
    fd.set('password', 'wrong-pass')
    fd.set('next', '/stories')
    return fd
  }

  authError = Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials', status: 400 })
  await assert.rejects(() => login(makeFormData()), /NEXT_REDIRECT:/)
  assert.equal(logged.length, 1)
  assert.equal(logged[0].source, 'auth_login')
  assert.equal(logged[0].includeStack, false)
  assert.match(logged[0].details.ipHash, /^[0-9a-f]{12}$/)
  assert.match(logged[0].details.emailHash, /^[0-9a-f]{12}$/)
  assert.equal(logged[0].details.ipHash, ipDigest.slice(0, 12))
  assert.ok(!JSON.stringify(logged[0]).includes(secretEmail))

  authError = Object.assign(new Error('Database connection failed'), { code: 'unexpected_failure', status: 500 })
  await assert.rejects(() => login(makeFormData()), /NEXT_REDIRECT:/)
  assert.equal(logged.length, 2)
  assert.equal(logged[1].includeStack, true)
  assert.match(logged[1].details.ipHash, /^[0-9a-f]{12}$/)
  assert.match(logged[1].details.emailHash, /^[0-9a-f]{12}$/)
})
