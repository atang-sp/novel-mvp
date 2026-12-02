const assert = require('node:assert/strict')
const { beforeEach, afterEach, test } = require('node:test')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { seedCase, generate, reviewGenerated, fixtureRun, promptOf } = require('../scripts/writing/creation-engine-p0-run.cjs')
const { oldPlan, replacement, due, redirect, brassFact, recall } = require('./fixtures/creation-engine-p0.cjs')

let database
const originalKey = process.env.OPENCODE_GO_API_KEY
beforeEach(async () => {
  process.env.OPENCODE_GO_API_KEY = 'creation-engine-p0-fixture'
  database = await createWritingDb()
})
afterEach(async () => {
  if (originalKey === undefined) delete process.env.OPENCODE_GO_API_KEY
  else process.env.OPENCODE_GO_API_KEY = originalKey
  await database?.db.close()
})

test('natural chapter remainder redirects the real planning, writing and ordinary save requests', async () => {
  await seedCase(database, redirect)
  const run = fixtureRun(redirect)
  const writing = await generate(run, database, redirect)
  assert.equal(writing.http, 200)
  const review = await reviewGenerated(run, database, redirect, writing, redirect.good)
  const writer = promptOf(writing.calls.find(call => call.step === 'write'))
  const reviewer = promptOf(review.calls.find(call => call.step === 'review'))
  assert.deepEqual({
    planned: writing.calls.some(call => call.step === 'plan'),
    writingOldBeat: writer.includes(oldPlan.beats[1]),
    reviewingOldBeat: reviewer.includes(oldPlan.beats[1]),
    writingNewBeat: writer.includes(replacement.beats[0]),
    reviewingNewBeat: reviewer.includes(JSON.stringify(replacement.beats[0])),
    writingCompleted: writer.includes(redirect.prefix.trim()),
    retainedPayoff: reviewer.includes(oldPlan.requiredPayoffs[0]),
    independentPromise: reviewer.includes(due.description),
    saved: review.actuallySaved,
  }, {
    planned: true, writingOldBeat: false, reviewingOldBeat: false, writingNewBeat: true, reviewingNewBeat: true,
    writingCompleted: true, retainedPayoff: true, independentPromise: true, saved: true,
  })
})

test('the actual ordinary save request receives the same early brass-key fact as generation', async () => {
  await seedCase(database, recall)
  const run = fixtureRun(recall)
  const writing = await generate(run, database, recall)
  assert.equal(writing.http, 200)
  const review = await reviewGenerated(run, database, recall, writing, recall.good)
  assert.deepEqual({
    generationFact: promptOf(writing.calls.find(call => call.step === 'write')).includes(brassFact),
    reviewFact: promptOf(review.calls.find(call => call.step === 'review')).includes(brassFact),
    receipt: review.receipt,
    persisted: review.stored?.content ?? null,
  }, { generationFact: true, reviewFact: true, receipt: true, persisted: recall.prefix + recall.good })
})

function continuationHistory(writing, prefix, added, { throughEnd = false, paused = false } = {}) {
  const id = writing.input.requestId
  return {
    previousRequestId: id,
    promptRequestIds: [id],
    instructionState: {
      ranges: { [id]: { start: prefix.length, end: prefix.length + added.length } },
      ...(throughEnd && { continuationThroughEnd: [id] }),
      ...(paused && { unfinishedContinuation: id }),
    },
  }
}

test('the chapter-end plan survives cloud pause and resume, then applies to another continuation', async () => {
  await seedCase(database, redirect)
  const run = fixtureRun(redirect)
  const first = await generate(run, database, redirect)
  const text = redirect.prefix + redirect.good
  const history = continuationHistory(first, redirect.prefix, redirect.good, { throughEnd: true, paused: true })
  await database.writeDraft({ ...first.input, ...history, text })
  const { draft } = await (await run('draft', database, undefined)).json()
  assert.equal(draft.content, text)
  const continued = { ...history, instructionState: draft.instruction_state, promptRequestIds: draft.prompt_request_ids,
    continuation: draft.content, instruction: '继续写本章', supplementalInstruction: undefined }
  const resumed = await generate(run, database, redirect, continued)
  const another = await generate(run, database, redirect, { ...continued,
    instructionState: { ...draft.instruction_state, unfinishedContinuation: undefined },
    continuation: text + '\n\n' + redirect.good, previousRequestId: resumed.input.requestId,
    promptRequestIds: [...draft.prompt_request_ids, resumed.input.requestId],
  })
  for (const round of [resumed, another]) {
    assert.equal(round.http, 200)
    assert.deepEqual(round.calls.map(call => call.step), ['write'])
    const prompt = promptOf(round.calls[0])
    assert(prompt.includes(redirect.instruction))
    assert(prompt.includes(replacement.beats[0]))
    assert(!prompt.includes(oldPlan.beats[1]))
  }
})

