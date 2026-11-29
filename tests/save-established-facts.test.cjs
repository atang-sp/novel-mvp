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
    assert.equal(step, 'review')
    const prompt = body.messages.find(row => row.role === 'user').content
    const checklist = JSON.parse(prompt.split('[逐条核查清单]\n')[1].split('\n')[0])
    const content = JSON.stringify({
      literaryScores: { prose: 80, continuity: 80, plotProgress: 80 },
      feedback: '质检完成。',
      paragraphComments: [], paragraphScores: [],
      plotEvidence: { quote: evidence, resolvedPromises: [] },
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
  assert.equal(row.modelCalls, 1)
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
  assert.equal(row.modelCalls, 1)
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
    { before: { source: 'earlierText', quote: '她用绿色蜡封信', subjectQuote: '信', stateQuote: '绿色' },
      after: { quote: '她留下的信封上凝着绿色的封蜡', subjectQuote: '信封', stateQuote: '绿色' },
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
    assert.equal(row.modelCalls, 1)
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
