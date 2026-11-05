const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')
const { PGlite } = require('@electric-sql/pglite')
const hash = v => crypto.createHash('sha256').update(v).digest('hex')
const id = '00000000-0000-4000-8000-000000000001'

test('database enforces private transactions, proof, expiry, explicit ownership and single-use binding', async () => {
  const pg = await PGlite.create()
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create table public.external_identities(provider text, external_id text, user_id uuid references auth.users(id), username text, unique(provider,external_id),unique(provider,user_id));`)
    await pg.exec(fs.readFileSync('supabase/migrations/20261105000000_mobile_forum_auth.sql','utf8'))
    await pg.query('insert into auth.users values($1,$2,now())',[id,'owner@example.invalid'])
    await pg.query(`insert into public.mobile_forum_flows(id,challenge,code_hash,binding_email,external_id,username) values($1,$2,$3,'owner@example.invalid','forum1','owner')`,[id,hash('v'),hash('c')])
    const consume = (v=hash('v'),c=hash('c'),user=id) => pg.query('select public.consume_mobile_forum_binding($1,$2,$3,$4) as ok',[id,v,c,user])
    assert.equal((await consume(hash('wrong'))).rows[0].ok,false)
    assert.equal((await consume(hash('v'),hash('wrong'))).rows[0].ok,false)
    assert.equal((await consume(hash('v'),hash('c'),'00000000-0000-4000-8000-000000000002')).rows[0].ok,false)
    await pg.exec("update public.mobile_forum_flows set expires_at = now()-interval '1 second'")
    assert.equal((await consume()).rows[0].ok,false)
    await pg.exec("update public.mobile_forum_flows set expires_at = now()+interval '1 minute'")
    const results = await Promise.all([consume(),consume()])
    assert.deepEqual(results.map(r=>r.rows[0].ok).sort(),[false,true])
    assert.equal((await pg.query('select count(*)::int as n from public.external_identities')).rows[0].n,1)
    for (const role of ['anon','authenticated']) {
      assert.equal((await pg.query(`select has_table_privilege($1,'public.mobile_forum_flows','SELECT') as ok`,[role])).rows[0].ok,false)
      assert.equal((await pg.query(`select has_function_privilege($1,'public.consume_mobile_forum_binding(uuid,text,text,uuid)','EXECUTE') as ok`,[role])).rows[0].ok,false)
    }
  } finally { await pg.close() }
})

test('exchange rejects stolen code, incorrect verifier, expiry and replay before session minting', async () => {
  let flow = { id, challenge:hash('a'.repeat(64)),code_hash:hash('b'.repeat(64)),user_id:id,expires_at:new Date(Date.now()+60000).toISOString(),consumed_at:null }
  let minted=0
  const admin = {
    rpc:async()=>({data:true,error:null}),
    from:()=>{
      let mutation, filters=[]
      const q={select:()=>q,eq:(k,v)=>{filters.push(r=>r[k]===v);return q},is:(k,v)=>{filters.push(r=>(r[k]??null)===v);return q},gt:(k,v)=>{filters.push(r=>r[k]>v);return q},update:v=>{mutation=v;return q},maybeSingle:async()=>{
        if (!filters.every(f=>f(flow))) return {data:null,error:null}
        if(mutation) Object.assign(flow,mutation)
        return {data:{...flow},error:null}
      }};return q
    },
    auth:{admin:{getUserById:async()=>({data:{user:{id,email:'owner@example.invalid'}}}),generateLink:async()=>{minted++;return {data:{properties:{hashed_token:'private-token'}}}}}}
  }
  const {POST}=loadTS('src/app/api/auth/mobile-forum/exchange/route.ts',{
    '@/lib/supabase-admin':{getSupabaseAdmin:()=>admin},
    '@/lib/request-security':{keyedHash:()=>'',requestIp:()=>''},
    '@supabase/supabase-js':{createClient:()=>({auth:{verifyOtp:async()=>({data:{user:{id},session:{access_token:'access',refresh_token:'refresh'}}})}})}
  })
  const call=body=>POST(new Request('https://app.invalid/api/auth/mobile-forum/exchange',{method:'POST',body:JSON.stringify(body)}))
  const proof={id,verifier:'a'.repeat(64),code:'b'.repeat(64)}
  assert.equal((await call({...proof,verifier:'c'.repeat(64)})).status,400)
  assert.equal((await call({...proof,code:'c'.repeat(64)})).status,400)
  flow.expires_at=new Date(0).toISOString()
  assert.equal((await call(proof)).status,400)
  assert.equal(minted,0)
  flow.expires_at=new Date(Date.now()+60000).toISOString()
  const results=await Promise.all([call(proof),call(proof)])
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400])
  assert.equal(minted,1)
  const success=results.find(r=>r.status===200)
  assert.equal(success.headers.get('cache-control'),'no-store')
  assert.equal(success.headers.get('location'),null)
  assert.equal((await call(proof)).status,400)
})

test('native return requires a locally created transaction and preserves verifier outside URLs', async () => {
  const store=new Map();let requests=[];let installs=0;let browserType='success'
  const fetchBefore=global.fetch
  global.fetch=async(url,options)=>{
    requests.push({url,body:JSON.parse(options.body)})
    return Response.json(url.endsWith('/start')?{id,url:`https://app.invalid/api/auth/discourse-sso?mobile=${id}`}:{session:{access_token:'access',refresh_token:'refresh'}})
  }
  const {beginForum,completeForum,cancelForum}=loadTS('mobile/src/lib/forum-auth.ts',{
    'expo-crypto':{getRandomBytes:()=>new Uint8Array(32).fill(7),CryptoDigestAlgorithm:{SHA256:'SHA256'},digestStringAsync:async(_,v)=>hash(v)},
    'expo-secure-store':{getItemAsync:async k=>store.get(k),setItemAsync:async(k,v)=>store.set(k,v),deleteItemAsync:async k=>store.delete(k)},
    'expo-web-browser':{openAuthSessionAsync:async()=>({type:browserType,url:`novel-mvp://forum-return?state=${id}&code=${'b'.repeat(64)}`})},
    './supabase':{serviceConfig:{apiUrl:'https://app.invalid'},supabase:{auth:{setSession:async()=>{installs++;return {}}}}}
  })
  try {
    await assert.rejects(()=>completeForum(`novel-mvp://forum-return?state=${id}&code=${'b'.repeat(64)}`),/forumExpired/)
    const url=await beginForum()
    assert.equal(url.includes('verifier'),false)
    await assert.rejects(()=>completeForum(url.replace(id,'00000000-0000-4000-8000-000000000002')),/forumExpired/)
    await assert.rejects(()=>completeForum(url.replace('forum-return','evil')),/forumExpired/)
    await completeForum(url)
    assert.equal(installs,1)
    assert.equal(requests[1].body.verifier,'07'.repeat(32))
    assert.equal(store.size,0)
    await cancelForum()
    await assert.rejects(()=>completeForum(url),/forumExpired/)
    await beginForum()
    for (const [key,raw] of store) store.set(key,JSON.stringify({...JSON.parse(raw),expires:0}))
    await assert.rejects(()=>completeForum(url),/forumExpired/)
    assert.equal(store.size,0)
    browserType='cancel'
    await assert.rejects(()=>beginForum(),/forumCancelled/)
    assert.equal(store.size,0)
    global.fetch=async()=>{throw new Error('offline')}
    await assert.rejects(()=>beginForum(),/offline/)
    assert.equal(installs,1)
  } finally {global.fetch=fetchBefore}
})