test('a one-turn plan applies while interrupted and stops applying after that turn finishes', async () => {
  const sample = { ...redirect, instruction: '这一轮别去西门，只写东门的档袋交接。' }
  await seedCase(database, sample)
  const run = fixtureRun(sample)
  const first = await generate(run, database, sample)
  assert.equal(first.http, 200)
  const history = continuationHistory(first, sample.prefix, sample.good, { paused: true })
  const next = { ...history, continuation: sample.prefix + sample.good, instruction: '继续写本章',
    supplementalInstruction: undefined }
  const resumed = await generate(run, database, sample, next)
  assert.equal(resumed.http, 200)
  assert(promptOf(resumed.calls[0]).includes(replacement.beats[0]))
  const later = await generate(run, database, sample, { ...next, instructionState: { ...history.instructionState, unfinishedContinuation: undefined } })
  assert.equal(later.http, 200)
  const laterPrompt = promptOf(later.calls[0])
  assert(laterPrompt.includes(oldPlan.beats[1]))
  assert(!laterPrompt.includes(sample.instruction))
  assert(!laterPrompt.includes(JSON.stringify(replacement.beats[0])))
})

test('violating the new hard direction cannot obtain a receipt or commit', async () => {
  await seedCase(database, redirect)
  const run = fixtureRun(redirect)
  const first = await generate(run, database, redirect)
  const result = await reviewGenerated(run, database, redirect, first, redirect.bad)
  assert.equal(result.review.requirementFindings[0].status, 'unmet')
  assert.equal(result.receipt, false)
  assert.equal(result.commit.error, 'REVIEW_REQUIRED')
  assert.equal(result.stored, null)
})

test('explicit chapter-goal override also replaces the remainder during stage resume', async () => {
  await seedCase(database, redirect, { sequence: 1 })
  const run = fixtureRun(redirect)
  const output = await generate(run, database, redirect, {
    sequence: 1, stage: 2, context: redirect.prefix, partial: '',
    instruction: '', refreshPlan: true, instructionState: { planRefreshPending: true, chapterGoalCleared: true },
  }, { route: 'stage' })
  assert.deepEqual(output.calls.map(call => call.step), ['plan', 'stage'])
  const prompt = promptOf(output.calls.at(-1))
  assert(prompt.includes(replacement.beats[0]))
  assert(prompt.includes(redirect.prefix.trim()))
  assert(!prompt.includes(oldPlan.beats[1]))
  const result = await reviewGenerated(run, database, redirect, output, redirect.good)
  assert.equal(result.actuallySaved, true)
})

test('verified source contradiction is blocked and an unavailable chapter source is pending even with the same real requests', async () => {
  await seedCase(database, recall)
  const run = fixtureRun(recall)
  const writing = await generate(run, database, recall)
  const wrong = await reviewGenerated(run, database, recall, writing, recall.bad)
  assert.equal(wrong.review.requirementFindings[0].status, 'unmet')
  assert.equal(wrong.receipt, false)
  assert.equal(wrong.commit.error, 'REVIEW_REQUIRED')
  await database.db.query('update public.story_segments set content=$2 where story_id=$1 and sequence=1', [
    writing.input.storyId, '旧出处已移除，暂未重新提取。',
  ])
  const pending = await reviewGenerated(run, database, recall, writing, recall.good, { cloudRevision: wrong.reviewInput.cloudRevision })
  assert.equal(pending.review.requirementFindings[0].status, 'unverified')
  assert.equal(pending.receipt, false)
  assert.equal(pending.commit.error, 'REVIEW_REQUIRED')
  const { skipReview } = require('../scripts/writing/save-review-run.cjs')
  assert.equal((await skipReview(run, database, pending.reviewInput)).chapter.review_status, 'skipped')
})

