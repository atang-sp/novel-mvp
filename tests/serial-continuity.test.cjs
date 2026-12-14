const test = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { initialSerialState, defaultSerialState, inspectChapter, mergeSerialState, canonicalizeSerialDelta, auditSerialBook, reconcileExplicitCommitments, applySerialDelta, SerialDeltaSchema, themeDirectiveContentKeywords } = loadTS('src/lib/serial-continuity.ts')
const { checkNeedsRevision, validateEvalEvidence } = loadTS('src/lib/eval-judge.ts')
const chapters = [
  '我翻开报表，发现原始数据有误。我决定核对凭证。',
  '我找到第一张凭证，又请同事核对了签名。',
  '林晚走进办公室。她看见桌上的报表。林晚拿起凭证。她想起昨晚的电话。林晚走到窗前。她听见脚步声。林晚转身看向同事。她把材料放回桌上。',
  '今天是周六。我答应明天周一提交更正表。',
  '我把最后一份材料带回办公室，继续等待责任说明。',
]
const plans = Array.from({ length: 5 }, (_, index) => ({ chapter: index + 1, objective: `目标${index + 1}`, beats: [`事件${index + 1}`], requiredPayoffs: [] }))
const state = () => initialSerialState('first', '林晚', '完成数据更正与责任说明', plans)
const e = (chapter, quote) => ({ chapter, quote })

test('the stored narration viewpoint follows the opening rather than quoted dialogue', () => {
  assert.equal(defaultSerialState('我抬头看见负责人站在门口。', '主角：林晚').pov, 'first')
  assert.equal(defaultSerialState('林晚走到门口。她问：“我能进来吗？”', '主角：林晚').pov, 'third')
  assert.equal(defaultSerialState('I walked into the office. "Are you ready?" she asked.', 'Protagonist: Lin').pov, 'first')
  assert.equal(defaultSerialState('She walked into the office and checked the locked door.', 'Protagonist: Lin').pov, 'third')
})

test('English first/third person switches are detected while dialogue is ignored', () => {
  const thirdPersonText = Array.from({ length: 9 }, () => 'She walked to the office, and her colleague closed the door.').join(' ')
  const firstPersonText = Array.from({ length: 9 }, () => 'I checked the office, and my colleague closed the door.').join(' ')
  assert.ok(inspectChapter(thirdPersonText, state(), 1).some(issue => issue.code === 'POV_SWITCH'))
  assert.ok(inspectChapter(firstPersonText, initialSerialState('third', 'Lin', 'finish the audit', plans), 1).some(issue => issue.code === 'POV_SWITCH'))
  const quoted = `"${thirdPersonText}" I read the statement aloud.`
  assert.equal(inspectChapter(quoted, state(), 1).some(issue => issue.code === 'POV_SWITCH'), false)
})

test('five chapter fixture is present and POV switch is blocking', () => {
  assert.equal(chapters.length, 5)
  assert.equal(inspectChapter(chapters[0], state(), 1).some(issue => issue.code === 'POV_SWITCH'), false)
  assert.ok(inspectChapter(chapters[2], state(), 3, chapters.slice(0, 2)).some(issue => issue.code === 'POV_SWITCH'))
})

test('Saturday/tomorrow Monday contradiction in sample is blocking', () => {
  assert.ok(inspectChapter(chapters[3], state(), 4, chapters.slice(0, 3)).some(issue => issue.code === 'DAY_CONFLICT'))
})

test('an explicit weekday after a long opening still constrains tomorrow', () => {
  const opening = '我先核对了收件箱和原始凭证。'.repeat(15)
  const wrong = inspectChapter(`${opening}今天是周六。我答应明天周一交表。`, state(), 1)
  assert.ok(wrong.some(issue => issue.code === 'DAY_CONFLICT'))
  const right = inspectChapter(`${opening}今天是周六。我答应明天周日交表。`, state(), 1)
  assert.equal(right.some(issue => issue.code === 'DAY_CONFLICT'), false)
  const later = inspectChapter(`${opening}今天是周六。第二天，她确认明天周一交表。`, state(), 1)
  assert.equal(later.some(issue => issue.code === 'DAY_CONFLICT'), false)
  const updatedDay = inspectChapter('周六，我准备材料。第二天，今天是周日，明天周一继续核对。', state(), 1)
  assert.equal(updatedDay.some(issue => issue.code === 'DAY_CONFLICT'), false)
})

