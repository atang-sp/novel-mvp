// Run after a Next build with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55431
// and a dummy NEXT_PUBLIC_SUPABASE_ANON_KEY. No hosted database or model.
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {spawn}=require('node:child_process')
const {chromium}=require('playwright')
const ja=require('../messages/ja.json')
const {createHarness,storyId:id,owner}=require('../scripts/writing/sandbox.cjs')
const {createWritingDb}=require('../scripts/writing/local-db.cjs')
const {modelResponse}=require('../scripts/writing/browser-fixture.cjs')
const user={id:owner,email:'author@example.invalid',role:'authenticated',app_metadata:{},user_metadata:{}}
let db
let signup,story,chapter,review
const server=createServer(async(req,res)=>{
  let raw=''
  for await(const part of req) raw+=part
  const data=raw&&JSON.parse(raw)
  const url=new URL(req.url,'http://localhost')
  const name=url.pathname.split('/').pop()
  const send=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x))}
  if(name==='signup'){
    signup={invite:data.data.invite_code,adult:data.data.adult_confirmed,terms:data.data.terms_version}
    return send({user,access_token:'fixture',refresh_token:'fixture',expires_in:3600,token_type:'bearer'})
  }
  if(name==='user_balances') return send({user_id:owner,credits:20})
  if(name==='user') return send(user)
  if(name==='stories'&&req.method==='POST'){
    story={...data[0],id,last_memory_sequence:0,last_allocated_sequence:0,review_context_version:0,chapter_visibility_revision:0,created_at:new Date().toISOString()}
    await db.seed(story)
  }
  if(name==='story_segments'&&req.method==='POST'){
    const result=await db.client.from('story_segments').insert(data).select().single()
    if(result.error)throw Error(result.error.message)
    chapter=result.data
  }
  if(name==='commit_reviewed_story_segment'){
    const result=await db.client.rpc(name,data).single()
    if(result.error)throw Error(result.error.message)
    chapter=result.data
    return send(chapter)
  }
  if(name==='save_story_draft')return send((await db.client.rpc(name,data).single()).data)
  let rows=name==='stories'&&story?[story]:name==='story_segments'&&chapter?[chapter]:[]
  if(req.method==='HEAD')res.setHeader('Content-Range','*/'+rows.length)
  return send(req.headers.accept?.includes('vnd.pgrst.object')?rows[0]??null:rows)
})
const root='http://127.0.0.1:55432'
async function run(){
  process.env.OPENCODE_GO_API_KEY='local-fixture'
  db=await createWritingDb()
  await new Promise(resolve=>server.listen(55431,'127.0.0.1',resolve))
  const app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','55432'],{
    stdio:'inherit',env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:55431',NEXT_PUBLIC_SUPABASE_ANON_KEY:'test-key',SUPABASE_SERVICE_ROLE_KEY:'test-key',OPENCODE_GO_API_KEY:''}})
  let browser,page
  try{
    for(let i=0;i<60;i++){
      if(await fetch(root+'/ja').catch(()=>null))break
      await new Promise(resolve=>setTimeout(resolve,250))
    }
    browser=await chromium.launch({args:['--no-sandbox']})
    page=await browser.newPage({viewport:{width:390,height:844}})
    page.setDefaultTimeout(20000)
    const errors=[],writes=[]
    page.on('pageerror',e=>errors.push(e.message))
    const button=name=>page.getByRole('button',{name,exact:true}).first()
    const text=['駅の時計は五時を指していた。美咲は改札の向こうに懐かしい顔を見つけた。','彼は封筒を差し出した。「これ、君にも届いたんだね」']
    const captures=[]
    const plan={objective:'駅での再会',beats:['改札で出会う','封筒を渡す'],requiredPayoffs:[]}
    const direction='手紙を渡す場面を丁寧に。'
    const runRoute=createHarness(async(_url,_init,{body,step})=>{
      const prompt=body.messages.find(m=>m.role==='user').content
      let output
      if(step==='plan')output={...plan,replacedBeats:[],replacedPayoffs:[]}
      if(step==='write')output=text[writes.length-1]
      if(step==='extract')output={sources:JSON.parse(prompt).map(row=>({version:row.version,requirements:row.text.includes(direction)?[{quote:direction}]:[]}))}
      if(step==='review'){
        const list=JSON.parse(prompt.split('[逐条核查清单]\n')[1].split('\n')[0])
        output={feedback:'確認しました。',unlistedRequirements:[],paragraphComments:[],plotEvidence:{quote:text[1],resolvedPromises:[]},
          planEvidence:{objectiveQuote:text[0],beats:plan.beats.map((beat,i)=>({beat,quote:text[i]})),requiredPayoffs:[]},
          requirementFindings:list.map(({id})=>({id,status:'met',detail:'手紙を渡した。',evidence:text[1]}))}
      }
      assert.ok(output,step)
      return modelResponse(body,typeof output==='string'?output:JSON.stringify(output))
    })
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname
      if(path.endsWith('/generation-status'))return route.fulfill({json:{active:null,attempt:null}})
      if(path==='/api/generate'||path==='/api/evaluate'){
        const input=req.postDataJSON()
        if(path==='/api/generate')writes.push(input)
        else review=input
        const response=await runRoute(path.split('/').pop(),db,input,{captures})
        const body=await response.text()
        if(!response.ok || path==='/api/evaluate'&&!JSON.parse(body).saveReviewReady)console.log(body.slice(0,500))
        if(path==='/api/evaluate'&&JSON.parse(body).saveReviewReady){
          const receipt=await db.db.query('select decision from public.story_review_receipts where story_id=$1',[id])
          assert.ok(receipt.rows.some(row=>row.decision==='passed'))
        }
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body})
      }
      return route.fulfill({json:{}})
    })
    const presets=await fetch(root+'/api/story-presets?locale=ja').then(response=>{
      assert.equal(response.status,200)
      return response.json()
    })
    assert.equal(presets.styles.find(style=>style.id==='mystery').label,'サスペンスと手がかり')
    await page.goto(root+'/zh/login')
    await page.locator('select').filter({has:page.locator('option[value=ja]')}).first().selectOption('ja')
    await page.waitForURL(root+'/ja/login')
    assert.equal(await page.locator('html').getAttribute('lang'),'ja')
    await button(ja.LoginForm.signupTab).click()
    await page.fill('[name=email]',user.email)
    await page.fill('[name=password]',crypto.randomUUID())
    await page.locator('[name=adult_confirmed]').check()
    await button(ja.LoginForm.signup).click()
    await page.waitForURL(root+'/ja/stories')
    assert.equal(signup.invite,undefined)
    assert.equal(signup.adult,true)
    assert.equal(signup.terms,'2026-09-21')
    console.log('PASS Japanese signup and redirect')
    await page.goto(root+'/ja/stories/new')
    await button(ja.QuickStartForm.randomInspiration).click()
    const input=page.locator('textarea:visible').first()
    assert.match(await input.inputValue(),/[あ-ん]/)
    await input.fill('駅で再会した二人が手紙を見せ合う。')
    await button('スローバーン').click()
    await page.locator('[name=adult_terms]:visible').check()
    await button(ja.CreateStorySubmit.submit).click()
    await page.waitForURL(root+'/ja/stories/'+id+'?init=quick',{waitUntil:'commit'})
    assert.equal(story.settings.language,'ja')
    assert.match(story.premise,/ゆっくりと伏線を張り/)
    assert.match(story.premise,/冒頭の指定/)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    console.log('PASS Japanese story creation')
    await button(ja.Reader.continueNumberedChapter.replace('{sequence}','1')).waitFor()
    await page.fill('#chapter-instruction',direction)
    await button(ja.Reader.continueNumberedChapter.replace('{sequence}','1')).click()
    await page.getByText(text[1],{exact:false}).first().waitFor()
    assert.equal(writes.length,2)
    assert.equal(writes[1].instruction,direction)
    assert.equal(review,undefined)
    await button(ja.Reader.completeNumberedChapter.replace('{sequence}','1')).click()
    await page.waitForFunction(()=>!localStorage.getItem('novel-draft:'+location.pathname.split('/').pop()))
    assert.equal(review.locale,'ja')
    assert.equal(review.purpose,'save')
    assert.equal(chapter.review_status,'passed')
    assert.equal(chapter.content,review.text)
    const stored=await db.db.query('select content,review_status from public.story_segments where story_id=$1',[id])
    assert.equal(stored.rows[0].content,review.text)
    assert.equal(stored.rows[0].review_status,'passed')
    assert.ok(JSON.stringify(captures.filter(c=>c.step==='write').at(-1).body).includes(direction))
    await page.goto(root+'/ja/stories/'+id)
    await page.getByText(text[1],{exact:false}).first().waitFor()
    assert.deepEqual(errors,[])
    console.log('PASS Japanese continuation, review, save and readback')
  }catch(e){
    if(page)console.error(page.url(),(await page.locator('body').innerText()).slice(-450))
    throw e
  }finally{await browser?.close();await db.db.close();app.kill();server.closeAllConnections();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
