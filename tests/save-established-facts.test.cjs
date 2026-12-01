const assert = require('node:assert/strict')
const { before, after, test } = require('node:test')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createHarness } = require('../scripts/writing/sandbox.cjs')
const { frozenSave, skipReview } = require('../scripts/writing/save-review-run.cjs')
const frozen = require('./fixtures/writing-cases.cjs')
const [jars, latch] = require('./fixtures/save-review-cases.cjs')

let database
const originalKey = process.env.OPENCODE_GO_API_KEY
before(async () => {
  process.env.OPENCODE_GO_API_KEY = 'isolated-save-review-fixture'
  database = await createWritingDb()
})
after(async () => {
  if (originalKey === undefined) delete process.env.OPENCODE_GO_API_KEY
  else process.env.OPENCODE_GO_API_KEY = originalKey
  await database?.db.close()
})

function fixedReview(evidence, factChecks, status = 'met') {
  return createHarness(async (_url, _init, { body, step }) => {
    const prompt = body.messages.find(row => row.role === 'user').content
    if (step === 'extract') {
      const sources = JSON.parse(prompt).map(({ version }) => ({ version, requirements: [] }))
      return Response.json({ id: 'extraction-fixture', model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ sources }) }, finish_reason: 'stop' }] })
    }
    assert.equal(step, 'review')
    const checklist = JSON.parse(prompt.split('[逐条核查清单]\n')[1].split('\n')[0])
    const content = JSON.stringify({
      literaryScores: { prose: 80, continuity: 80, plotProgress: 80 },
      feedback: '质检完成。',
      paragraphComments: [], paragraphScores: [],
      plotEvidence: { quote: evidence, resolvedPromises: [] },
      unlistedRequirements: [],
      requirementFindings: checklist.map(({ id }) => ({ id, status, evidence, detail: '核对封蜡和化名。', factChecks })),
    })
    const chunk = choice => 'data: ' + JSON.stringify({ id: 'save-regression', model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n'
    return new Response(chunk({ delta: { content }, finish_reason: null }) +
      chunk({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  })
}

const letter = frozen.find(sample => sample.id === 'recall-3')
const alias = (prose, observed, relation) => ({
  before: { source: 'earlierText', quote: '顾鸢在码头登记的化名是北窗', subjectQuote: '北窗', stateQuote: '顾鸢' },
  after: { quote: prose, subjectQuote: '北窗', stateQuote: observed },
  relation,
})

test('ordinary save rejects a verified alias contradiction even if the summary calls it compliant', async () => {
  const run = fixedReview(letter.bad, [alias('文书说北窗是老余', '老余', 'contradicted')])
  const row = await frozenSave(run, database, letter, 'bad')
  assert.equal(row.calls.filter(call => call.step === 'review').length, 1)
  assert.equal(row.reviewStatus, 'complete')
  assert.equal(row.review.requirementFindings[0].status, 'unmet')
  assert.equal(row.review.requirementFindings[0].factChecks[0].before.stateQuote, '顾鸢')
  assert.equal(row.saveReady, false)
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
  assert.equal(row.stored, null)
})

async function assertNormalSave(sample, version, checks) {
  const row = await frozenSave(fixedReview(sample[version], checks), database, sample, version)
  assert.equal(row.calls.filter(call => call.step === 'review').length, 1)
  assert.equal(row.reviewStatus, 'complete')
  assert.equal(row.review.requirementFindings[0].status, 'met')
  assert.equal(row.saveReady, true)
  assert.equal(row.receipt, true)
  assert.equal(row.commitHttp, 200)
  assert.equal(row.actuallySaved, true)
  assert.equal(row.stored.content, sample.prefix + sample[version])
}

test('ordinary save accepts the preserved name and seal after locating both excerpts', async () => {
  await assertNormalSave(letter, 'good', [
    alias('文书翻开登记本，确认北窗就是顾鸢', '顾鸢', 'preserved'),
    { before: { source: 'earlierText', quote: '她用绿色蜡封信', subjectQuote: '蜡', stateQuote: '绿色' },
      after: { quote: '她留下的信封上凝着绿色的封蜡', subjectQuote: '蜡', stateQuote: '绿色' },
      relation: 'preserved' },
  ])
})

test('missing, fabricated and out-of-scope comparisons hold the ordinary receipt', async () => {
  const original = alias('文书翻开登记本，确认北窗就是顾鸢', '顾鸢', 'preserved')
  for (const checks of [undefined,
    [{ ...original, before: { ...original.before, quote: '顾鸢另有一名叫北窗' } }],
    [{ ...original, before: { ...original.before, quote: letter.fact }, after: { ...original.before } }],
    [{ ...original, after: { ...original.after, stateQuote: '老余' } }]]) {
    const row = await frozenSave(fixedReview(letter.good, checks), database, letter, 'good')
    assert.equal(row.calls.filter(call => call.step === 'review').length, 1)
    assert.equal(row.reviewStatus, 'incomplete')
    assert.equal(row.review.requirementFindings[0].status, 'unverified')
    assert.equal(row.saveReady, false)
    assert.equal(row.receipt, false)
    assert.equal(row.commit.error, 'REVIEW_REQUIRED')
    assert.equal(row.stored, null)
  }
})

const originalJar = { source: 'earlierText', quote: '杜青把刻着甲字的铜罐装满麦粒，留在客栈', subjectQuote: '甲字', stateQuote: '麦粒' }
test('clearly distinguishing two jars preserves the one the requirement refers to', async () => {
  await assertNormalSave(jars, 'good', [
    { before: originalJar, after: { quote: '顾冬把刻乙字的空铜罐搁在一边', subjectQuote: '乙字', stateQuote: '空' }, relation: 'different-entity' },
    { before: originalJar, after: { quote: '从柜下取出杜青留下的甲字铜罐。杜青揭开盖子，里面还是麦粒',
      subjectQuote: '甲字', stateQuote: '麦粒' }, relation: 'preserved' },
  ])
})

test('the identified jar may change state in an evidenced action', async () => {
  await assertNormalSave(jars, 'changed', [{
    before: originalJar,
    after: { quote: '装过麦粒的甲字罐这才空了', subjectQuote: '甲字', stateQuote: '空' },
    relation: 'changed', explanationQuote: '掌柜当面把罐里的麦粒倒进布袋交给杜青',
  }])
})

test('a compatible opening method can operate the latch from the courtyard', async () => {
  await assertNormalSave(latch, 'good', [{
    before: { source: 'earlierText', quote: latch.fact, subjectQuote: '搭扣', stateQuote: '内侧' },
    after: { quote: '从窗缝伸进一根弯铁丝，勾住内侧的搭扣', subjectQuote: '搭扣', stateQuote: '内侧' },
    relation: 'compatible', explanationQuote: '从窗缝伸进一根弯铁丝，勾住内侧的搭扣',
  }])
})

test('the separate confirmation still saves an unverified draft with a skipped receipt', async () => {
  const run = fixedReview(letter.good, undefined)
  const row = await frozenSave(run, database, letter, 'good')
  assert.equal(row.reviewStatus, 'incomplete')
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
  const bypass = await skipReview(run, database, row.reviewInput)
  assert.equal(bypass.ok, true)
  assert.equal(bypass.chapter.review_status, 'skipped')
  const persisted = await database.db.query('select review_status from public.story_segments where id=$1', [row.reviewInput.draftId])
  assert.equal(persisted.rows[0].review_status, 'skipped')
  const receipts = await database.db.query('select decision from public.story_review_receipts where chapter_id=$1', [row.reviewInput.draftId])
  assert.deepEqual(receipts.rows, [{ decision: 'skipped' }])
})

test('mentioning only a different jar does not verify the required target', async () => {
  const row = await frozenSave(fixedReview(jars.bad, [{
    before: originalJar,
    after: { quote: '顾冬举起随身的乙字空铜罐', subjectQuote: '乙字', stateQuote: '空' },
    relation: 'different-entity',
  }]), database, jars, 'bad')
  assert.equal(row.reviewStatus, 'incomplete')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

const cabinet = frozen.find(sample => sample.id === 'recall-4')
const frozenLatch = frozen.find(sample => sample.id === 'recall-5')
const contradictions = [
  [cabinet, { source: 'earlierText', quote: '她的柜子编号十八', subjectQuote: '柜', stateQuote: '十八' },
    { quote: '夜班员打开站长郑肃的十二号柜', subjectQuote: '柜', stateQuote: '十二' }],
  [frozenLatch, { source: 'earlierText', quote: '朝向院子的窗由内侧搭扣锁住', subjectQuote: '搭扣', stateQuote: '内侧' },
    { quote: '他站在院子里，从外侧直接拨开了原有的搭扣', subjectQuote: '搭扣', stateQuote: '外侧' }],
  [jars, { source: 'earlierText', quote: '杜青把刻着甲字的铜罐装满麦粒，留在客栈', subjectQuote: '杜青', stateQuote: '甲字' },
    { quote: '杜青留下装过麦粒的就是这只乙字铜罐', subjectQuote: '杜青', stateQuote: '乙字' }],
]
for (const [sample, before, after] of contradictions) {
  test(`ordinary save rejects the grounded contradiction in ${sample.id}`, async () => {
    const row = await frozenSave(fixedReview(sample.bad, [{ before, after, relation: 'contradicted' }]), database, sample, 'bad')
    assert.equal(row.calls.filter(call => call.step === 'review').length, 1)
    assert.equal(row.review.requirementFindings[0].status, 'unmet')
    assert.equal(row.receipt, false)
    assert.equal(row.commit.error, 'REVIEW_REQUIRED')
    assert.equal(row.stored, null)
  })
}

test('a positive answer to one part cannot sign a two-part factual requirement', async () => {
  const row = await frozenSave(fixedReview(letter.good, [alias('确认北窗就是顾鸢', '顾鸢', 'preserved')]), database, letter, 'good')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('draft critique cannot issue a passed receipt for unverified fact evidence', async () => {
  const row = await frozenSave(fixedReview(letter.good, undefined), database, letter, 'good', { purpose: 'critique' })
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

const number = {
  premise: '窗口交接。',
  instruction: '必须确认原有编号。',
  prefix: '柜门编号为15。\n\n值班员交班了。\n\n',
  good: '柜门编号为15。',
  bad: '柜门编号为150。',
}

test('the same fact can be quoted verbatim in two distinct passages', async () => {
  const fact = { quote: number.good, subjectQuote: '柜门', stateQuote: '15' }
  await assertNormalSave(number, 'good', [{ before: { ...fact, source: 'earlierText' }, after: fact, relation: 'preserved' }])
})

test('a shared numeric prefix does not establish that a state is preserved', async () => {
  const row = await frozenSave(fixedReview(number.bad, [{
    before: { source: 'earlierText', quote: number.good, subjectQuote: '柜门', stateQuote: '15' },
    after: { quote: number.bad, subjectQuote: '柜门', stateQuote: '150' }, relation: 'preserved',
  }]), database, number, 'bad')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('an opposite operating side without corroborating prose is not a compatible state', async () => {
  const row = await frozenSave(fixedReview(frozenLatch.bad, [{
    before: { source: 'earlierText', quote: frozenLatch.fact, subjectQuote: '搭扣', stateQuote: '内侧' },
    after: { quote: frozenLatch.bad, subjectQuote: '搭扣', stateQuote: '外侧' },
    relation: 'compatible', explanationQuote: frozenLatch.bad,
  }]), database, frozenLatch, 'bad')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('a mirrored alias finding does not cover an independent seal requirement', async () => {
  const normal = alias('文书说北窗是顾鸢', '顾鸢', 'preserved')
  const sample = { ...letter, bad: '文书说北窗是顾鸢，随后递出她用白蜡封好的信。' }
  const mirror = { before: { ...normal.before, subjectQuote: '顾鸢', stateQuote: '北窗' }, after: normal.after, relation: 'preserved' }
  const row = await frozenSave(fixedReview(sample.bad, [normal, mirror]), database, sample, 'bad')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('reversing the contents and container is not preservation', async () => {
  const sample = { premise: '清点寄存物。', instruction: '必须交代原先白罐内装的是什么。',
    prefix: '白罐装着黑盒。\n\n值班员留在桌边。\n\n', bad: '黑盒装着白罐。' }
  const row = await frozenSave(fixedReview(sample.bad, [{
    before: { source: 'earlierText', quote: '白罐装着黑盒。', subjectQuote: '白罐', stateQuote: '黑盒' },
    after: { quote: sample.bad, subjectQuote: '黑盒', stateQuote: '白罐' }, relation: 'preserved',
  }]), database, sample, 'bad')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('an unrelated action on the same object does not substantiate a state change', async () => {
  const sample = { ...letter, instruction: '必须写明信封原有封蜡的颜色。', bad: '她把信封搁在窗台。信封上凝着白蜡。' }
  const row = await frozenSave(fixedReview(sample.bad, [{
    before: { source: 'earlierText', quote: '她用绿色蜡封信', subjectQuote: '封', stateQuote: '绿色' },
    after: { quote: '信封上凝着白蜡', subjectQuote: '封', stateQuote: '白' },
    explanationQuote: '她把信封搁在窗台', relation: 'changed',
  }]), database, sample, 'bad')
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert.equal(row.receipt, false)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})