test('an explicit next-day weekday contradiction across chapters is blocking', () => {
  const prior = ['林晚收起材料，确认今天是周六。']
  const wrong = inspectChapter('第二天一早，周一的会议提前开始。', state(), 2, prior)
  assert.ok(wrong.some(issue => issue.code === 'CROSS_CHAPTER_DAY_CONFLICT'))
  const right = inspectChapter('第二天一早，周日的会议提前开始。', state(), 2, prior)
  assert.equal(right.some(issue => issue.code === 'CROSS_CHAPTER_DAY_CONFLICT'), false)
})

test('English weekday conflicts are checked within and across chapters', () => {
  const wrong = inspectChapter('Today is Saturday. Tomorrow is Monday, and I will submit the report.', state(), 1)
  const right = inspectChapter('Today is Saturday. Tomorrow is Sunday, and I will submit the report.', state(), 1)
  assert.ok(wrong.some(issue => issue.code === 'DAY_CONFLICT'))
  assert.equal(right.some(issue => issue.code === 'DAY_CONFLICT'), false)
  const prior = ['At the end of the shift, I confirmed that today is Saturday.']
  assert.ok(inspectChapter('The next day, Monday morning, we reviewed the report.', state(), 2, prior).some(issue => issue.code === 'CROSS_CHAPTER_DAY_CONFLICT'))
  assert.equal(inspectChapter('The next day, Sunday morning, we reviewed the report.', state(), 2, prior).some(issue => issue.code === 'CROSS_CHAPTER_DAY_CONFLICT'), false)
})

test('old facts survive omission, while unsupported identity changes are blocked', () => {
  const previous = state()
  previous.facts.push({ key: 'original-data', value: '原始数据已封存', evidence: e(1, '原始数据已封存') })
  const proposed = structuredClone(previous)
  proposed.facts = []
  proposed.characters = [{ id: 'boss', name: '沈见微', aliases: [], role: '财务主管', evidence: e(2, '沈见微') }]
  const merged = mergeSerialState(previous, proposed, 1, '沈见微核对材料。')
  assert.equal(merged.state.facts.length, 1)
  assert.equal(merged.state.facts[0].value, '原始数据已封存')
  const next = structuredClone(previous)
  next.characters = [{ id: 'boss', name: '沈见微', aliases: [], role: '项目主管', evidence: e(1, '沈见微') }]
  previous.characters = [{ id: 'boss', name: '沈见微', aliases: [], role: '财务主管', evidence: e(1, '沈见微') }]
  assert.ok(mergeSerialState(previous, next, 1, '沈见微核对材料。').issues.some(issue => issue.code === 'ROLE_CONFLICT'))
  const aliases = state()
  aliases.characters = [
    { id: 'a', name: '沈见微', aliases: ['沈老师'], role: '导师', evidence: e(1, '沈见微') },
    { id: 'b', name: '王岚', aliases: ['沈老师'], role: '同事', evidence: e(1, '王岚') },
  ]
  assert.ok(mergeSerialState(state(), aliases, 1, '沈见微被叫作沈老师，王岚也称沈老师。').issues.some(issue => issue.code === 'ALIAS_CONFLICT'))
})

test('a character ID keeps its canonical name while an evidenced alias can be added', () => {
  const previous = state()
  previous.lastReviewedChapter = 1
  previous.characters.push({ id: 'boss', name: '沈见微', aliases: [], role: '财务主管', evidence: e(1, '沈见微') })
  const renamed = structuredClone(previous)
  renamed.characters[0].name = '沈见薇'
  renamed.characters[0].evidence = e(2, '沈见薇签收了凭证')
  const rejected = mergeSerialState(previous, renamed, 2, '沈见薇签收了凭证。')
  assert.ok(rejected.issues.some(issue => issue.code === 'NAME_CONFLICT'))
  assert.equal(rejected.state.characters[0].name, '沈见微')
  const aliased = structuredClone(previous)
  aliased.characters[0].aliases = ['沈老师']
  aliased.characters[0].evidence = e(2, '沈见微被叫作沈老师')
  const accepted = mergeSerialState(previous, aliased, 2, '沈见微被叫作沈老师。')
  assert.deepEqual(accepted.issues, [])
  assert.deepEqual(accepted.state.characters[0].aliases, ['沈老师'])
})

