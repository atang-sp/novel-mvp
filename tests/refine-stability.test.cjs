const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-ts.cjs')
const { locateRepair, repairOnce, batchIssues } = load('src/lib/review-repair.ts')
const { chapterParts } = load('src/lib/chapter-parts.ts')
const { requestRevision } = load('src/lib/request-revision.ts')
const content = '开头。\r\n\r\n他拿红伞。\n\n她在西门。\n\n尾声。'
const rows = ['红伞','西门'].map(evidence=>locateRepair(content,{feedback:'纠错',evidence}))
const red = {old:'红伞',replacement:'黑伞'}
async function run(request, initial=rows, only, signal=new AbortController().signal) {
  const events = []
  const preview = await repairOnce(content,initial,{signal,request,only,publish:(rows,text)=>events.push({rows,text})})
  return {preview,events,rows:events.at(-1).rows}
}
test('timeout is not retried, successful edits publish before other work',async()=>{
  let calls = 0
  const result = await run(async()=>{if (++calls === 1) return red; throw new Error('REFINE_TIMEOUT')})
  assert.equal(calls,2)
  assert.equal(result.rows[1].error,'REFINE_TIMEOUT')
  assert.equal(result.events[1].text,content.replace('红伞','黑伞'))
  assert.equal(result.preview,result.events[1].text)
  const retry = await run(async row=>{assert.equal(row.first,3); calls++;return {old:'西门',replacement:'东门'}},result.rows,1)
  assert.equal(calls,3)
  assert.equal(retry.preview,content.replace('红伞','黑伞').replace('西门','东门'))
})
for (const [code,response] of [['NO_CHANGE',{old:'红伞',replacement:'红伞'}],['TARGET_NOT_UNIQUE',{old:'西门',replacement:'东门'}],
  ['INVALID_SUGGESTION_PATCH',{content:'整章重写'}],['TARGET_NOT_UNIQUE',{...red,start:0,end:2}]]) {
  test('no automatic fallback for '+JSON.stringify(response),async()=>{
    let calls = 0
    const result = await run(async()=>{calls++;return response},[rows[0]])
    assert.equal(calls,1)
    assert.equal(result.rows[0].error,code)
    assert.equal(result.preview,content)
  })
}
test('overlapping issues cannot overwrite a completed edit', async()=>{
  let calls = 0
  const result = await run(async()=>{calls++;return red},[rows[0],rows[0]])
  assert.equal(calls,1)
  assert.equal(result.rows[1].error,'OVERLAPPING_DRAFT_PATCH')
})
test('ambiguous evidence prompts range selection with no model call',async()=>{
  const missing = locateRepair(content,{feedback:'修改',evidence:'。'})
  assert.equal(missing.first,undefined)
  assert.equal((await run(()=>assert.fail(),[missing])).rows[0].error,'TARGET_NOT_UNIQUE')
})
test('one unique multi-paragraph citation fixes only that range',async()=>{
  const evidence = '红伞。\n\n她在西门'
  const row = locateRepair(content,{feedback:'修改',evidence})
  assert.deepEqual([row.first,row.last],[2,3])
  const replacement = '黑伞。\n\n她在东门'
  assert.equal((await run(async()=>({old:evidence,replacement}),[row])).preview,content.replace(evidence,replacement))
})
test('cancel discards a late response and stops further requests', async()=>{
  const controller = new AbortController()
  let calls = 0
  const result = await run(async()=>{calls++;controller.abort();return red},rows,undefined,controller.signal)
  assert.equal(calls,1)
  assert.equal(result.preview,content)
})
test('unverified requirements and incomplete reports cannot trigger a batch',()=>{
  for (const flags of [{errorCode:'REQUIREMENTS_UNVERIFIED'},{reviewStatus:'incomplete'},{requirementConflict:{}}])
    assert.deepEqual(batchIssues({reviewStatus:'complete',paragraphComments:[{}],...flags}),[])
})
test('long chapter parts resume from the exact completed prefix and preserve separators',async t=>{
  const originalText = '第一场。\r\n\r\n'+'灯火通明。'.repeat(4900)+'\n\n尾声。'
  const parts = chapterParts(originalText)
  assert.ok(parts.length > 6)
  const data = new Map()
  const previous = Object.getOwnPropertyDescriptor(global,'localStorage')
  Object.defineProperty(global,'localStorage',{configurable:true,value:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)}})
  t.after(()=>previous ? Object.defineProperty(global,'localStorage',previous) : delete global.localStorage)
  const calls = []
  t.mock.method(global,'fetch',async(url,{body})=>{
    const {part:{index,tail}}=JSON.parse(body)
    calls.push(index)
    if(calls.length===2) return Response.json({error:'REFINE_TIMEOUT'},{status:504})
    const {start,end}=parts[index]
    if(index) assert.equal(tail,originalText.slice(0,start).replace('第一场','开场').slice(-900))
    return Response.json({index,content:originalText.slice(start,end).replace('第一场','开场')})
  })
  const request = ()=>requestRevision({storyId:'x',draftId:'d',originalText,revisionInstruction:'修改开头'},new AbortController().signal,()=>{})
  assert.equal((await request()).status,504)
  assert.equal(data.size,1)
  assert.equal((await (await request()).json()).content,originalText.replace('第一场','开场'))
  assert.deepEqual(calls,[0,...parts.map((_,i)=>i===0?1:i)])
  assert.equal(data.size,0)
})
test('an independent confirmed hard error remains fixable when another finding lacks evidence',()=>{
 const issues=batchIssues({reviewStatus:'complete',errorCode:'REQUIREMENTS_UNVERIFIED',requirementFindings:[
  {status:'unverified',quote:'无依据'},{status:'unmet',quote:'去北门',evidence:'他走向西门。'}]})
 assert.equal(issues.length,1)
 assert.equal(issues[0].evidence,'他走向西门。')
})
test('continuation evidence must come from a supplied source and match verbatim',()=>{
 const {verifiedReviewBasis}=load('src/lib/eval-judge.ts')
 const basis={kind:'requirement',source:'continuation',quote:'必须核对登记册'}
 assert.equal(verifiedReviewBasis(basis,'requirement',{continuation:['他没有翻开登记册。']}),undefined)
 assert.deepEqual(verifiedReviewBasis(basis,'requirement',{continuation:['接下来必须核对登记册。']}),basis)
})
test('a scoped recheck sees only eligible prose, keeps negative findings and rejects duplicate or invented quotes',async()=>{
 const {supplementScopedQuotes}=load('src/lib/fact-evidence-supplement.ts')
 const source={kind:'continuation',range:{start:0,end:6},key:'c'}
 const requirements=[{id:'a',quote:'去码头。',source}]
 const version={version:'chapter',requirements,content:'他走到码头。后来下雨了。',reported:[{id:'a',status:'met'}]}
 const missing=[{id:'a',status:'unverified',gap:'quote'}]
 const answer={id:'a',evidence:'走到码头',status:'met',detail:'有实际行动'}
 const run=async findings=>supplementScopedQuotes(version,missing,[],async prompt=>{
   assert.equal(JSON.parse(prompt).passages[0],'他走到码头。')
   return {findings}
 })
 assert.equal((await run([answer]))[0].status,'met')
 assert.equal((await run([answer,answer]))[0].status,'unverified')
 assert.equal((await run([{...answer,evidence:'后来下雨了'}]))[0].status,'unverified')
 version.reported[0].status='unmet'
 assert.equal(await supplementScopedQuotes(version,missing,[],()=>assert.fail()),missing)
})