test('old drafts resolve the cited fact and a revised chapter supplies its current version', async () => {
  const { fact, noise } = require('./fixtures/creation-engine-p0.cjs')
  await seedCase(database, recall)
  const run = fixtureRun(recall)
  const writing = await generate(run, database, recall)
  const revisedFact = brassFact.replace('三道', '四道')
  const revisedGood = recall.good.replace('三道', '四道')
  const revised = { ...recall, good: revisedGood }
  await database.db.query('update public.story_segments set content=$2 where story_id=$1 and sequence=1', [writing.input.storyId, revisedFact])
  await database.db.query(`update public.stories set settings=jsonb_set(settings,'{serialState,facts}',$2)
      where id=$1`, [writing.input.storyId, JSON.stringify([{ ...fact, value: revisedFact,
    evidence: { ...fact.evidence, quote: revisedFact } }, ...noise])])
  const result = await reviewGenerated(fixtureRun(revised, { factQuote: revisedFact, factState: '四道斜纹' }), database,
    revised, writing, revised.good)
  const prompt = promptOf(result.calls.find(call => call.step === 'review'))
  assert(prompt.includes(revisedFact))
  assert(!prompt.includes(brassFact))
  assert.equal(result.stored.content, recall.prefix + revisedGood)
  assert(result.receipt)
})

test('the owner picker supports a named alias, a similar item, and an explicit reference choice', async () => {
  const { fact, noise } = require('./fixtures/creation-engine-p0.cjs')
  const similar = { key: '赤铜钥匙柄纹路', value: '赤铜钥匙柄上刻着六个点。', evidence: { chapter: 1, quote: '赤铜钥匙柄上刻着六个点。' } }
  await seedCase(database, recall, { facts: [fact, similar, ...noise], first: brassFact + '。' + similar.value,
    cards: [{ name: '黄铜钥匙', content: '码头登记物件，称为潮锁。', aliases: ['潮锁'] }] })
  const run = fixtureRun(recall)
  const options = await run('draftPrompts', database, { sequence: 4, referenceQuery: '黄铜' })
  const { references } = await options.json()
  const entry = references.find(item => item.kind === 'fact')
  assert.equal(entry.chapter, 1)
  assert.equal(entry.value, brassFact)
  const alias = await generate(run, database, recall, { instruction: '用潮锁辨认原物。', supplementalInstruction: '用潮锁辨认原物。' })
  const picked = await generate(run, database, recall, {
    instruction: '按那件物品原来的特征辨认。', supplementalInstruction: '按那件物品原来的特征辨认。', referenceIds: [entry.id],
  })
  for (const round of [alias, picked]) {
    const prompt = promptOf(round.calls.find(call => call.step === 'write'))
    const refs = JSON.parse(prompt.split('[本轮引用的关键设定 / Referenced story facts]\n')[1].split('\n')[0])
    assert(refs.some(item => item.id === entry.id && item.chapter === 1 && item.value === brassFact))
    assert(!refs.some(item => item.label === similar.key))
    const response = await run('draftPrompts', database, {
      draftId: round.input.draftId, sequence: 4, requestIds: [round.input.requestId],
    })
    const { history } = await response.json()
    assert(history.requests[0].references.some(item => item.id === entry.id && item.chapter === 1))
  }
})

test('retire the conflicting clause while keeping the original author’s compatible requirement', async () => {
  const retired = '去西门调查失火'
  const compatible = '核对档袋上的编号'
  const goal = retired + '并' + compatible
  await seedCase(database, redirect)
  const run = fixtureRun(redirect, { plan: { retiredDirections: [{ key: 'chapter', quote: retired }] } })
  const writing = await generate(run, database, redirect, { legacyInstruction: goal })
  const review = await reviewGenerated(run, database, redirect, writing, redirect.good, { chapterInstruction: goal, prompt: goal, instruction: goal })
  const writerPrompt = promptOf(writing.calls.find(call => call.step === 'write'))
  const reviewPrompt = promptOf(review.calls.find(call => call.step === 'review'))
  for (const prompt of [writerPrompt, reviewPrompt]) {
    assert(prompt.includes(compatible))
    assert(!prompt.includes(retired))
  }
  assert.equal(review.actuallySaved, true)
})