test('unpaid promise and fifth chapter arc are blocked; evidenced payoff passes', () => {
  const previous = state()
  previous.lastReviewedChapter = 4
  previous.promises.push({ id: 'meeting', dueChapter: 5, description: '周一三方会议', evidence: e(2, '周一三方会议') })
  const proposed = structuredClone(previous)
  const failed = mergeSerialState(previous, proposed, 5, '林晚走出办公室。')
  assert.ok(failed.issues.some(issue => issue.code === 'OVERDUE_PROMISE'))
  assert.ok(failed.issues.some(issue => issue.code === 'LOCAL_ARC_OPEN'))
  proposed.promises[0].resolvedBy = e(5, '三方签字确认')
  proposed.localArc.resolvedBy = e(5, '书面责任说明已经送达')
  const passed = mergeSerialState(previous, proposed, 5, '三方签字确认。书面责任说明已经送达。')
  assert.equal(passed.issues.length, 0)
  assert.equal(passed.state.lastReviewedChapter, 5)
  const sampleState = state()
  sampleState.lastReviewedChapter = 4
  assert.ok(mergeSerialState(sampleState, structuredClone(sampleState), 5, chapters[4]).issues.some(issue => issue.code === 'LOCAL_ARC_OPEN'))
})

test('a fulfilled promise keeps its original resolution evidence', () => {
  const previous = state()
  previous.lastReviewedChapter = 1
  previous.promises.push({ id: 'meeting', dueChapter: 1, description: '交付会议纪要', evidence: e(1, '交付会议纪要'), resolvedBy: e(1, '会议纪要已经签收') })
  const changed = structuredClone(previous)
  changed.promises[0].resolvedBy = e(2, '会议纪要今天签收')
  const rejected = mergeSerialState(previous, changed, 2, '会议纪要今天签收。')
  assert.ok(rejected.issues.some(issue => issue.code === 'PROMISE_RESOLUTION_CONFLICT'))
  assert.deepEqual(rejected.state.promises[0].resolvedBy, e(1, '会议纪要已经签收'))
  const repeated = mergeSerialState(previous, structuredClone(previous), 2, '我继续核对新材料。')
  assert.deepEqual(repeated.issues, [])
  assert.deepEqual(repeated.state.promises[0].resolvedBy, e(1, '会议纪要已经签收'))
})

test('failed or missing review cannot pass; legal first-person chapter has no deterministic issue', () => {
  assert.equal(checkNeedsRevision({ reviewStatus: 'incomplete', final_score: 100 }), true)
  assert.equal(checkNeedsRevision({ final_score: 100, continuityIssues: [{ code: 'POV_SWITCH', detail: '切换', blocking: true }] }), true)
  assert.equal(checkNeedsRevision({ reviewStatus: 'complete', final_score: 90, evaluations: [], literaryScores: { prose: 82, continuity: 90, plotProgress: 85 }, continuityIssues: [], plotEvidence: { quote: '我核对凭证', resolvedPromises: [] } }), false)
  const legal = '我在周六核对完原始凭证。沈见微收到更正表后，签字确认了数据。'
  assert.deepEqual(inspectChapter(legal, state(), 1), [])
})

