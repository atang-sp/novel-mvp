const assert = require('node:assert/strict')
const {chapterParts}=require('./load-ts.cjs')('src/lib/chapter-parts.ts')

module.exports = async function writingFlow(page, report) {
  const url = page.url()
  const key = 'novel-draft:00000000-0000-4000-8000-000000000001'
  const draft = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)),key)
  const button = name => page.getByRole('button',{name,exact:true}).first()
  const preview = page.getByRole('region',{name:'整章修订预览'})
  const submit = () => button('完成第 3 章').press('Enter')
  const mobileWidth = async () => assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  page.setDefaultTimeout(10000)
  await page.setViewportSize({width:390,height:844})
  let requests = 0
  const reviews = [], edits = []
  let phase = 'cancel'
  const first = '门外的信使拿着一把红伞。'
  const second = '她请他在西门等一会儿。'
  const better = first.replace('红','蓝')
  const last = second.replace('西','东')
  await page.route('**/api/generate',async route=>{
    const body = route.request().postDataJSON()
    assert.equal(body.continuationLength,undefined)
    assert.equal(body.length,'initial')
    if(requests) assert.equal(body.continuation,(await draft()).content)
    const i=++requests
    if(i===2) assert.equal(body.instruction,'改去东门，慢慢写。')
    const text=(i===1?first+'\n\n'+second+'\n\n':'')+
      Array.from({length:50},(_,j)=>'第'+i+'场第'+j+'段，'+'檐角淌下雨水，她合上信封。'.repeat(6)).join('\n\n')
    const events = [{type:'text-start',id:'w'},{type:'text-delta',id:'w',delta:text},{type:'text-end',id:'w'},{type:'finish',finishReason:'stop'}]
    await route.fulfill({headers:{'content-type':'text/event-stream','x-vercel-ai-ui-message-stream':'v1'},
      body:events.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n'})
  })
  let release
  const delayed = new Promise(resolve=>{release=resolve})
  await page.route('**/api/evaluate',async route=>{
    const body=route.request().postDataJSON()
    reviews.push(body)
    if(phase==='cancel') {await delayed;return route.fulfill({json:{...report(),saveReviewReady:true}}).catch(()=>{})}
    if(phase==='missing') return route.fulfill({json:{...report(),coreReview:true,errorCode:'REQUIREMENTS_UNVERIFIED'}})
    if(phase==='issues') return route.fulfill({json:{...report(),coreReview:true,needsRevision:true,feedback:'核对伞的颜色和约定地点。',
      paragraphComments:[first,second].map((quote,i)=>({quote,paragraph:i+1,issue:'约定不符',suggestion:i?'改到东门':'换蓝伞',severity:'blocking'}))}})
    if(phase==='outage') return route.fulfill({status:504,headers:{'X-Request-Id':'check-timeout'},json:{error:'REVIEW_TIMEOUT'}})
    if(phase==='manual') return route.fulfill({json:{...report(),revisionAdoptionReady:true,revisionGoal:{status:'met',detail:'已按要求改写'}}})
    return route.fulfill({json:{...report(),coreReview:true,saveReviewReady:true}})
  })
  await page.route('**/api/refine',async route=>{
    const body=route.request().postDataJSON()
    edits.push(body)
    assert.equal(body.scope,'passage')
    assert.equal(body.singleIssue,true)
    if(body.paragraph===1) return route.fulfill({json:{old:first,replacement:better}})
    assert.equal(body.paragraph,2)
    if(edits.length===2) return route.fulfill({status:504,json:{error:'REFINE_TIMEOUT',requestId:'local-504'}})
    return route.fulfill({json:{old:second,replacement:last}})
  })
  for(let i=0;i<5;i++){
    if(i===1) {
      await page.locator('#chapter-instruction').fill('改去东门，慢慢写。')
      await page.getByLabel('此要求持续到本章结束').check()
    }
    await page.getByText(/篇幅.*4000–5000 字/).first().waitFor()
    await button(i?'继续写第 3 章':'创作第 3 章').click()
    await page.waitForFunction(({key,i})=>JSON.parse(localStorage.getItem(key)||'null')?.content.includes('第'+(i+1)+'场第49段'),{key,i})
    await button('继续写第 3 章').waitFor()
  }
  const initial=await draft()
  const source=initial.content
  assert.ok(source.length>20000 && source.length<30000)
  assert.equal(reviews.length,0)
  assert.equal(initial.prompt_request_ids.length,5)
  await mobileWidth()
  const input = page.locator('#chapter-instruction')
  const pending = '没发出的指令，下次再用。'
  await input.fill(pending)
  await page.getByLabel('此要求持续到本章结束').check()
  await submit()
  await button('停止质检').click()
  release()
  await button('完成第 3 章').waitFor()
  assert.equal((await draft()).content,source)
  phase='missing'
  await submit()
  await button('查看详情').waitFor()
  assert.equal(await button('AI 修复').count(),0)
  assert.equal(edits.length,0)
  await page.reload()
  await button('完成第 3 章').waitFor()
  assert.equal(await input.inputValue(),pending)
  assert.ok(await page.getByLabel('此要求持续到本章结束').isChecked())
  phase='issues'
  await submit()
  await button('AI 修复').waitFor()
  phase='outage'
  await button('AI 修复').click()
  await preview.getByRole('button',{name:'重试质检'}).waitFor()
  await preview.getByText(/check-timeout/).waitFor()
  await page.locator('#repair-steps').getByText(/local-504/).waitFor()
  assert.deepEqual(edits.map(x=>x.paragraph),[1,2])
  assert.equal((await draft()).content,source)
  assert.equal(reviews.at(-1).text,source.replace(first,better))
  await button('只修这一项').click()
  await preview.getByRole('button',{name:'重试质检'}).waitFor()
  await page.waitForFunction(()=>!!document.querySelector('#repair-steps') && !document.querySelector('#repair-steps input'))
  const expected=source.replace(first,better).replace(second,last)
  assert.deepEqual(edits.map(x=>x.paragraph),[1,2,2])
  assert.equal(reviews.at(-1).text,expected)
  await preview.getByRole('button',{name:'重试质检'}).click()
  await preview.getByRole('button',{name:'重试质检'}).waitFor()
  assert.equal((await draft()).content,source)
  await mobileWidth()
  await page.reload()
  phase='ready'
  await button('继续上次修订').click()
  await preview.getByRole('button',{name:'采纳修订'}).click()
  await page.waitForFunction(({key,expected})=>JSON.parse(localStorage.getItem(key)).content===expected,{key,expected})
  assert.equal(edits.length,3)
  const before=reviews.length
  await page.evaluate(()=>{window.failDatabaseSave=true})
  await submit()
  await button('重试保存').waitFor()
  assert.equal(reviews.length,before)
  assert.equal((await draft()).content,expected)
  await page.reload()
  await button('完成第 3 章').waitFor()
  await page.evaluate(()=>{window.failDatabaseSave=true})
  await submit()
  await button('重试保存').waitFor()
  assert.equal(reviews.length,before,'reuse the candidate receipt on exact adoption after refresh')
  await page.evaluate(key=>{
    const id=key.replace('novel-draft:', 'novel_eval_')
    const cached=JSON.parse(localStorage.getItem(id))
    cached.receipt.until=Date.now()-1
    localStorage.setItem(id,JSON.stringify(cached))
  },key)
  await page.reload()
  await button('完成第 3 章').waitFor()
  await submit()
  await button('创作第 4 章').waitFor()
  assert.equal(reviews.length,before+1,'expired receipt must trigger exactly one new review')
  await page.reload()
  await button('创作第 4 章').waitFor()
  assert.equal(await input.inputValue(),pending)
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('chapters')).at(-1))
  assert.equal(saved.content,expected)
  assert.equal(saved.review_status,'passed')
  console.log('PASS mobile',JSON.stringify({chars:source.length,requests,reviews:reviews.length,edits:edits.length}))

  await page.unroute('**/api/refine')
  await page.setViewportSize({width:1200,height:900})
  await page.evaluate(()=>localStorage.setItem('novel_reader_mode','professional'))
  await page.goto(url+'?chapter=3')
  phase='manual'
  const parts=chapterParts(expected)
  const attempts=[]
  await page.route('**/api/refine',async route=>{
    const input=route.request().postDataJSON()
    assert.equal(input.originalText,expected)
    assert.equal(input.scope,'chapter')
    const {index}=input.part
    attempts.push(index)
    if(attempts.length===2) return route.fulfill({json:{error:'REFINE_TIMEOUT'}})
    const {start,end}=parts[index]
    if(index===1) assert.equal(input.part.tail,expected.slice(0,start).replace(better,first).slice(-900))
    return route.fulfill({json:{content:expected.slice(start,end).replace(better,first),index}})
  })
  const revision=page.locator('#revision-instruction')
  await revision.fill('让信使换回红伞，保留其余内容。')
  await button('修订整章').click()
  await page.getByRole('alert').filter({hasText:'整章修订已超时'}).waitFor()
  assert.deepEqual(attempts,[0,1])
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('#revision-instruction')?.value==='让信使换回红伞，保留其余内容。')
  await button('修订整章').click()
  await preview.getByText('已按要求改写').waitFor()
  assert.deepEqual(attempts,[0,1,...parts.slice(1).map((_,i)=>i+1)])
  assert.equal(reviews.at(-1).text,expected.replace(better,first))
  await preview.getByRole('button',{name:'取消',exact:true}).click()
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('chapters')).at(-1).content),expected)
  console.log('PASS desktop',JSON.stringify({parts:parts.length,attempts}))

  for (const locale of ['zh-TW','ja','en']) {
    const ui = require('../messages/'+locale+'.json').Reader
    const tab = await page.context().browser().newPage({viewport:{width:390,height:844}})
    tab.setDefaultTimeout(10000)
    const errors=[]
    tab.on('pageerror',error=>errors.push(error.message))
    await tab.addInitScript(({locale, key, initial})=>{
      window.__testLocale=locale
      localStorage.setItem(key,JSON.stringify({...initial,cloudRevision:0,localDirty:true}))
      localStorage.setItem('novel_reader_mode','immersive')
    },{locale,key,initial})
    await tab.goto(url)
    const control = name=>tab.getByRole('button',{name:name.replace('{sequence}','3'),exact:true}).first()
    await control(ui.continueNumberedChapter).waitFor()
    await control(ui.completeNumberedChapter).waitFor()
    await tab.locator('#chapter-instruction').fill('…')
    await tab.getByLabel(ui.continuationThroughEnd).check()
    await control(ui.writingMenu).press('Enter')
    await tab.getByRole('menuitem',{name:ui.editDraft,exact:true}).waitFor()
    await tab.keyboard.press('Escape')
    assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),locale)
    assert.deepEqual(errors,[])
    await tab.close()
    console.log('PASS narrow reader controls',locale)
  }
}
