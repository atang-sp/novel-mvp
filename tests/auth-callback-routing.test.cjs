const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

test('the locale middleware does not rewrite the auth callback route', () => {
  const middleware = fs.readFileSync(path.resolve(__dirname, '../src/middleware.ts'), 'utf8')
  const matcher = middleware.match(/matcher:\s*\[([\s\S]*?)\]/)?.[1] ?? ''
  assert.match(matcher, /\|auth\|/, 'auth routes must be excluded from the locale matcher')
})
