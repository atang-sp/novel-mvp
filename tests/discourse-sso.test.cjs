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
