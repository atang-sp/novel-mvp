const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const sql = fs.readFileSync('supabase/migrations/20260920000000_security_baseline.sql', 'utf8')

test('security baseline removes legacy credit RPCs and public sensitive-table access', () => {
  assert.doesNotMatch(sql, /create\s+(or\s+replace\s+)?function\s+public\.(activate_invite|deduct_credit|refund_credit)/i)
  assert.doesNotMatch(sql, /grant\s+select[^;]+invitation_codes[^;]+to\s+(anon|public)/i)
  assert.doesNotMatch(sql, /signup_origin/i)
  assert.match(sql, /revoke execute on all functions in schema public from public, anon, authenticated/i)
  assert.match(sql, /check \(credits >= 0\)/i)
  assert.match(sql, /unique \(story_id, sequence\)/i)
  assert.doesNotMatch(sql, /grant select, insert, update, delete on[^;]+story_drafts/i)
})

test('registration and generation accounting are request-level and server settled', () => {
  assert.match(sql, /create trigger on_auth_user_created after insert on auth\.users/i)
  assert.match(sql, /create table public\.invite_redemptions/i)
  assert.match(sql, /create table public\.credit_transactions/i)
  assert.match(sql, /unique \(request_id, source\)/i)
  assert.match(sql, /public\.mark_generation_running[\s\S]+to service_role/i)
  assert.match(sql, /public\.settle_generation[\s\S]+to service_role/i)
})

test('public content tables have no anonymous read policy', () => {
  assert.doesNotMatch(sql, /create policy[^;]+to anon/i)
  assert.doesNotMatch(sql, /grant select[^;]+to anon/i)
})