test('a 100-point model score with false plot evidence cannot pass', () => {
  const result = { final_score: 100, evaluations: [], feedback: '好', literaryScores: { prose: 100, continuity: 100, plotProgress: 100 }, plotEvidence: { quote: '已经兑现所有承诺', resolvedPromises: [] } }
  // An unverifiable plot quote blanks out instead of throwing; the route then
  // reports the missing progression, so the review still cannot pass.
  assert.equal(validateEvalEvidence(result, '我核对了凭证。').plotEvidence.quote, '')
  assert.equal(checkNeedsRevision({ ...result, plotEvidence: undefined }), true)
  const valid = { ...result, plotEvidence: { quote: '我核对了凭证', resolvedPromises: [] } }
  assert.equal(validateEvalEvidence(valid, '我核对了凭证。').final_score, 100)
  assert.throws(() => validateEvalEvidence({ ...valid, literaryScores: { prose: 100 } }, '我核对了凭证。'), /Incomplete evaluation evidence/)
  const punctuationDrift = { ...valid, plotEvidence: { quote: '我核对了凭证。', resolvedPromises: [], localArcPayoffQuote: '核对了凭证' } }
  assert.ok('“我核对了凭证。”她说。'.includes(validateEvalEvidence(punctuationDrift, '“我核对了凭证。”她说。').plotEvidence.quote))
  const mistakenName = { ...valid, plotEvidence: { quote: '许建国说：“华维那笔，我们回去做笔迹鉴定，结果出来再联系你。”', resolvedPromises: [] } }
  const actualText = '许建华说：“华维那笔，我们回去做笔迹鉴定，结果出来再联系你。”'
  assert.equal(validateEvalEvidence(mistakenName, actualText).plotEvidence.quote, '华维那笔，我们回去做笔迹鉴定，结果出来再联系你')
  // An unfindable arc payoff drops instead of failing the review.
  assert.equal(validateEvalEvidence({ ...valid, plotEvidence: { quote: '我核对了凭证', resolvedPromises: [], localArcPayoffQuote: '并未出现的目标兑现' } }, '我核对了凭证。').plotEvidence.localArcPayoffQuote, undefined)
})

test('paragraph comments point to a quote in the numbered paragraph; unverifiable ones drop', () => {
  const content = '第一段写了特定事件。\n\n第二段写了另一件事。'
  const base = {
    final_score: 90, evaluations: [], feedback: '第二段需要具体化。',
    literaryScores: { prose: 80, continuity: 90, plotProgress: 85 },
    plotEvidence: { quote: '第一段写了特定事件', resolvedPromises: [] },
  }
  const comment = { paragraph: 2, quote: '第二段写了另一件事', issue: '事件没有结果', suggestion: '写出结果', severity: 'major' }
  const reviewed = validateEvalEvidence({ ...base, paragraphComments: [comment] }, content)
  assert.equal(reviewed.paragraphComments[0].paragraph, 2)
  // A comment pointing at the wrong paragraph, or quoting text the paragraph
  // does not contain, is advisory and unverifiable: it is dropped rather than
  // rejecting the whole review. Plot evidence stays the strict gate.
  assert.deepEqual(validateEvalEvidence({ ...base, paragraphComments: [{ ...comment, paragraph: 1 }] }, content).paragraphComments, [])
  assert.deepEqual(validateEvalEvidence({ ...base, paragraphComments: [{ ...comment, quote: '正文没有的内容' }] }, content).paragraphComments, [])
})

test('a missed user requirement blocks approval even with a high score', () => {
  assert.equal(checkNeedsRevision({ reviewStatus: 'complete', final_score: 100,
    requestAdherence: { followed: false, detail: '主角没有按设定说明动机。' },
    plotEvidence: { quote: '正文', resolvedPromises: [] } }), true)
})

