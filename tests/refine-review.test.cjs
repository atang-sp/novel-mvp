const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { refinementFeedback } = loadTS('src/lib/refine-review.ts')
const original = '第一段需要补足因果和时间。\n\n第二段需要补足人物动机，结尾保持既定事实。'
const revised = '第一段先交代事情的起因，再按正确日期推进事件。\n\n第二段补足人物采取行动的动机，结尾保持既定事实。'

async function refine(input, modelResponse) {
  let params, released = 0
  const route = loadTS('src/app/api/refine/route.ts', {
    ai: { generateText: async value => { params = value; return { finishReason: 'stop', ...modelResponse } } },
    '@/utils/supabase/server': { createClient: async () => ({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}}) },
    '@/lib/ai-provider': { getAiModel: async () => ({model:{}}) },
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
  assert.match(params.system,/当前章节全文/)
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
  assert.deepEqual(body,fix)
  const missing = await refine({}, {text:JSON.stringify({...fix,old:'正文里不存在的引文'})})
  assert.equal(missing.status,422)
  assert.equal(missing.body.error,'TARGET_NOT_UNIQUE')
})
