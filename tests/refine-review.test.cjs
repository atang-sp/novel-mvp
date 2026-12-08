const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { paragraphRefinementFeedback, refinementFeedback } = loadTS('src/lib/refine-review.ts')
const { CRITIC_RUBRIC_VERSION } = loadTS('src/lib/eval-judge.ts')
const original = '第一段需要补足因果和时间。\n\n第二段需要补足人物动机，结尾保持既定事实。'
const revised = '第一段先交代事情的起因，再按正确日期推进事件。\n\n第二段补足人物采取行动的动机，结尾保持既定事实。'

async function refine(input, modelResponse, records = {}) {
  let params, released = 0
  const model = value => { params = value; return { finishReason: 'stop', ...modelResponse } }
  const route = loadTS('src/app/api/refine/route.ts', {
    ai: { generateText: async value => model(value), streamText: model },
    '@/utils/supabase/server': { createClient: async () => ({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}, from: table => {
      const query = {then: resolve => Promise.resolve(records[table] || {data:[],error:null}).then(resolve)}
      for (const method of ['select','eq','lt','order','limit','single']) query[method] = () => query
      query.maybeSingle = async () => ({data: records.segment || null, error:null})
      return query
    }}) },
    '@/lib/ai-provider': { getAiModel: async () => ({model:{}}) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: records.snapshot ? {state:records.snapshot} : null }) }; return q } }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ok:true,release:async()=>{released++}}) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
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