test('serial chapter review requires exact evidence for the goal, every beat, and every payoff', () => {
  const content = 'I found the signed ledger. I matched the entries against the bank copy. The missing transfer was confirmed.'
  const plan = { objective: 'confirm the missing transfer', beats: ['find the signed ledger', 'compare both copies'], requiredPayoffs: ['identify the missing transfer'] }
  const result = {
    final_score: 100, evaluations: [], feedback: 'Consistent.',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: 'I found the signed ledger', resolvedPromises: [] },
    planEvidence: {
      objectiveQuote: 'The missing transfer was confirmed',
      beats: [
        { beat: plan.beats[0], quote: 'I found the signed ledger' },
        { beat: plan.beats[1], quote: 'I matched the entries against the bank copy' },
      ],
      requiredPayoffs: [{ payoff: plan.requiredPayoffs[0], quote: 'The missing transfer was confirmed' }],
    },
  }
  assert.ok(validateEvalEvidence(result, content, plan).planEvidence)
  const unmet = structuredClone(result)
  unmet.planEvidence.objectiveQuote = ''
  unmet.planEvidence.beats[1].quote = ''
  const checked = validateEvalEvidence(unmet, content, plan)
  const { missingPlanEvidenceIssues } = loadTS('src/lib/eval-judge.ts')
  const issues = missingPlanEvidenceIssues(plan, checked.planEvidence)
  assert.deepEqual(issues.map(issue => issue.detail), [plan.objective, plan.beats[1]].map(item => `本章计划缺少完成证据：${item}`))
  assert.equal(checkNeedsRevision({ ...checked, reviewStatus: 'complete', continuityIssues: issues }), false)
  // A dropped or paraphrased entry reports its plan item as unfulfilled
  // instead of failing the review; only exact-text entries carry quotes.
  const missing = structuredClone(result)
  missing.planEvidence.beats.pop()
  const healedMissing = validateEvalEvidence(missing, content, plan)
  assert.deepEqual(healedMissing.planEvidence.beats[1], { beat: plan.beats[1], quote: '' })
  const fabricated = structuredClone(result)
  fabricated.planEvidence.requiredPayoffs[0].quote = 'The report was filed.'
  const healedFabricated = validateEvalEvidence(fabricated, content, plan)
  assert.equal(healedFabricated.planEvidence.requiredPayoffs[0].quote, '')
  const paraphrased = structuredClone(result)
  paraphrased.planEvidence.beats[0] = { beat: 'find the ledger in the vault', quote: 'I found the signed ledger' }
  const healedParaphrased = validateEvalEvidence(paraphrased, content, plan)
  assert.deepEqual(healedParaphrased.planEvidence.beats[0], { beat: plan.beats[0], quote: '' })
  // A reordered but exact entry still carries its own verified quote.
  const reordered = structuredClone(result)
  reordered.planEvidence.beats.reverse()
  const healedReordered = validateEvalEvidence(reordered, content, plan)
  assert.deepEqual(healedReordered.planEvidence.beats.map(item => item.quote),
    ['I found the signed ledger', 'I matched the entries against the bank copy'])
  const whitespace = structuredClone(result)
  whitespace.planEvidence.objectiveQuote = ' '
  assert.equal(validateEvalEvidence(whitespace, content, plan).planEvidence.objectiveQuote, '')
  const { planEvidence: omitted, ...withoutPlan } = result
  const unverified = validateEvalEvidence(withoutPlan, content, plan)
  const advisory = missingPlanEvidenceIssues(plan, unverified.planEvidence)
  assert.equal(advisory.length, 1 + plan.beats.length + plan.requiredPayoffs.length)
  assert.ok(advisory.every(issue => issue.blocking === false))
  assert.equal(unverified.planEvidence.objectiveQuote, '')
  const legacyNonSerial = { ...result, planEvidence: undefined }
  assert.equal(validateEvalEvidence(legacyNonSerial, content).final_score, 100)
})

test('evaluation route reports model failure as incomplete and requiring revision', async () => {
  let released = 0
  const { POST } = loadTS('src/app/api/evaluate/route.ts', {
    ai: { ...require('ai'), streamText: () => { throw new Error('timeout') } },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('must not write receipt') } },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released++ } }) },
  })
  const response = await POST(new Request('http://localhost/api/evaluate', { method: 'POST', body: JSON.stringify({ text: '足够长的合法章节正文，等待评审失败返回。' }) }))
  const result = await response.json()
  assert.equal(result.reviewStatus, 'incomplete')
  assert.equal(result.needsRevision, true)
  assert.ok(result.continuityIssues.some(issue => issue.code === 'REVIEW_FAILED'))
  assert.equal(released, 1)
})

