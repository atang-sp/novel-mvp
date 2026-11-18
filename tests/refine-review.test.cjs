const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { paragraphRefinementFeedback, refinementFeedback } = loadTS('src/lib/refine-review.ts')
const original = '第一段需要补足因果和时间。\n\n第二段需要补足人物动机，结尾保持既定事实。'
const revised = '第一段先交代事情的起因，再按正确日期推进事件。\n\n第二段补足人物采取行动的动机，结尾保持既定事实。'

async function refine(input, modelResponse, records = {}) {
  let params, released = 0
  const route = loadTS('src/app/api/refine/route.ts', {
    ai: { generateText: async value => { params = value; return { finishReason: 'stop', ...modelResponse } } },
    '@/utils/supabase/server': { createClient: async () => ({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}, from: table => {
      const query = {then: resolve => Promise.resolve(records[table] || {data:[],error:null}).then(resolve)}
      for (const method of ['select','eq','lt','order','limit','single']) query[method] = () => query
      query.maybeSingle = async () => ({data: records.segment || null, error:null})
      return query
    }}) },
    '@/lib/ai-provider': { getAiModel: async () => ({model:{}}) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: records.snapshot ? {state:records.snapshot} : null }) }; return q } }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ok:true,release:async()=>{released++}}) },
  })
  const response = await route.POST(new Request('http://localhost/api/refine', {method:'POST',body:JSON.stringify({originalText:original, feedback:'修复全部问题', ...input})}))
  assert.equal(released, 1)
  return {status:response.status, body:await response.json(), params}
}

test('whole chapter refinement receives every finding, including feedback beyond the old 8000 character cutoff', async () => {
  const feedback = refinementFeedback({feedback:'总体意见'.repeat(2500), evaluations:[{rule:'规则甲', violated:true, detail:'修复因果'},{rule:'规则乙',violated:true,detail:'修复动机'}], continuityIssues:[{code:'TIMELINE',detail:'第一项问题'},{code:'POV',detail:'第二项问题'}], paragraphComments:[{paragraph:1,issue:'段落一意见'},{paragraph:2,issue:'段落二意见'}],requestAdherence:{followed:false,detail:'必须保留承诺'}})
  const {status,body,params} = await refine({scope:'chapter',feedback,premise:'已保存的人物设定',instruction:'本章揭开旧信',locale:'zh'}, {text:revised})
  assert.equal(status,200)
  assert.deepEqual(body,{content:revised})
  for (const text of ['规则甲','规则乙','第一项问题','第二项问题','段落一意见','段落二意见','必须保留承诺','已保存的人物设定','本章揭开旧信']) assert.ok(params.prompt.includes(text))
  assert.match(params.system,/小说修订编辑/)
  assert.ok(!params.system.includes('只修复一个具体问题'))
})

test('chapter revision rejects no-op and partial or truncated output without replacing the source', async () => {
  for (const [response,code] of [[{text:original},'NO_CHANGE'],[{text:'只改一个词'},'REFINE_INCOMPLETE'],[{text:revised,finishReason:'length'},'REFINE_INCOMPLETE']]) {
    const {status,body} = await refine({scope:'chapter'},response)
    assert.ok(status >= 400)
    assert.equal(body.error,code)
    assert.equal(body.content,undefined)
  }
})

test('explicit paragraph edits keep their unique replacement contract', async () => {
  const fix = {old:'第一段需要补足因果和时间。',replacement:'第一段补足因果并纠正时间。'}
  const {status,body} = await refine({scope:'passage'}, {text:JSON.stringify(fix)})
  assert.equal(status,200)
  assert.deepEqual(body,{...fix,start:0,end:fix.old.length})
  const missing = await refine({}, {text:JSON.stringify({...fix,old:'正文里不存在的引文'})})
  assert.equal(missing.status,422)
  assert.equal(missing.body.error,'TARGET_NOT_UNIQUE')
})

test('paragraph adoption accepts long editorial issues and quotes without truncating them into code fields', async () => {
  const comment = {
    paragraph: 52,
    quote: '她重新核对了账本，发现日期与原始凭证不符。'.repeat(20),
    issue: '这一段跳过了核查证据的过程，读者无法理解角色如何发现日期错误，也无法确认纠正日期的依据。'.repeat(4),
    suggestion: '补充核对凭证和确认日期的过程，保留转述视角。',
  }
  assert.ok(comment.issue.length > 100)
  assert.ok(comment.quote.length > 300)
  const fix = {old: '第一段需要补足因果和时间。', replacement: '第一段补足因果并纠正时间。'}
  const {status, body, params} = await refine({scope: 'passage', feedback: paragraphRefinementFeedback(comment), locale: 'zh'}, {text: JSON.stringify(fix)})
  assert.equal(status, 200)
  assert.deepEqual(body, {...fix, start: 0, end: fix.old.length})
  assert.ok(params.prompt.includes(comment.issue))
  assert.ok(params.prompt.includes(comment.quote))
  assert.ok(params.prompt.includes(comment.suggestion))
})