test('manual chapter revision starts the response while the model is pending and sends only the complete result', async ({ mock }) => {
  mock.timers.enable({ apis: ['setInterval'] })
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  let released = false
  const { POST } = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released = true } }) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
    '@/lib/ai-throttle': {
      throttledGenerateText: () => pending,
      recordCircuitSuccess: () => {},
      recordCircuitFailure: () => {},
      isProviderFailure: () => false,
      CircuitBreakerOpenError: class extends Error {},
    },
  })
  const response = await POST(new Request('http://localhost/api/refine', {
    method: 'POST', headers: { 'X-Refine-Keepalive': '1' },
    body: JSON.stringify({ originalText: original, feedback: '无额外质检建议', scope: 'chapter' }),
  }))
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  try {
    assert.equal(decoder.decode((await reader.read()).value), '\n')
    mock.timers.tick(5000)
    assert.equal(decoder.decode((await reader.read()).value), '\n')
    assert.equal(released, false)
    finish({ text: revised, finishReason: 'stop' })
    assert.deepEqual(JSON.parse(decoder.decode((await reader.read()).value)), { content: revised })
    assert.equal((await reader.read()).done, true)
    assert.equal(released, true)
  } finally {
    finish({ text: revised, finishReason: 'stop' })
    await reader.cancel()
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

test('explicit exclusions take precedence over old directions and can substantially shorten a chapter', async () => {
  const instruction = '只管大便排泄，不要管小便。'
  const retained = '医生只记录了病人的排便情况。'
  const originalText = retained + '她还详细记录了每次排尿的时间、频率和变化，并把这些数据抄进另一张表格。'
  const { status, body, params } = await refine({
    scope: 'chapter', originalText, instruction: '同时描写排便和排尿。',
    revisionInstruction: instruction, feedback: '补充排尿细节。',
  }, { text: retained })
  assert.equal(status, 200)
  assert.equal(body.content, retained)
  assert.match(params.system, /按本次要求处理冲突部分/)
  assert.match(params.system, /同义表达、间接描写/)
  assert.ok(params.prompt.indexOf(instruction) > params.prompt.indexOf(originalText))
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

test('a short paragraph can receive a local prompt separate from the chapter instruction', async () => {
  const { status, body, params } = await refine({ scope: 'passage', paragraph: 1, originalText: '雨停了。',
    feedback: '强调事件的后果', instruction: '保留第三人称', revisionInstruction: '让句子更简短', locale: 'zh' },
  { text: JSON.stringify({ old: '雨停了。', replacement: '雨停。' }) })
  assert.equal(status, 200)
  assert.equal(body.replacement, '雨停。')
  assert.match(params.prompt, /\[本章创作指令\]\n保留第三人称/)
  assert.match(params.prompt, /\[本段修改要求\]\n让句子更简短/)
  const invalid = await refine({ scope: 'passage', paragraph: 1, originalText: '雨停了。' },
    { text: JSON.stringify({ old: '雨停了。', replacement: '雨停。\n\n天亮。' }) })
  assert.equal(invalid.status, 422)
  assert.equal(invalid.body.error, 'INVALID_SUGGESTION_PATCH')
})

test('whole-chapter refinement uses score when the two versions have identical verified findings', async () => {
  const { refineUntilStable, isBetterRevision } = loadTS('src/lib/refine-review.ts')
  const original = { final_score: 90, rubricVersion: CRITIC_RUBRIC_VERSION, reviewPreferencesVersion: 2, reviewStatus: 'complete', needsRevision: true, evaluations: [] }
  const candidate = { ...original, final_score: 84, needsRevision: false }
  const applied = [], rejected = []
  const result = await refineUntilStable({ content: '原稿', review: original }, {
    revise: async () => '改稿', evaluate: async () => candidate,
    onBest: version => applied.push(version), onRejected: (_previous, version) => rejected.push(version), checkActive() {},
  })
  assert.equal(result.best.content, '原稿')
  assert.equal(result.rounds, 3)
  assert.equal(rejected.length, 3)
  assert.deepEqual(applied, [])
  assert.equal(isBetterRevision(original, { ...candidate, final_score: 90 }), false)
  assert.equal(isBetterRevision(original, { ...candidate, final_score: 91 }), true)
  assert.equal(isBetterRevision(original, { ...candidate, final_score: 91, reviewPreferencesVersion: 3 }), false)
  assert.equal(isBetterRevision(original, { ...candidate, final_score: 91, continuityIssues: [{ code: 'TIMELINE', blocking: true, detail: '日期冲突' }] }), false)
})

test('paragraph comparison preserves the recorded floor, the author request, and the cited blocker', () => {
  const { shouldApplyParagraphRevision, validateParagraphReview } = loadTS('src/lib/paragraph-review.ts')
  const make = (score, blocking = []) => ({ literaryScores: { prose: score, continuity: score, plotProgress: score }, feedback: '评价', blocking })
  const pair = { before: make(80), after: make(87), comparison: '节奏更顺', instructionMet: true, introducedBlocking: false }
  const compared = validateParagraphReview(pair, '她回家了。', '雨停后她回家了。')
  assert.equal(shouldApplyParagraphRevision(compared, 85), true)
  assert.equal(shouldApplyParagraphRevision(compared, 90), false)
  assert.equal(shouldApplyParagraphRevision({ ...compared, after: compared.before }), false)
  assert.equal(shouldApplyParagraphRevision({ ...compared, instructionMet: false }), false)
  const fact = '她在雨中回家。'
  const issue = { code: 'SETTING_CONFLICT', quote: '雨停后', detail: '前文明确她在雨中回家。',
    basis: { kind: 'conflict', source: 'surroundingText', quote: fact } }
  const model = { ...pair, after: make(95, [issue]), introducedBlocking: true }
  assert.equal(shouldApplyParagraphRevision(validateParagraphReview(model, '她回家了。', '雨停后她回家了。', { surroundingText: [fact] })), false)
  for (const assessment of [
    validateParagraphReview(model, '她回家了。', '她跑回了家。', { surroundingText: [fact] }),
    validateParagraphReview(model, '她回家了。', '雨停后她回家了。', { surroundingText: ['雨停了。'] }),
  ]) {
    assert.equal(assessment.introducedBlocking, false)
    assert.deepEqual(assessment.after.blocking, [])
    assert.equal(shouldApplyParagraphRevision(assessment), false) // High scores without evidence cannot break the tie.
  }
})

test('highest-scoring texts survive a lower adoption, serialization, and unambiguous paragraph movement', () => {
  const { newCriticHistory, parseCriticHistory, recordChapterReview, recordParagraphVersion, paragraphVersionsFor } = loadTS('src/lib/critic-history.ts')
  const original = '天气晴朗。\r\n\r\n她回家了。\r\n\r\n其他句子。'
  const revised = original.replace('她回家了。', '她很晚才回家。')
  const review = { final_score: 93, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete' }
  let history = recordChapterReview(newCriticHistory(), original, review)
  history = recordParagraphVersion(history, original, 2, 91, { content: revised, score: 72 })
  history = recordChapterReview(history, revised, { ...review, final_score: 75 })
  history = recordChapterReview(history, revised, { ...review, rubricVersion: undefined, final_score: 100 })
  const restored = parseCriticHistory(JSON.stringify(history))
  assert.equal(parseCriticHistory(JSON.stringify({ ...history, rubricVersion: 2 })), null)
  assert.deepEqual(restored.chapter, { content: original, score: 93 })
  const moved = paragraphVersionsFor(restored, '开头新段。\n\n' + revised)
  assert.deepEqual(moved[3], { current: { text: '她很晚才回家。', score: 72 }, best: { text: '她回家了。', score: 91 } })
  assert.deepEqual(paragraphVersionsFor(restored, revised + '\n\n她很晚才回家。'), {})
})

test('a numbered replacement only touches the intended occurrence when paragraphs repeat', () => {
  const { paragraphReplacement } = loadTS('src/lib/paragraph-review.ts')
  const source = '同一句。\r\n\r\n同一句。'
  assert.equal(paragraphReplacement(source, 2, '只替换第二段。').content, '同一句。\r\n\r\n只替换第二段。')
  assert.equal(paragraphReplacement(source, 2, '一段。\n \n另一段。'), null)
})

test('a blocker fix must not regress score for chapter; paragraph review is independent', () => {
  const { isBetterRevision } = loadTS('src/lib/refine-review.ts')
  const { shouldApplyParagraphRevision } = loadTS('src/lib/paragraph-review.ts')
  const requirement = { id: 'author-specified-line', status: 'unmet' }
  const before = { final_score: 94, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete',
    requirementFindings: [requirement], needsRevision: true, evaluations: [] }
  const after = { ...before, final_score: 92, needsRevision: false, requirementFindings: [{ ...requirement, status: 'met' }] }
  assert.equal(isBetterRevision(before, after, 94), false, 'score 92 < 94 so not better despite fewer blockers')
  assert.equal(isBetterRevision(before, { ...after, final_score: 94 }, 94), true, 'same score + fewer blockers = better')
  assert.equal(isBetterRevision(before, { ...after, final_score: 95 }, 94), true, 'higher score + fewer blockers = better')
  assert.equal(isBetterRevision(before, { ...after, continuityIssues: [{ code: 'TIME', detail: 'New timeline error', blocking: true }] }), false)
  const paragraph = { before: { score: 94, blocking: [{}] }, after: { score: 92, blocking: [] }, instructionMet: true, introducedBlocking: false }
  assert.equal(shouldApplyParagraphRevision(paragraph, 94), true)
  assert.equal(shouldApplyParagraphRevision({ ...paragraph, introducedBlocking: true }, 94), false)
})

test('stable finding keys: same issue with different wording produces the same key', () => {
  const { hasNewBlockingFindings } = loadTS('src/lib/refine-review.ts')
  const before = {
    continuityIssues: [{ code: 'TIMELINE', detail: '日期从三月跳到一月', evidence: '三月初的会议', blocking: true }],
    paragraphComments: [{ paragraph: 2, severity: 'blocking', quote: '她说了再见', basis: { kind: 'conflict', source: 'priorChapter', quote: '她从未告别' } }],
    requestAdherence: { followed: false, detail: '没有保留承诺', basis: { kind: 'requirement', source: 'premise', quote: '必须保留对话' } },
  }
  const after = {
    continuityIssues: [{ code: 'TIMELINE', detail: '完全不同的措辞描述同一问题', evidence: '不同的证据引文', blocking: true }],
    paragraphComments: [{ paragraph: 2, severity: 'blocking', quote: '完全不同的引文', basis: { kind: 'conflict', source: 'chapter', quote: '不同来源' } }],
    requestAdherence: { followed: false, detail: '换了说法', basis: { kind: 'requirement', source: 'instruction', quote: '不同引文' } },
  }
  assert.equal(hasNewBlockingFindings(before, after), false, 'same issues reworded should not count as new')
})

test('hasNewBlockingFindings uses count comparison, not set identity', () => {
  const { hasNewBlockingFindings } = loadTS('src/lib/refine-review.ts')
  const one = { continuityIssues: [{ code: 'TIMELINE', detail: 'A', blocking: true }] }
  const two = { continuityIssues: [{ code: 'TIMELINE', detail: 'A', blocking: true }, { code: 'POV', detail: 'B', blocking: true }] }
  assert.equal(hasNewBlockingFindings(one, two), true, 'more blockers = new findings')
  assert.equal(hasNewBlockingFindings(two, one), false, 'fewer blockers = no new findings')
  assert.equal(hasNewBlockingFindings(one, one), false, 'same count = no new findings')
  assert.equal(hasNewBlockingFindings(null, one), true, 'any blockers from null baseline = new')
  assert.equal(hasNewBlockingFindings(null, { continuityIssues: [] }), false, 'no blockers from null baseline = none')
})

test('isBetterRevision accepts candidates when blocking count decreases even with scorePending', () => {
  const { isBetterRevision } = loadTS('src/lib/refine-review.ts')
  const twoBlockers = {
    final_score: 0, scorePending: true, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete', evaluations: [],
    requirementFindings: [{ id: 'r1', status: 'unmet' }, { id: 'r2', status: 'unmet' }],
  }
  const oneBlocker = {
    ...twoBlockers,
    requirementFindings: [{ id: 'r1', status: 'met' }, { id: 'r2', status: 'unmet' }],
  }
  assert.equal(isBetterRevision(twoBlockers, oneBlocker), true, 'fewer blockers wins when both scorePending')
  assert.equal(isBetterRevision(twoBlockers, twoBlockers), false, 'same blockers + both scorePending = not better')
  const noBlockers = { ...twoBlockers, requirementFindings: [{ id: 'r1', status: 'met' }, { id: 'r2', status: 'met' }] }
  assert.equal(isBetterRevision(twoBlockers, noBlockers), true, 'all blockers resolved wins')
})

test('isBetterRevision rejects blocker fix that regresses score', () => {
  const { isBetterRevision } = loadTS('src/lib/refine-review.ts')
  const best = {
    final_score: 82, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete', evaluations: [],
    requirementFindings: [{ id: 'r1', status: 'unmet' }],
  }
  const fixedButLower = {
    ...best, final_score: 81,
    requirementFindings: [{ id: 'r1', status: 'met' }],
  }
  assert.equal(isBetterRevision(best, fixedButLower), false, '81 < 82 so not better despite fewer blockers')
  const fixedAndSame = { ...fixedButLower, final_score: 82 }
  assert.equal(isBetterRevision(best, fixedAndSame), true, 'same score + fewer blockers = better')
  const fixedAndHigher = { ...fixedButLower, final_score: 85 }
  assert.equal(isBetterRevision(best, fixedAndHigher), true, 'higher score + fewer blockers = better')
})

test('isBetterRevision prefers resolved score over pending score at same blocking count', () => {
  const { isBetterRevision } = loadTS('src/lib/refine-review.ts')
  const pending = { final_score: 0, scorePending: true, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete', evaluations: [] }
  const resolved = { ...pending, final_score: 80, scorePending: false }
  assert.equal(isBetterRevision(pending, resolved), true, 'resolved score beats pending')
  assert.equal(isBetterRevision(resolved, pending), false, 'pending does not beat resolved')
})

test('compareRefinementReviews detects progress when blocking count decreases despite scorePending', () => {
  const { compareRefinementReviews } = loadTS('src/lib/refine-review.ts')
  const before = {
    final_score: 0, scorePending: true, rubricVersion: CRITIC_RUBRIC_VERSION, evaluations: [],
    continuityIssues: [{ code: 'TIMELINE', detail: 'old', blocking: true }, { code: 'POV', detail: 'old', blocking: true }],
  }
  const after = {
    ...before,
    continuityIssues: [{ code: 'TIMELINE', detail: 'different wording', blocking: true }],
  }
  const result = compareRefinementReviews(before, after)
  assert.equal(result.noProgress, false, 'blocking decrease should count as progress even with 0→0 score')
  assert.ok(result.resolved >= 1, 'at least one finding should show as resolved')
})

test('refine loop makes progress when AI resolves blocking issues with different wording', async () => {
  const { refineUntilStable } = loadTS('src/lib/refine-review.ts')
  let round = 0
  const reviews = [
    { final_score: 0, scorePending: true, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete', needsRevision: true, evaluations: [],
      requirementFindings: [{ id: 'r1', status: 'unmet' }, { id: 'r2', status: 'unmet' }],
      continuityIssues: [{ code: 'TIMELINE', detail: 'wording A', evidence: 'evidence A', blocking: true }] },
    { final_score: 0, scorePending: true, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete', needsRevision: true, evaluations: [],
      requirementFindings: [{ id: 'r1', status: 'met' }, { id: 'r2', status: 'unmet' }],
      continuityIssues: [{ code: 'TIMELINE', detail: 'completely different wording', evidence: 'different evidence', blocking: true }] },
    { final_score: 0, scorePending: true, rubricVersion: CRITIC_RUBRIC_VERSION, reviewStatus: 'complete', needsRevision: false, evaluations: [],
      requirementFindings: [{ id: 'r1', status: 'met' }, { id: 'r2', status: 'met' }],
      continuityIssues: [] },
  ]
  const applied = []
  const result = await refineUntilStable({ content: 'v0', review: reviews[0] }, {
    revise: async () => `v${++round}`,
    evaluate: async () => reviews[round],
    onBest: best => applied.push(best.content),
    checkActive() {},
  })
  assert.equal(result.best.content, 'v2', 'loop should reach the final version')
  assert.deepEqual(applied, ['v1', 'v2'], 'both improvements should be accepted')
  assert.equal(result.stalled, 0, 'no stalls should occur')
})

test('saved chapter candidate repair checks the saved base and can only patch the chosen candidate paragraph', async () => {
  const candidate = '改稿的开头保留了已知时间。\n\n结尾未交代收信人。'
  const request = {
    scope: 'passage', paragraph: 2, originalText: candidate, revisionBase: original,
    storyId: '11111111-1111-4111-8111-111111111111', sequence: 1,
    replacementSegmentId: '22222222-2222-4222-8222-222222222222',
    feedback: '结尾要交代收信人', revisionInstruction: '保留开头的时间，写明收信人是林晚。',
  }
  const records = { stories: { data: { premise: '约定在雨夜送信。' } }, segment: { content: original } }
  const response = { text: JSON.stringify({ old: '未交代收信人', replacement: '交代林晚已收到信' }) }
  const result = await refine(request, response, records)
  assert.equal(result.status, 200)
  assert.equal(result.body.start, candidate.indexOf('未交代收信人'))
  assert.match(result.params.prompt, /保留开头的时间，写明收信人是林晚/)
  assert.ok(result.params.prompt.includes(candidate))

  const wrongParagraph = await refine(request, { text: JSON.stringify({ old: '改稿的开头', replacement: '更改开头' }) }, records)
  assert.equal(wrongParagraph.status, 422)
  assert.equal(wrongParagraph.body.error, 'TARGET_NOT_UNIQUE')
  const stale = await refine({ ...request, revisionBase: '已过期的原文' }, response, records)
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error, 'SOURCE_CHANGED')
  assert.equal(stale.params, undefined)
})

test('a chapter-wide issue repair on a saved chapter candidate uses the candidate and checks its saved base', async () => {
  const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
  const candidate = '林晚接过信封，认出了上面被涂掉的地址。\n\n信使在门口等她。'
  const fixed = candidate.replace('信使在门口等她。', '信使在门口等她，林晚拿起信，请他带路去原地址。')
  const request = {
    scope: 'chapter', singleIssue: true, originalText: candidate, revisionBase: original,
    storyId: '11111111-1111-4111-8111-111111111111', sequence: 1,
    replacementSegmentId: '22222222-2222-4222-8222-222222222222',
    feedback: '交代林晚决定去原地址查看。', evidence: '被涂掉的地址',
  }
  const records = {
    stories: { data: { premise: '约定在雨夜送信。' } }, segment: { content: original },
    snapshot: initialSerialState('third', '林晚', '调查',
      Array.from({ length: 5 }, (_, index) => ({ chapter: index + 1, objective: `调查${index + 1}`, beats: ['核查线索'], requiredPayoffs: [] }))),
  }
  const result = await refine(request, { text: fixed }, records)
  assert.equal(result.status, 200)
  assert.equal(result.body.content, fixed)
  assert.match(result.params.system, /只处理所选的一条质检意见/)
  assert.ok(result.params.prompt.includes(candidate))
  assert.match(result.params.prompt, /\[定位证据\]\n被涂掉的地址/)
  const stale = await refine({ ...request, revisionBase: '已过期的原文' }, { text: fixed }, records)
  assert.equal(stale.status, 409)
  assert.equal(stale.body.error, 'SOURCE_CHANGED')
  assert.equal(stale.params, undefined)
})