test('punctuation-only quote drift resolves to an exact unique source span', () => {
  const content = '她说：“明天早上，交到人事部存档。”我点头。'
  const delta = { characters: [], facts: [{ key: 'deadline', value: '明早交人事部', evidence: e(1, '明天早上，交到人事部存档。') }], timeline: [], promises: [], unresolved: [], futurePlans: [] }
  const normalized = canonicalizeSerialDelta(delta, 1, content)
  assert.ok(content.includes(normalized.facts[0].evidence.quote))
  assert.equal(mergeSerialState(state(), { ...state(), facts: normalized.facts }, 1, content).issues.length, 0)
  const invented = canonicalizeSerialDelta({ ...delta, facts: [{ ...delta.facts[0], evidence: e(1, '明天中午交到人事部存档') }] }, 1, content)
  assert.ok(mergeSerialState(state(), { ...state(), facts: invented.facts }, 1, content).issues.some(issue => issue.code === 'UNSUPPORTED_FACT'))
  const splitDialogue = '“这笔不是你改的。”他说，“是华东区那边的销售助理改的，用你的账号登录系统。”'
  const joinedQuote = '这笔不是你改的。是华东区那边的销售助理改的，用你的账号登录系统。'
  const joined = canonicalizeSerialDelta({ ...delta, facts: [{ ...delta.facts[0], evidence: e(1, joinedQuote) }] }, 1, splitDialogue)
  assert.ok(splitDialogue.includes(joined.facts[0].evidence.quote))
  assert.match(joined.facts[0].evidence.quote, /销售助理/)
  const splitPromise = '“下周处分下来之后，”他说，“你要写一份正式的处理结果，交到人事部存档。”'
  const paraphrased = '下周处分下来之后，他说，你要写一份正式的处理结果，交到人事部存档。'
  const normalizedPromise = canonicalizeSerialDelta({ ...delta, facts: [{ ...delta.facts[0], evidence: e(1, paraphrased) }] }, 1, splitPromise)
  assert.ok(splitPromise.includes(normalizedPromise.facts[0].evidence.quote))
  assert.match(normalizedPromise.facts[0].evidence.quote, /交到人事部存档/)
})

test('full-book audit rejects the sample and accepts a coherent five-chapter arc', () => {
  const draft = state()
  draft.lastReviewedChapter = 5
  assert.ok(auditSerialBook(draft, chapters).some(issue => issue.code === 'POV_SWITCH'))
  assert.ok(auditSerialBook(draft, chapters).some(issue => issue.code === 'DAY_CONFLICT'))
  assert.ok(auditSerialBook(draft, chapters).some(issue => issue.code === 'LOCAL_ARC_OPEN'))
  const legal = [
    '我在周一发现报表出错，决定核对。',
    '我在周二查到原始凭证，列出差额。',
    '我在周三找同事核实，确认责任。',
    '我在周四提交更正表，收到回执。',
    '我在周五拿到书面处理决定，数据更正已经生效。',
  ]
  draft.localArc.resolvedBy = e(5, '数据更正已经生效')
  assert.deepEqual(auditSerialBook(draft, legal), [])
})

test('explicit tomorrow obligations are retained even when a model omits them', () => {
  const text = '“明天早上七点，把更正表放在我桌上。”她说。'
  const result = mergeSerialState(state(), state(), 1, text)
  assert.equal(result.state.promises.length, 1)
  assert.equal(result.state.promises[0].dueChapter, 2)
  assert.ok(result.state.promises[0].evidence.quote.includes('放在我桌上'))
  assert.equal(reconcileExplicitCommitments(result.state, 1, text).promises.length, 1)
  const english = mergeSerialState(state(), state(), 1, '“I’ll submit the corrected report tomorrow.” she said. I promise to deliver the signed copy.')
  assert.equal(english.state.promises.length, 2)
  assert.ok(english.state.promises.some(item => item.evidence.quote.includes('tomorrow')))
  assert.ok(english.state.promises.some(item => item.evidence.quote.includes('promise')))
})

test('future chapter plans extend the book without rewriting approved plans', () => {
  const previous = state()
  const extracted = applySerialDelta(previous, SerialDeltaSchema.parse({ futurePlans: [
    { chapter: 2, objective: '模型试图改写既定计划', beats: ['改写'], requiredPayoffs: [] },
    { chapter: 6, objective: '处理新线索', beats: ['核对线索'], requiredPayoffs: [] },
  ] }))
  assert.deepEqual(extracted.chapterPlans.find(plan => plan.chapter === 2), previous.chapterPlans.find(plan => plan.chapter === 2))
  assert.equal(extracted.chapterPlans.length, 6)
  assert.equal(mergeSerialState(previous, extracted, 1, '我核对了第一章的文件。').issues.length, 0)
  const proposed = structuredClone(previous)
  proposed.chapterPlans.push({ chapter: 6, objective: '处理新线索', beats: ['核对线索'], requiredPayoffs: [] })
  const accepted = mergeSerialState(previous, proposed, 1, '我核对了第一章的文件。')
  assert.equal(accepted.state.chapterPlans.length, 6)
  proposed.chapterPlans[0].objective = '偷偷改写首章目标'
  assert.ok(mergeSerialState(previous, proposed, 1, '我核对了第一章的文件。').issues.some(issue => issue.code === 'PLAN_CHANGED'))
})

