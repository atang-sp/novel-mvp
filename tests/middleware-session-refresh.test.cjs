const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { shouldRefreshSupabaseSession } = loadTS('src/utils/supabase/session-refresh.ts')

function makeJwt(exp) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', exp })).toString('base64url')
  return `${header}.${payload}.signature`
}

const NOW = 1_700_000_000

test('returns false when there are no auth cookies or only PKCE verifier cookies', () => {
  assert.equal(shouldRefreshSupabaseSession([], NOW), false)
  assert.equal(
    shouldRefreshSupabaseSession(
      [
        { name: 'NEXT_LOCALE', value: 'zh' },
        { name: 'sb-proj-auth-token-code-verifier', value: 'verifier' },
        { name: 'sb-proj-auth-token-flow-abcdefgh-code-verifier', value: 'verifier' },
      ],
      NOW
    ),
    false
  )
})

test('skips refresh for fresh plain JSON and base64-encoded session cookies', () => {
  const freshSession = JSON.stringify({ expires_at: NOW + 1800, access_token: makeJwt(NOW + 1800) })
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: freshSession }], NOW),
    false
  )

  const encoded = 'base64-' + Buffer.from(freshSession, 'utf8').toString('base64url')
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: encoded }], NOW),
    false
  )
})

test('handles chunked base64-encoded cookies sorted by numeric index', () => {
  const freshSession = JSON.stringify({ expires_at: NOW + 900, access_token: makeJwt(NOW + 900) })
  const encoded = 'base64-' + Buffer.from(freshSession, 'utf8').toString('base64url')
  const mid = Math.floor(encoded.length / 2)
  assert.equal(
    shouldRefreshSupabaseSession(
      [
        { name: 'sb-proj-auth-token.1', value: encoded.slice(mid) },
        { name: 'sb-proj-auth-token.0', value: encoded.slice(0, mid) },
      ],
      NOW
    ),
    false
  )
})

test('refreshes when session is within refresh window or already expired', () => {
  const expiringSoon = JSON.stringify({ expires_at: NOW + 300 })
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: expiringSoon }], NOW),
    true
  )

  const expired = JSON.stringify({ expires_at: NOW - 10 })
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: expired }], NOW),
    true
  )
})

test('falls back to JWT access_token exp claim when expires_at is absent', () => {
  const freshJwtCookie = JSON.stringify({ access_token: makeJwt(NOW + 1000) })
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: freshJwtCookie }], NOW),
    false
  )

  const expiredJwtCookie = JSON.stringify({ access_token: makeJwt(NOW + 60) })
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: expiredJwtCookie }], NOW),
    true
  )
})

test('falls back safely to refreshing on malformed cookies', () => {
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: 'base64-not_valid!' }], NOW),
    true
  )
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: '{broken-json' }], NOW),
    true
  )
  assert.equal(
    shouldRefreshSupabaseSession([{ name: 'sb-proj-auth-token', value: '{}' }], NOW),
    true
  )
})
