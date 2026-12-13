const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const read = path => fs.readFileSync(path, 'utf8')

test('saved story settings are only returned to their owner', async () => {
  const loadTS = require('./load-ts.cjs')
  const owned = { premise: '只给作者看的设定', long_term_outline: '未公开的大纲',
    review_preferences: '着重人物作出选择的原因', review_preferences_version: 4 }
  const route = loadTS('src/app/api/stories/[id]/settings/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
      from: () => ({ select: () => ({ eq: (_key, value) => ({ eq: (_ownerKey, owner) => ({ single: async () => ({ data: value === 'story-1' && owner === 'owner' ? owned : null, error: value === 'story-1' && owner === 'owner' ? null : { message: 'not found' } }) }) }) }) }),
    }) },
  })
  const permitted = await route.GET(new Request('http://localhost'), { params: Promise.resolve({ id: 'story-1' }) })
  assert.equal(permitted.status, 200)
  assert.deepEqual(await permitted.json(), { premise: owned.premise, outline: owned.long_term_outline,
    reviewPreferences: owned.review_preferences, reviewPreferencesVersion: owned.review_preferences_version })
  assert.equal(permitted.headers.get('cache-control'), 'private, no-store')
  const missing = await route.GET(new Request('http://localhost'), { params: Promise.resolve({ id: 'other-story' }) })
  assert.equal(missing.status, 404)
})

test('review preferences reject stale updates and cannot be written by non-owners', async () => {
  const loadTS = require('./load-ts.cjs')
  const id = '00000000-0000-4000-8000-000000000001'
  let user = { id: 'owner' }
  const story = { id, user_id: 'owner', review_preferences: '', review_preferences_version: 0 }
  const route = loadTS('src/app/api/stories/[id]/settings/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user } }) },
      from: () => {
        const filters = []
        let update
        const query = {
          select: () => query,
          eq: (key, value) => { filters.push([key, value]); return query },
          update: value => { update = value; return query },
          maybeSingle: async () => {
            if (filters.some(([key, value]) => story[key] !== value)) return { data: null, error: null }
            if (update && story.review_preferences !== update.review_preferences) {
              story.review_preferences = update.review_preferences
              story.review_preferences_version++
            }
            return { data: { ...story }, error: null }
          },
        }
        return query
      },
    }) },
  })
  const update = (reviewPreferences, reviewPreferencesVersion) => route.PATCH(new Request('http://localhost', {
    method: 'PATCH', body: JSON.stringify({ reviewPreferences, reviewPreferencesVersion }),
  }), { params: Promise.resolve({ id }) })
  const updated = await update('  看动机和张力。  ', 0)
  assert.equal(updated.status, 200)
  assert.deepEqual(await updated.json(), { reviewPreferences: '看动机和张力。', reviewPreferencesVersion: 1 })
  const stale = await update('另一个版本', 0)
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).reviewPreferencesVersion, 1)
  assert.equal((await update('字'.repeat(4001), 1)).status, 400)
  assert.deepEqual(await (await update('', 1)).json(), { reviewPreferences: '', reviewPreferencesVersion: 2 })
  user = { id: 'visitor' }
  assert.equal((await update('无法改动', 2)).status, 404)
  user = null
  assert.equal((await update('无法改动', 2)).status, 401)
  assert.equal(story.review_preferences_version, 2)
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
  const schema = read('src/lib/generate-request-schema.ts')
  assert.match(schema, /instruction:\s*z\.string\(\).*max\(4000\)/)
  assert.match(schema, /continuation:\s*z\.string\(\)\.max\(MAX_CHAPTER_LENGTH\)/)
  assert.match(route, /requestSchema/)
  assert.doesNotMatch(route, /body\.prompt|input\.prompt/)
  assert.match(route, /admin\.rpc\('reserve_cancellable_generation'/)
  assert.match(route, /run\.settle/)
  assert.match(read('src/lib/chapter-generation-run.ts'), /diagnostics\.settleCancellable/)
  assert.match(read('src/lib/generation-diagnostics.ts'), /rpc\('settle_cancellable_generation'/)
})
