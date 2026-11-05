const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')
const storyId = '00000000-0000-4000-8000-000000000001'
const segmentId = '00000000-0000-4000-8000-000000000002'

test('mobile authentication errors distinguish credentials, confirmation, rate limits, and connectivity', () => {
  const { authErrorKey } = loadTS('mobile/src/lib/auth-error.ts')
  assert.equal(authErrorKey({ code: 'invalid_credentials', status: 400 }), 'authInvalidCredentials')
  assert.equal(authErrorKey({ code: 'email_not_confirmed', status: 400 }), 'authEmailNotConfirmed')
  assert.equal(authErrorKey({ status: 429 }), 'authRateLimit')
  assert.equal(authErrorKey({ name: 'AuthRetryableFetchError', status: 0 }), 'authNetworkError')
  assert.equal(authErrorKey({ status: 400 }), 'authFailed')
})

test('native bearer auth validates the JWT with Supabase and applies it to RLS queries', async () => {
  const previousFetch = global.fetch
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const requests = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://native-contract.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon'
  global.fetch = async (url, options) => {
    requests.push({ url: String(url), authorization: new Headers(options.headers).get('authorization') })
    return new Response(JSON.stringify(String(url).includes('/auth/') ? { id: storyId, aud: 'authenticated', email: 'fixture@example.invalid' } : [{ id: storyId }]), { headers: { 'Content-Type': 'application/json' } })
  }
  try {
    const { createClient } = loadTS('src/utils/supabase/server.ts', {
      'next/headers': { headers: async () => new Headers({ Authorization: 'Bearer native-fixture-jwt' }), cookies: async () => { throw new Error('Bearer must not read cookies') } },
    })
    const client = await createClient()
    const auth = await client.auth.getUser()
    assert.equal(auth.error, null)
    assert.equal(auth.data.user.id, storyId)
    await client.from('stories').select('id')
    assert.equal(requests.length, 2)
    assert.ok(requests.every(request => request.authorization === 'Bearer native-fixture-jwt'))
  } finally {
    global.fetch = previousFetch
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl
    if (previousKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey
  }
})

test('Web requests still use the existing cookie refresh adapter', async () => {
  let config
  const writes = []
  const { createClient } = loadTS('src/utils/supabase/server.ts', {
    'next/headers': { headers: async () => new Headers(), cookies: async () => ({ getAll: () => [{ name: 'sb-session', value: 'cookie' }], set: (...args) => writes.push(args) }) },
    '@supabase/ssr': { createServerClient: (_url, _key, options) => { config = options; return { mode: 'cookie' } } },
  })
  assert.equal((await createClient()).mode, 'cookie')
  assert.equal(config.cookies.getAll()[0].value, 'cookie')
  config.cookies.setAll([{ name: 'sb-session', value: 'refreshed', options: { httpOnly: true } }])
  assert.equal(writes[0][1], 'refreshed')
})

test('mobile consumes the actual backend UIMessage stream across byte and SSE boundaries', async () => {
  const { chapterStreamResponse } = loadTS('src/lib/chapter-stream.ts')
  const { chapterProtocol } = loadTS('mobile/src/lib/chapter-protocol.ts')
  async function* parts() {
    yield { type: 'text-delta', text: '正文第一段。' }
    yield { type: 'text-delta', text: '\n第二段继续推进。' }
    yield { type: 'finish', finishReason: 'stop' }
  }
  const bytes = new Uint8Array(await chapterStreamResponse(parts()).arrayBuffer())
  let text = ''
  const parser = chapterProtocol(delta => { text += delta })
  const decoder = new TextDecoder()
  for (const byte of bytes) parser.push(decoder.decode(new Uint8Array([byte]), { stream: true }))
  parser.push(decoder.decode()); parser.finish()
  assert.equal(text, '正文第一段。\n第二段继续推进。')
})

test('empty, truncated, failed and malformed streams retain text and cannot finish successfully', () => {
  const { chapterProtocol } = loadTS('mobile/src/lib/chapter-protocol.ts')
  for (const tail of ['', 'data: [DONE]\n\n', 'data: {"type":"error","errorText":"failed"}\n\n', 'data: {"type":"finish","finishReason":"length"}\n\n', 'data: {bad}\n\n']) {
    let text = ''
    const parser = chapterProtocol(delta => { text += delta })
    parser.push('data: {"type":"text-delta","delta":"已收到的正文"}\r\n\r\n')
    assert.throws(() => { parser.push(tail); parser.finish() })
    assert.equal(text, '已收到的正文')
  }
  const empty = chapterProtocol(() => {})
  empty.push('data: {"type":"finish","finishReason":"stop"}\n\ndata: [DONE]\n\n')
  assert.throws(() => empty.finish())
})

test('draft persistence orders slow writes so older snapshots cannot overwrite newer text', async () => {
  let stored
  let release
  let writes = 0
  const { draftStorage } = loadTS('mobile/src/lib/drafts.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: {
      setItem: async (_key, value) => { writes++; if (writes === 1) await new Promise(resolve => { release = resolve }); stored = value },
      getItem: async () => stored,
    } },
    'expo-crypto': { randomUUID: () => segmentId },
    './supabase': { serviceConfig: { apiUrl: 'https://fixture.invalid', supabaseUrl: 'https://fixture.supabase.co' } },
  })
  const storage = draftStorage('user:story')
  const first = storage.save({ content: 'first' })
  const latest = storage.save({ content: 'latest' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(writes, 1)
  release(); await Promise.all([first, latest])
  assert.equal((await storage.load()).content, 'latest')
})

