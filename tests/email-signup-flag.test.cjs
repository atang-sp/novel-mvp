const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

test('production defaults to forum-only registration', () => {
  const previous = { flag: process.env.EMAIL_SIGNUP_ENABLED, env: process.env.VERCEL_ENV }
  try {
    delete process.env.EMAIL_SIGNUP_ENABLED
    process.env.VERCEL_ENV = 'production'
    assert.equal(loadTS('src/lib/feature-flags.ts').emailSignupEnabled(), false)
    process.env.VERCEL_ENV = 'preview'
    assert.equal(loadTS('src/lib/feature-flags.ts').emailSignupEnabled(), true)
    process.env.EMAIL_SIGNUP_ENABLED = 'true'
    process.env.VERCEL_ENV = 'production'
    assert.equal(loadTS('src/lib/feature-flags.ts').emailSignupEnabled(), true)
    process.env.EMAIL_SIGNUP_ENABLED = 'false'
    process.env.VERCEL_ENV = 'preview'
    assert.equal(loadTS('src/lib/feature-flags.ts').emailSignupEnabled(), false)
  } finally {
    if (previous.flag === undefined) delete process.env.EMAIL_SIGNUP_ENABLED
    else process.env.EMAIL_SIGNUP_ENABLED = previous.flag
    if (previous.env === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = previous.env
  }
})