test('a resolved thread leaves the open list only with chapter evidence', () => {
  const previous = state()
  previous.lastReviewedChapter = 1
  previous.unresolved.push({ key: 'missing-voucher', value: '原始凭证缺失', evidence: e(1, '原始凭证缺失') })
  const delta = SerialDeltaSchema.parse({ resolvedThreads: [{ key: 'missing-voucher', resolvedBy: e(2, '找到原始凭证') }] })
  const proposed = applySerialDelta(previous, delta)
  const accepted = mergeSerialState(previous, proposed, 2, '我找到原始凭证。')
  assert.equal(accepted.issues.length, 0)
  assert.equal(accepted.state.unresolved.length, 0)
  assert.equal(accepted.state.resolvedThreads.length, 1)
  const rejected = mergeSerialState(previous, proposed, 2, '我继续查找。')
  assert.ok(rejected.issues.some(issue => issue.code === 'UNSUPPORTED_THREAD_RESOLUTION'))
})

test('a closing chapter may resolve more than six existing threads', () => {
  const resolvedThreads = Array.from({ length: 7 }, (_, index) => ({ key: `thread-${index}`, resolvedBy: e(5, `线索${index}已经查清`) }))
  assert.equal(SerialDeltaSchema.parse({ resolvedThreads }).resolvedThreads.length, 7)
})

test('evidenced progress updates an open question without rewriting established facts', () => {
  const previous = state()
  previous.lastReviewedChapter = 1
  previous.unresolved.push({ key: 'signature', value: '签名比对尚未完成', evidence: e(1, '签名比对尚未完成') })
  previous.facts.push({ key: 'sealed', value: '原件已经封存', evidence: e(1, '原件已经封存') })
  const progress = { key: 'signature', value: '比对确认非本人笔迹，仿写者仍待核实', evidence: e(2, '签名不是本人笔迹') }
  const delta = SerialDeltaSchema.parse({ unresolved: [progress] })
  const merged = mergeSerialState(previous, applySerialDelta(previous, delta), 2, '签名不是本人笔迹，仿写者仍待核实。')
  assert.deepEqual(merged.issues, [])
  assert.deepEqual(merged.state.unresolved, [progress])
  assert.deepEqual(merged.state.facts, previous.facts)
  assert.equal(merged.state.lastReviewedChapter, 2)
  assert.equal(previous.unresolved[0].value, '签名比对尚未完成')

  const unsupported = mergeSerialState(previous, applySerialDelta(previous, delta), 2, '比对结果尚未得出。')
  assert.ok(unsupported.issues.some(issue => issue.code === 'UNSUPPORTED_FACT'))
  assert.deepEqual(unsupported.state.unresolved, previous.unresolved)

  const contradiction = SerialDeltaSchema.parse({ facts: [{ key: 'sealed', value: '原件未封存', evidence: e(2, '原件未封存') }] })
  assert.ok(mergeSerialState(previous, applySerialDelta(previous, contradiction), 2, '原件未封存。').issues.some(issue => issue.code === 'FACT_CONFLICT' && issue.blocking))
})

test('resolution takes precedence over duplicate progress and preserves the opening evidence', () => {
  const previous = state()
  previous.lastReviewedChapter = 1
  const open = { key: 'signature', value: '签名来源待查', evidence: e(1, '签名来源待查') }
  previous.unresolved.push(open)
  const delta = SerialDeltaSchema.parse({
    unresolved: [{ key: 'signature', value: '签名来源已经查清', evidence: e(2, '签名系同事代签') }],
    resolvedThreads: [{ key: 'signature', resolvedBy: e(2, '签名系同事代签') }],
  })
  const merged = mergeSerialState(previous, applySerialDelta(previous, delta), 2, '签名系同事代签。')
  assert.deepEqual(merged.issues, [])
  assert.deepEqual(merged.state.unresolved, [])
  assert.deepEqual(merged.state.resolvedThreads[0].openedBy, open.evidence)
  assert.equal(merged.state.resolvedThreads[0].value, open.value)

  const later = SerialDeltaSchema.parse({ unresolved: delta.unresolved })
  assert.deepEqual(mergeSerialState(merged.state, applySerialDelta(merged.state, later), 3, '签名系同事代签。').state.unresolved, [])
})