test('mobile commit cannot bypass the shared receipt gate and uses a stable segment ID', async () => {
  const calls = []
  let reject = true
  const { POST } = loadTS('src/app/api/stories/[id]/commit/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/app/[locale]/stories/[id]/actions': { saveSegment: async (...args) => { calls.push(args); if (reject) throw new Error('REVIEW_REQUIRED'); return { id: segmentId, content: 'chapter text', sequence: 1 } } },
  })
  const request = () => new Request('https://fixture.invalid/api', { method: 'POST', body: JSON.stringify({ segmentId, content: 'chapter text', prompt: 'advance the story', sequence: 1 }) })
  const blocked = await POST(request(), { params: Promise.resolve({ id: storyId }) })
  assert.equal(blocked.status, 409)
  assert.equal((await blocked.json()).error, 'REVIEW_REQUIRED')
  reject = false
  const saved = await POST(request(), { params: Promise.resolve({ id: storyId }) })
  assert.equal((await saved.json()).chapter.id, segmentId)
  assert.deepEqual(calls[0], calls[1])
})

test('new private APIs reject unauthenticated mutations before invoking business actions', async () => {
  for (const [route, method] of [['stories/route.ts', 'POST'], ['stories/[id]/commit/route.ts', 'POST'], ['stories/[id]/draft/route.ts', 'PUT'], ['stories/[id]/memory-retry/route.ts', 'POST']]) {
    let called = false
    const actions = new Proxy({}, { get: () => async () => { called = true } })
    const subject = loadTS('src/app/api/' + route, {
      '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) },
      '@/app/[locale]/stories/new/actions': actions, '@/app/[locale]/stories/[id]/actions': actions,
    })
    const response = await subject[method](new Request('https://fixture.invalid/api', { method, body: '{}' }), { params: Promise.resolve({ id: storyId }) })
    assert.equal(response.status, 401, route)
    assert.equal(called, false)
  }
})

test('mobile translations have the same complete key set in all supported catalogs', () => {
  const catalogs = ['zh', 'zh-TW', 'en'].map(locale => JSON.parse(fs.readFileSync(`messages/${locale}.json`, 'utf8')).Mobile)
  for (const catalog of catalogs) {
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(catalogs[0]).sort())
    assert.ok(Object.values(catalog).every(value => typeof value === 'string' && value.trim()))
  }
})


test('client configuration never accepts secret or service-role keys', () => {
  const { isPublicSupabaseKey } = loadTS('src/lib/client-config.ts')
  const jwt = role => 'header.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.signature'
  assert.equal(isPublicSupabaseKey(jwt('anon')), true)
  assert.equal(isPublicSupabaseKey(jwt('service_role')), false)
  assert.equal(isPublicSupabaseKey('sb_secret_fixture'), false)
  assert.equal(isPublicSupabaseKey('sb_publishable_fixture_public_key'), true)
  assert.equal(isPublicSupabaseKey('invalid'), false)
})
