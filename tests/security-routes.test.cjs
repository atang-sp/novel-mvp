const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const read = path => fs.readFileSync(path, 'utf8')

test('saved story settings are only returned to their owner', async () => {
  const loadTS = require('./load-ts.cjs')
  const owned = { premise: '只给作者看的设定', long_term_outline: '未公开的大纲' }
  const route = loadTS('src/app/api/stories/[id]/settings/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
      from: () => ({ select: () => ({ eq: (_key, value) => ({ eq: (_ownerKey, owner) => ({ single: async () => ({ data: value === 'story-1' && owner === 'owner' ? owned : null, error: value === 'story-1' && owner === 'owner' ? null : { message: 'not found' } }) }) }) }) }),
    }) },
  })
  const permitted = await route.GET(new Request('http://localhost'), { params: Promise.resolve({ id: 'story-1' }) })
  assert.equal(permitted.status, 200)
  assert.deepEqual(await permitted.json(), { premise: owned.premise, outline: owned.long_term_outline })
  const missing = await route.GET(new Request('http://localhost'), { params: Promise.resolve({ id: 'other-story' }) })
  assert.equal(missing.status, 404)
})

test('age gate runs before any public story or chapter query', () => {
  const page = read('src/app/[locale]/share/[id]/page.tsx')
  assert.ok(page.indexOf("if (!ageConfirmed)") < page.indexOf('getSupabaseAdmin()'))
  assert.doesNotMatch(page, /select\([^)]*premise/)
  assert.match(page, /robots:\s*\{ index: false, follow: false \}/)
})

test('SSO callback has no password login or email auto-link path', () => {
  const callback = read('src/app/api/auth/discourse-sso/callback/route.ts')
  assert.doesNotMatch(callback, /signInWithPassword|deterministicPassword|updateUserById/)
  assert.match(callback, /identity_binding_intents/)
  assert.match(callback, /verifyOtp/)
  assert.match(callback, /discourse_sso_nonce/)
  assert.match(callback, /from\('sso_nonces'\)/)
  assert.match(callback, /\.is\('consumed_at', null\)/)
})

test('generation accepts structured instructions and never accepts a full client prompt', () => {
  const route = read('src/app/api/generate/route.ts')
  assert.match(route, /instruction:\s*z\.string\(\).*max\(4000\)/)
  assert.match(route, /continuation:\s*z\.string\(\)\.max\(50000\)/)
  assert.doesNotMatch(route, /body\.prompt|input\.prompt/)
  assert.match(route, /reserve_generation/)
  assert.match(route, /settle_generation/)
})
