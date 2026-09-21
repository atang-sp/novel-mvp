const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

test('admin authorization only accepts immutable configured user IDs', () => {
  const original = process.env.ADMIN_USER_IDS
  try {
    process.env.ADMIN_USER_IDS = 'admin-id, second-admin-id '
    const { isAdminUser } = loadTS('src/lib/admin-auth.ts')
    assert.equal(isAdminUser(null), false)
    assert.equal(isAdminUser({ id: 'admin-id', email: 'user@example.com' }), true)
    assert.equal(isAdminUser({ id: 'second-admin-id', email: 'user@example.com' }), true)
    assert.equal(isAdminUser({ id: 'another-id', email: 'OWNER@example.com' }), false)
    assert.equal(isAdminUser({ id: 'another-id', email: 'rkz2013@126.com' }), false)
  } finally {
    if (original === undefined) delete process.env.ADMIN_USER_IDS
    else process.env.ADMIN_USER_IDS = original
  }
})