test('binding requires explicit consent and authenticated matching account; it never mints a login for email alone', async () => {
  let binds=0,authCalls=0
  const flow={id,binding_email:'owner@example.invalid',username:'forum-owner'}
  const admin={
    rpc:async name=>{if(name==='consume_mobile_forum_binding')binds++;return {data:true}},
    from:()=>{const q={select:()=>q,eq:()=>q,is:()=>q,gt:()=>q,maybeSingle:async()=>({data:flow})};return q},
    auth:{getUser:async token=>{authCalls++;return {data:{user:{id,email:token==='right'?'owner@example.invalid':'other@example.invalid',email_confirmed_at:'2026-01-01'}}}}}
  }
  const {POST}=loadTS('src/app/api/auth/mobile-forum/exchange/route.ts',{
    '@/lib/supabase-admin':{getSupabaseAdmin:()=>admin},'@/lib/request-security':{keyedHash:()=>'',requestIp:()=>''}
  })
  const proof={id,verifier:'a'.repeat(64),code:'b'.repeat(64)}
  const call=(action,token)=>POST(new Request('https://app.invalid/exchange',{method:'POST',headers:token?{Authorization:`Bearer ${token}`}:{},body:JSON.stringify({...proof,action})}))
  assert.equal((await (await call()).json()).bindingRequired,true)
  assert.equal(authCalls,0);assert.equal(binds,0)
  assert.equal((await call('bind')).status,401)
  assert.equal((await call('bind','wrong')).status,403)
  assert.equal(binds,0)
  assert.equal((await call('bind','right')).status,200)
  assert.equal(binds,1)
})