test('evaluation retries invalid evidence once and never accepts an unverified review', async () => {
  const { EDITORIAL_RULES } = loadTS('src/lib/eval-judge.ts')
  const content = '我核对了凭证，并把签字材料交给同事。'
  const valid = {
    final_score: 100, feedback: '评审完成。',
    evaluations: EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '合格', deduction: 0 })),
    literaryScores: { prose: 90, continuity: 90, plotProgress: 90 },
    plotEvidence: { quote: '我核对了凭证', resolvedPromises: [] },
    requestAdherence: { followed: true, detail: '已核查设定。' }, paragraphComments: [],
  }
  for (const recover of [true, false]) {
    const prompts = []
    let released = 0
    // Missing required plot findings trigger the correction retry.
    const invalid = { ...valid, plotEvidence: undefined }
    const { POST } = loadTS('src/app/api/evaluate/route.ts', {
      ai: { ...require('ai'), streamText: options => {
        prompts.push(options.prompt)
        const output = recover && prompts.length === 2 ? valid : invalid
        return { text: Promise.resolve(JSON.stringify(output)), usage: Promise.resolve({}), finishReason: Promise.resolve('stop') }
      } },
      '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
      '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
      '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('must not write receipt') } },
      '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released++ } }) },
    })
    const response = await POST(new Request('http://localhost/api/evaluate', { method: 'POST', body: JSON.stringify({ text: content }) }))
    const result = await response.json()
    assert.equal(prompts.length, 2)
    assert.match(prompts[1], /重试提醒/)
    assert.equal(result.reviewStatus, 'incomplete') // no story context was provided
    assert.equal(result.needsRevision, true)
    assert.equal(result.errorCode, recover ? undefined : 'REVIEW_INVALID_EVIDENCE')
    if (recover) assert.equal(result.plotEvidence.quote, '我核对了凭证')
    assert.equal(released, 1)
  }
})

test('themeDirectiveContentKeywords returns keywords for known directive IDs', () => {
  const discipline = themeDirectiveContentKeywords('discipline-scene')
  assert.ok(discipline.length > 0)
  assert.ok(discipline.includes('惩'))
  assert.ok(discipline.includes('管教'))
  const shame = themeDirectiveContentKeywords('shame-tension')
  assert.ok(shame.includes('羞'))
  const exposure = themeDirectiveContentKeywords('exposure-detail')
  assert.ok(exposure.includes('脱'))
  assert.deepEqual(themeDirectiveContentKeywords('unknown-directive'), [])
})

test('inspectChapter flags missing every-frequency theme directive content', () => {
  const s = state()
  s.themeDirectives = [
    { id: 'discipline-scene', description: '每章须包含训诫情节', frequency: 'every' },
    { id: 'shame-tension', description: '保持羞耻感描写', frequency: 'most' },
  ]
  const noSP = '我在办公室整理文件，核对了报表。同事送来一杯咖啡。'
  const issues = inspectChapter(noSP, s, 1)
  assert.ok(issues.some(i => i.code === 'MISSING_THEME_DIRECTIVE'))
  const missedDirective = issues.find(i => i.code === 'MISSING_THEME_DIRECTIVE')
  assert.equal(missedDirective.blocking, false)
  assert.ok(missedDirective.detail.includes('训诫'))

  const withSP = '我因为迟到受到了惩罚。管教的规矩不能违反。'
  const noIssues = inspectChapter(withSP, s, 1)
  assert.ok(!noIssues.some(i => i.code === 'MISSING_THEME_DIRECTIVE'))
})

test('inspectChapter does not flag most-frequency directives', () => {
  const s = state()
  s.themeDirectives = [
    { id: 'shame-tension', description: '保持羞耻感描写', frequency: 'most' },
  ]
  const noShame = '我在办公室整理文件。'
  assert.ok(!inspectChapter(noShame, s, 1).some(i => i.code === 'MISSING_THEME_DIRECTIVE'))
})
