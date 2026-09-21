import crypto from 'node:crypto'
import process from 'node:process'
import { createClient } from '@supabase/supabase-js'

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const email = argument('admin-email')
const inviteCount = Number(argument('invite-count', '10'))
const credits = Number(argument('credits', '20'))
const expiresDays = Number(argument('expires-days', '30'))
if (!url || !key || !email) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, then pass --admin-email')
if (!Number.isInteger(inviteCount) || inviteCount < 1 || inviteCount > 100 || !Number.isInteger(credits) || credits < 0) throw new Error('Invalid bootstrap arguments')

const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
const password = `${crypto.randomBytes(24).toString('base64url')}Aa1!`
const provisioningCode = crypto.randomBytes(32).toString('hex').toUpperCase()
const provisioningExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
const { error: provisioningError } = await admin.from('invitation_codes').insert({
  code: provisioningCode,
  initial_credits: 0,
  max_uses: 1,
  expires_at: provisioningExpiresAt,
})
if (provisioningError) throw provisioningError

const { data: created, error: createError } = await admin.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  app_metadata: { account_source: 'bootstrap' },
  user_metadata: { invite_code: provisioningCode },
})
if (createError || !created.user) {
  await admin.from('invitation_codes').delete().eq('code', provisioningCode)
  throw createError || new Error('Admin creation returned no user')
}

const expiresAt = new Date(Date.now() + expiresDays * 86400000).toISOString()
const invites = Array.from({ length: inviteCount }, () => ({
  code: crypto.randomBytes(16).toString('hex').toUpperCase(), initial_credits: credits,
  max_uses: 1, expires_at: expiresAt, created_by: created.user.id,
}))
const [{ error: inviteError }, { error: provisioningUpdateError }] = await Promise.all([
  admin.from('invitation_codes').insert(invites),
  admin.from('invitation_codes').update({ created_by: created.user.id, disabled_at: new Date().toISOString() }).eq('code', provisioningCode),
])
if (inviteError || provisioningUpdateError) {
  await admin.auth.admin.deleteUser(created.user.id)
  await admin.from('invitation_codes').delete().in('code', invites.map(invite => invite.code))
  await admin.from('invitation_codes').delete().eq('code', provisioningCode)
  throw inviteError || provisioningUpdateError
}

console.log(JSON.stringify({ adminUserId: created.user.id, temporaryPassword: password, inviteCodes: invites.map(invite => invite.code), expiresAt }, null, 2))
console.error('Add the adminUserId to ADMIN_USER_IDS and rotate the temporary password after first login.')
