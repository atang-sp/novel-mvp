const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { NextRequest } = require('next/server')
const loadTS = require('./load-ts.cjs')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const userId = '00000000-0000-4000-8000-000000000001'
const flowId = '00000000-0000-4000-8000-000000000002'
const nonce = 'browser-nonce-fixture'

function fixture({ mobile = true, mapped = true } = {}) {
  const state = {
    sso_nonces: { nonce_hash: digest(nonce), provider: 'discourse', consumed_at: null, expires_at: new Date(Date.now() + 600000).toISOString() },
    mobile_forum_flows: mobile ? { id: flowId, nonce_hash: digest(nonce), consumed_at: null, code_hash: null, expires_at: new Date(Date.now() + 600000).toISOString() } : null,
    external_identities: mapped ? { provider: 'discourse', external_id: 'forum-fixture', user_id: userId } : null,
  }
  const calls = { minted: 0, verified: 0, created: 0 }
  const admin = {
    rpc: async name => { assert.equal(name, 'check_rate_limit'); return { data: true } },
    from: table => {
      let mutation
      const filters = []
      const q = {
        select: () => q,
        eq: (k,v) => { filters.push(row => row[k] === v); return q },
        is: (k,v) => { filters.push(row => (row[k] ?? null) === v); return q },
        gt: (k,v) => { filters.push(row => row[k] > v); return q },
        update: value => { mutation = value; return q },
        maybeSingle: async () => {
          const row = state[table]
          if (!row || !filters.every(filter => filter(row))) return { data: null }
          if (mutation) Object.assign(row, mutation)
          return { data: { ...row } }
        },
      }
      return q
    },
    auth: { admin: {
      listUsers: async () => ({ data: { users: [{ id: userId, email: 'owner@example.invalid' }], nextPage: null } }),
      createUser: async () => { calls.created++; throw Error('Existing account must never be provisioned') },
      getUserById: async id => { assert.equal(id, userId); return { data: { user: { id, email: 'original@example.invalid' } } } },
      generateLink: async options => {
        calls.minted++; assert.equal(options.email, 'original@example.invalid')
        return { data: { properties: { hashed_token: 'fixture-otp' } } }
      },
    } },
  }
  const { GET } = loadTS('src/app/api/auth/discourse-sso/callback/route.ts', {
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/request-security': { isDiscourseSsoEnabled: () => true, keyedHash: digest, requestIp: () => '192.0.2.1', safeInternalPath: () => '/stories' },
    '@supabase/ssr': { createServerClient: (_url,_key,options) => ({ auth: { verifyOtp: async value => {
      calls.verified++; assert.deepEqual(value,{ type:'magiclink', token_hash:'fixture-otp' })
      options.cookies.setAll([{ name: 'fixture-web-session', value: 'session-cookie', options: { httpOnly:true } }])
      return { error:null }
    } } }) },
  })
  function request({ signature = true, cookie = nonce } = {}) {
    const sso = Buffer.from(new URLSearchParams({ nonce, external_id:'forum-fixture', email:'owner@example.invalid', username:'forum-owner' }).toString()).toString('base64')
    const sig = signature ? crypto.createHmac('sha256','callback-test-secret').update(sso).digest('hex') : '0'.repeat(64)
    const url = new URL('https://app.invalid/api/auth/discourse-sso/callback')
    url.searchParams.set('sso', sso); url.searchParams.set('sig',sig)
    return new NextRequest(url,{ headers:{ Cookie:`discourse_sso_nonce=${cookie}` } })
  }
  return { state, calls, GET, request }
}

async function configured(run) {
  const previous = { APP_URL:process.env.APP_URL, DISCOURSE_SSO_SECRET:process.env.DISCOURSE_SSO_SECRET }
  process.env.APP_URL='https://app.invalid'; process.env.DISCOURSE_SSO_SECRET='callback-test-secret'
  try { await run() } finally {
    for (const [key,value] of Object.entries(previous)) { if(value === undefined) delete process.env[key]; else process.env[key]=value }
  }
}

test('signed mobile callback preserves mapped account and issues only device-bound code; replay fails', () => configured(async () => {
  const f=fixture()
  const response=await f.GET(f.request())
  const target=new URL(response.headers.get('location'))
  assert.equal(target.protocol,'novel-mvp:'); assert.equal(target.hostname,'forum-return')
  assert.equal(target.searchParams.get('state'),flowId)
  const code=target.searchParams.get('code')
  assert.match(code,/^[a-f0-9]{64}$/)
  assert.deepEqual([...target.searchParams.keys()].sort(),['code','state'])
  assert.equal(f.state.mobile_forum_flows.code_hash,digest(code))
  assert.equal(f.state.mobile_forum_flows.user_id,userId)
  assert.equal(f.calls.minted,0); assert.equal(f.calls.verified,0); assert.equal(f.calls.created,0)
  assert.equal(response.cookies.has('fixture-web-session'),false)
  const replay=await f.GET(f.request())
  assert.equal(new URL(replay.headers.get('location')).searchParams.get('error'),'AUTH_FAILED')
  assert.equal(f.state.mobile_forum_flows.code_hash,digest(code))
}))

test('signed web callback retains browser session and mapped account behavior', () => configured(async () => {
  const f=fixture({mobile:false})
  const response=await f.GET(f.request())
  assert.equal(response.headers.get('location'),'https://app.invalid/stories')
  assert.equal(response.cookies.get('fixture-web-session').value,'session-cookie')
  assert.equal(f.calls.minted,1); assert.equal(f.calls.verified,1); assert.equal(f.calls.created,0)
}))

test('same-email existing account requires binding without session minting or duplicate provisioning', () => configured(async () => {
  const f=fixture({mapped:false})
  const response=await f.GET(f.request())
  assert.equal(new URL(response.headers.get('location')).hostname,'forum-return')
  assert.equal(f.state.mobile_forum_flows.binding_email,'owner@example.invalid')
  assert.equal(f.state.mobile_forum_flows.external_id,'forum-fixture')
  assert.equal(f.state.mobile_forum_flows.user_id,undefined)
  assert.equal(f.calls.minted,0); assert.equal(f.calls.verified,0); assert.equal(f.calls.created,0)
}))

test('invalid signature and mismatched browser nonce never authorize the mobile transaction', () => configured(async () => {
  const f=fixture()
  for (const options of [{signature:false},{cookie:'attacker-nonce'}]) {
    const response=await f.GET(f.request(options))
    assert.equal(new URL(response.headers.get('location')).searchParams.has('code'),false)
    assert.equal(f.state.sso_nonces.consumed_at,null)
    assert.equal(f.state.mobile_forum_flows.code_hash,null)
  }
  assert.equal(f.calls.minted,0); assert.equal(f.calls.created,0)
}))