test('a judge cannot use pre-breakpoint prose as evidence of a new plan or relax it with the same direction', async () => {
  const sample = { ...redirect, prefix: redirect.good + '\n\n' + redirect.prefix }
  await seedCase(database, sample)
  const run = fixtureRun(sample)
  const writing = await generate(run, database, sample)
  const stale = await reviewGenerated(run, database, sample, writing, '两人仍在东门等待接下来的交接。')
  assert(!stale.receipt)
  assert.equal(stale.commit.error, 'REVIEW_REQUIRED')
  assert(stale.review.continuityIssues.some(item => item.code === 'PLAN_NOT_FULFILLED'))
})

test('plain reuse wording requires factual evidence even when the reviewer claims success', async () => {
  const sample = { ...recall, instruction: '沿用黄铜钥匙上的纹路辨认物件。' }
  await seedCase(database, sample)
  const run = fixtureRun(sample, { omitEvidence: true })
  const writing = await generate(run, database, sample)
  const row = await reviewGenerated(run, database, sample, writing, sample.bad)
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert(!row.receipt)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('a grounded quote about the wrong same-name object never verifies the requested object', async () => {
  const { fact, noise } = require('./fixtures/creation-engine-p0.cjs')
  const west = '西门的黄铜钥匙的钥匙柄上刻着两道竖纹'
  const east = '东门的' + brassFact
  const facts = [
    { ...fact, key: '东门黄铜钥匙柄纹路', value: east, evidence: { chapter: 1, quote: east } },
    { ...fact, key: '西门黄铜钥匙柄纹路', value: west, evidence: { chapter: 1, quote: west } },
    ...noise,
  ]
  const sample = { ...recall, instruction: '沿用此前东门的黄铜钥匙上已经写明的纹路辨认物件' }
  await seedCase(database, sample, { facts, first: east + '。' + west })
  const run = fixtureRun(sample, { factQuote: west, factState: '两道竖纹', relation: 'preserved' })
  const writing = await generate(run, database, sample)
  const focused = JSON.parse(promptOf(writing.calls.find(call => call.step === 'write'))
    .split('[本轮引用的关键设定 / Referenced story facts]\n')[1].split('\n')[0])
  assert(focused.some(item => item.value === east))
  assert(!focused.some(item => item.value === west))
  const row = await reviewGenerated(run, database, sample, writing, sample.bad)
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert(!row.receipt)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('the author’s manually picked reference is reused while resuming the same unfinished turn', async () => {
  await seedCase(database, recall)
  const sample = { ...recall, instruction: '用原来的特征辨认物件。' }
  const run = fixtureRun(sample)
  const { references } = await (await run('draftPrompts', database, { sequence: 4, referenceQuery: '黄铜' })).json()
  const referenceIds = [references[0].id]
  const first = await generate(run, database, sample, { referenceIds })
  const history = continuationHistory(first, sample.prefix, sample.good, { paused: true })
  const resumed = await generate(run, database, sample, { ...history, continuation: sample.prefix + sample.good,
    supplementalInstruction: undefined, instruction: '继续', referenceIds: [] })
  assert.equal(resumed.http, 200)
  assert(promptOf(resumed.calls.find(call => call.step === 'write')).includes(referenceIds[0]))
})

test('known aliases and an exact quote with the wrong source label still verify the real fact', async () => {
  const sample = {
    ...recall,
    instruction: '沿用潮锁此前写明的纹路辨认物件。',
    good: '林岚认出握柄有三道斜纹的潮锁，捡起原来那一把。',
  }
  await seedCase(database, sample, { cards: [{ name: '黄铜钥匙', content: '该钥匙的登记别名是潮锁。', aliases: ['潮锁'] }] })
  const run = fixtureRun(sample, { subjectQuote: '潮锁', factSource: 'lore' })
  const writing = await generate(run, database, sample)
  const result = await reviewGenerated(run, database, sample, writing, sample.good)
  assert(result.actuallySaved)
  assert.equal(result.review.requirementFindings[0].factChecks[0].before.source, 'serialFacts')
})

test('a historical generation snapshot without references still resolves the fact for an older draft', async () => {
  await seedCase(database, recall)
  const run = fixtureRun(recall)
  const writing = await generate(run, database, recall)
  await database.db.query('update public.generation_prompt_snapshots set writing_context=null where request_id=$1',
    [writing.input.requestId])
  const row = await reviewGenerated(run, database, recall, writing, recall.good)
  assert(row.actuallySaved)
  assert.equal(row.review.requirementFindings[0].factChecks[0].before.quote, brassFact)
})

test('clearing the original goal without adding a new direction persists the new chapter plan', async () => {
  await seedCase(database, redirect)
  const run = fixtureRun(redirect)
  const writing = await generate(run, database, redirect, {
    supplementalInstruction: undefined, instruction: '继续写本章', isDefaultInstruction: true,
    legacyInstruction: oldPlan.objective, instructionState: { planRefreshPending: true, chapterGoalCleared: true },
  })
  assert.equal(writing.http, 200)
  const stateColumn = await database.db.query("select settings->'serialState' as state from public.stories where id=$1",
    [writing.input.storyId])
  const active = stateColumn.rows[0].state.chapterPlans.find(plan => plan.chapter === 4)
  assert.deepEqual(active, replacement)
})

test('comparing the unchanged key handle cannot hide a different set of cuts', async () => {
  await seedCase(database, recall)
  const run = fixtureRun(recall, { factState: '钥匙柄', afterFactState: '钥匙柄', relation: 'preserved' })
  const writing = await generate(run, database, recall)
  const row = await reviewGenerated(run, database, recall, writing, recall.bad)
  assert.equal(row.review.requirementFindings[0].status, 'unmet')
  assert.equal(row.review.requirementFindings[0].factChecks[0].after.stateQuote, '两道竖纹')
  assert(!row.receipt)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('manually selecting one of two objects with a shared alias restricts eligible evidence', async () => {
  const { fact, noise } = require('./fixtures/creation-engine-p0.cjs')
  const otherFact = '暗扣铜匙的钥匙柄上刻着两道竖纹'
  const facts = [fact, { key: '暗扣铜匙刻纹', value: otherFact, evidence: { chapter: 1, quote: otherFact } }, ...noise]
  const sample = { ...recall, instruction: '沿用旧锁原有的纹路辨认物件。', bad: '林岚借钥匙柄上的两道竖纹认出了旧锁。' }
  await seedCase(database, sample, { facts, first: brassFact + '。' + otherFact,
    cards: [{ name: '黄铜钥匙', content: '一个也被称为旧锁的物件。', aliases: ['旧锁'] },
      { name: '暗扣铜匙', content: '另一个也被称为旧锁的物件。', aliases: ['旧锁'] }] })
  const run = fixtureRun(sample, { factQuote: otherFact, factState: '两道竖纹', subjectQuote: '旧锁', relation: 'preserved' })
  const { references } = await (await run('draftPrompts', database, { sequence: 4, referenceQuery: '黄铜' })).json()
  const referenceIds = [references.find(item => item.kind === 'fact').id]
  const writing = await generate(run, database, sample, { referenceIds })
  const writer = promptOf(writing.calls.find(call => call.step === 'write'))
  const selection = JSON.parse(writer.split('[本轮引用的关键设定 / Referenced story facts]\n')[1].split('\n')[0])
  assert(!selection.some(item => item.value === otherFact))
  const row = await reviewGenerated(run, database, sample, writing, sample.bad)
  assert.equal(row.review.requirementFindings[0].status, 'unverified')
  assert(!row.receipt)
  assert.equal(row.commit.error, 'REVIEW_REQUIRED')
})

test('ordinary planning gets the same selected fact and chapter source as prose generation', async () => {
  await seedCase(database, recall, { advanced: false })
  const writing = await generate(fixtureRun(recall), database, recall, { refreshPlan: true })
  assert.equal(writing.http, 200)
  assert.deepEqual(writing.calls.map(call => call.step), ['plan', 'write'])
  const entries = writing.calls.map(call => JSON.parse(promptOf(call)
    .split('[本轮引用的关键设定 / Referenced story facts]\n')[1].split('\n')[0]))
  assert.deepEqual(entries[0], entries[1])
  assert(entries[0].some(item => item.chapter === 1 && item.value === brassFact))
})