test('whole chapter revision preserves model wording and receives the user request', async () => {
  const text = '这里记录了臀部的检查结果，以及医生建议的后续治疗。'
  const changed = '这里详细记录了臀部的检查结果，以及医生建议的后续治疗计划。'
  const {status, body, params} = await refine({scope:'chapter', originalText:text, revisionInstruction:'保留医学用词，明确治疗计划'}, {text:changed})
  assert.equal(status,200)
  assert.equal(body.content,changed)
  assert.match(params.prompt,/保留医学用词，明确治疗计划/)
})

test('whole chapter repair uses the owned story plan, prior chapter and relevant lore', async () => {
  const {initialSerialState} = loadTS('src/lib/serial-continuity.ts')
  const state=initialSerialState('first','林晚','找出凭证',Array.from({length:5},(_,i)=>({chapter:i+1,objective:`调查目标${i+1}`,beats:[`处理障碍${i+1}`],requiredPayoffs:[]})))
  const context={
    stories:{data:{premise:'数据库保存的设定',settings:{serialState:state}},error:null},
    story_segments:{data:[{content:'上一章明确留下了待核查的签名。'}],error:null},
    lore_cards:{data:[{name:'全局约束',category:'rule',aliases:[],pinned:true,content:'账本已经封存，不能重新签字',entity_state:null}],error:null},
  }
  const input={scope:'chapter',storyId:'11111111-1111-4111-8111-111111111111',sequence:3,premise:'过期的客户端设定'}
  const {status,params}=await refine(input,{text:revised},context)
  assert.equal(status,200)
  for(const text of ['数据库保存的设定','调查目标3','处理障碍3','上一章明确留下了待核查的签名','账本已经封存']) assert.ok(params.prompt.includes(text))
  assert.ok(!params.prompt.includes('过期的客户端设定'))
  const denied=await refine(input,{text:revised},{stories:{data:null,error:null}})
  assert.equal(denied.status,404)
  assert.equal(denied.params,undefined)
  const missing=await refine(input,{text:revised},{...context,lore_cards:{data:null,error:{message:'unavailable'}}})
  assert.equal(missing.status,503)
  assert.equal(missing.params,undefined)
})

test('review comparison distinguishes a reworded but unresolved report from actual improvement', () => {
  const {compareRefinementReviews}=loadTS('src/lib/refine-review.ts')
  const before={final_score:0,evaluations:[{rule:'A',violated:true},{rule:'B',violated:true}],requestAdherence:{followed:false}}
  const unchanged=compareRefinementReviews(before,{...before,feedback:'换了一种说法'})
  assert.deepEqual(unchanged,{before:0,after:0,resolved:0,remaining:4,noProgress:true})
  const improved=compareRefinementReviews(before,{final_score:50,evaluations:[{rule:'B',violated:true}],requestAdherence:{followed:true}})
  assert.deepEqual(improved,{before:0,after:50,resolved:2,remaining:2,noProgress:false})
})

test('saved chapter revision uses its prior snapshot and excludes future worker lore', async () => {
  const {initialSerialState} = loadTS('src/lib/serial-continuity.ts')
  const plans = Array.from({length:5},(_,i)=>({chapter:i+1,objective:`历史目标${i+1}`,beats:[`节拍${i+1}`],requiredPayoffs:[]}))
  const snapshot = initialSerialState('first','林晚','调查',plans)
  const current = {...snapshot, chapterPlans: plans.map(p => ({...p, objective:'未来目标'}))}
  const records = { stories:{data:{premise:'设定',settings:{serialState:current}},error:null}, segment:{id:'old'}, snapshot,
    story_segments:{data:[{content:'上一章'}],error:null}, lore_cards:{data:[{name:'未来角色',category:'character',aliases:[],pinned:true,content:'未来秘密',entity_state:{source:'memory-worker'}}],error:null} }
  const input={scope:'chapter',storyId:'11111111-1111-4111-8111-111111111111',sequence:3,replacementSegmentId:'22222222-2222-4222-8222-222222222222'}
  const result=await refine(input,{text:revised},records)
  assert.equal(result.status,200)
  assert.match(result.params.prompt,/历史目标3/)
  assert.doesNotMatch(result.params.prompt,/未来目标|未来秘密/)
  const missing=await refine(input,{text:revised},{...records,snapshot:null})
  assert.equal(missing.status,503)
})
