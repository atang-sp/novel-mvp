const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

test('admin authorization is consistent for configured IDs and emails', () => {
  const originalAdminId = process.env.ADMIN_USER_ID
  const originalAdminEmail = process.env.ADMIN_EMAIL
  const originalAdminEmails = process.env.ADMIN_EMAILS

  try {
    process.env.ADMIN_USER_ID = 'admin-id'
    process.env.ADMIN_EMAIL = 'owner@example.com'
    process.env.ADMIN_EMAILS = 'second@example.com, third@example.com '

    const { isAdminUser } = loadTS('src/lib/admin-auth.ts')

    assert.equal(isAdminUser(null), false)
    assert.equal(isAdminUser({ id: 'admin-id', email: 'user@example.com' }), true)
    assert.equal(isAdminUser({ id: 'another-id', email: 'OWNER@example.com' }), true)
    assert.equal(isAdminUser({ id: 'another-id', email: 'third@example.com' }), true)
    assert.equal(isAdminUser({ id: 'another-id', email: 'rkz2013@126.com' }), true)
    assert.equal(isAdminUser({ id: 'another-id', email: 'user@example.com' }), false)
  } finally {
    if (originalAdminId === undefined) delete process.env.ADMIN_USER_ID
    else process.env.ADMIN_USER_ID = originalAdminId

    if (originalAdminEmail === undefined) delete process.env.ADMIN_EMAIL
    else process.env.ADMIN_EMAIL = originalAdminEmail

    if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS
    else process.env.ADMIN_EMAILS = originalAdminEmails
  }
})
