const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { signDiscoursePayload, verifyDiscourseSignature, decodeDiscoursePayload } = loadTS('src/lib/discourse-sso.ts')

test('SSO signatures reject malformed and modified values', () => {
  const secret = 'test-secret'
  const payload = Buffer.from('nonce=random&external_id=42').toString('base64')
  const signature = signDiscoursePayload(payload, secret)
  assert.equal(signature.length, 64)
  assert.equal(verifyDiscourseSignature(payload, signature, secret), true)
  assert.equal(verifyDiscourseSignature(`${payload}A`, signature, secret), false)
  assert.equal(verifyDiscourseSignature(payload, 'not-hex', secret), false)
  assert.equal(verifyDiscourseSignature(payload, 'a'.repeat(62), secret), false)
})

test('SSO payload decoding is bounded and preserves nonce', () => {
  const payload = Buffer.from('nonce=random-value&external_id=42').toString('base64')
  assert.equal(decodeDiscoursePayload(payload).get('nonce'), 'random-value')
  assert.equal(decodeDiscoursePayload('!invalid!'), null)
  assert.equal(decodeDiscoursePayload('A'.repeat(20001)), null)
})

test('account connect redirects use ASCII-safe encoded query parameters', () => {
  const fs = require('fs')
  const path = require('path')
  const pageFile = fs.readFileSync(path.resolve(__dirname, '../src/app/[locale]/account/connect/page.tsx'), 'utf8')
  const actionsFile = fs.readFileSync(path.resolve(__dirname, '../src/app/[locale]/account/connect/actions.ts'), 'utf8')

  // redirect(...) calls must encode non-ASCII characters to avoid ERR_INVALID_CHAR in Node HTTP header
  const nonAsciiInRedirect = /redirect\(['"][^'"]*[\u0080-\uFFFF][^'"]*['"]\)/
  assert.equal(nonAsciiInRedirect.test(pageFile), false, 'page.tsx redirect must not contain literal non-ASCII characters')
  assert.equal(nonAsciiInRedirect.test(actionsFile), false, 'actions.ts redirect must not contain literal non-ASCII characters')

  assert.match(pageFile, /encodeURIComponent/, 'page.tsx must encode query parameters')
  assert.match(actionsFile, /encodeURIComponent/, 'actions.ts must encode query parameters')
})

