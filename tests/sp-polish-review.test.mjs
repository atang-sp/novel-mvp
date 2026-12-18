import { test } from 'node:test'
import assert from 'node:assert/strict'
import loadTS from './load-ts.cjs'
import fs from 'node:fs'
import { createHash } from 'node:crypto'

const before = '共同开头。只在初稿。'
const after = '共同开头。只在改稿。'
const vote = {
  overall: '甲', readability: '乙', voice: '平', plot: '甲', facts: '平',
  adherence: '乙', naturalness: '乙', reason: '有一处差异', quoteA: '只在初稿', quoteB: '只在改稿',
}
function setup(respond) {
  return loadTS('scripts/benchmark/sp-polish-review.ts', {
    ai: { generateText: respond },
    './discipline-judge': {
      resolveJudgeModel: () => ({ isIndependent: true, modelName: 'mock' }),
      extractJsonObject: JSON.parse,
    },
  })
}

test('swap changes only manuscript order and maps every dimension back to original identity', async () => {
  const prompts = []
  const { review, reconcileReviews } = setup(async opts => {
    prompts.push(opts.prompt)
    assert.equal(opts.maxRetries, 0)
    const reply = prompts.length === 1 ? vote : {
      ...vote, overall: '乙', readability: '甲', facts: '甲', naturalness: '平',
      quoteA: vote.quoteB, quoteB: vote.quoteA,
    }
    return { text: JSON.stringify(reply), finishReason: 'stop', usage: { totalTokens: 42 } }
  })
  const left = await review('固定前文', before, after, false)
  const right = await review('固定前文', before, after, true)
  assert.equal(prompts[0].replace(before, 'TMP').replace(after, before).replace('TMP', after), prompts[1])
  assert.equal(right.usage.totalTokens, 42)
  assert.deepEqual(reconcileReviews([left, right]), {
    overall: 'before', readability: 'after', voice: 'tie', plot: 'positionConflict',
    facts: 'inconclusive', adherence: 'positionConflict', naturalness: 'inconclusive',
  })
  assert.equal(reconcileReviews([left, left]).overall, 'invalid')
  assert.equal(reconcileReviews([left]).overall, 'invalid')
  assert.deepEqual(reconcileReviews([]), {})
})

test('crossed quotes, common-only evidence, truncation, parse and request failures never count as ties', async () => {
  const cases = [
    [{ ...vote, quoteA: vote.quoteB }, 'stop', 'quoteMismatch'],
    [{ ...vote, quoteA: '共同开头', quoteB: '共同开头' }, 'stop', 'noDistinctEvidence'],
    [vote, 'length', 'incomplete'],
    [null, 'stop', 'SyntaxError'],
    [null, 'throw', 'Error'],
  ]
  for (const [reply, finishReason, error] of cases) {
    let calls = 0
    const { review, reconcileReviews } = setup(async () => {
      calls++
      if (finishReason === 'throw') throw Error('offline')
      return { text: reply ? JSON.stringify(reply) : 'invalid', finishReason, usage: { totalTokens: 8 } }
    })
    const result = await review('固定前文', before, after, false)
    assert.equal(calls, 1)
    assert.equal(result.error, error)
    if (finishReason !== 'throw') assert.equal(result.usage.totalTokens, 8)
    assert.equal(reconcileReviews([result, { valid: true, swapped: true, vote }]).overall, 'invalid')
  }
})

const replayPath = '.test-artifacts/discipline-bench/sp-replay.json'
test('local replay checks every original draft and stops at the model boundary', {
  skip: !fs.existsSync(replayPath) && 'requires local offline V2 replay',
}, async () => {
  const { polishSpChapterDraft, shouldEvaluateSpChapterPolish } = loadTS('src/lib/sp-chapter-polish.ts', { ai: {} })
  const rows = JSON.parse(fs.readFileSync(replayPath, 'utf8'))
  const requests = []
  const histories = new Map()
  assert.equal(rows.length, 15)
  for (const row of rows) {
    const { gate, options, instruction } = row.input
    assert.equal(createHash('sha256').update(JSON.stringify(row.input)).digest('hex'), row.frozen)
    const history = histories.get(row.before.scenarioId) ?? []
    assert.deepEqual(options.recentChapters, history)
    assert.equal(options.draftText, row.draftText)
    history.push({ chapter: gate.sequence, content: row.draftText })
    histories.set(row.before.scenarioId, history)
    assert.equal(shouldEvaluateSpChapterPolish(gate), row.eligible)
    if (!row.eligible) continue
    let captured
    const probe = await polishSpChapterDraft({
      ...options,
      getPolishModel: async () => ({ model: 'offline' }),
      generateTextFn: async ({ system, prompt, maxRetries, maxOutputTokens }) => {
        captured = { system, prompt, maxRetries, maxOutputTokens }
        throw Error('Stop before sending')
      },
    })
    assert.equal(probe.text, row.result.text)
    assert.equal(probe.llmCalled, Boolean(captured))
    if (!captured) continue
    assert.equal(captured.maxRetries, 0)
    assert.equal(captured.maxOutputTokens, 1800)
    const paragraphs = [...captured.prompt.matchAll(/\[P(\d+) 待修原文\]/g)].map(m => Number(m[1]))
    assert.deepEqual(paragraphs, row.result.defectsAfter.targetParagraphs)
    requests.push({
      id: row.id, paragraphs, beat: row.before.beat,
      prohibitionInInstruction: instruction.includes('严禁'),
      prohibitionInPrompt: captured.prompt.includes('严禁任何动刑') || captured.prompt.includes('严禁安排任何脱裤'),
      requestsExecution: captured.prompt.includes('本章计划包含正面惩戒执行'),
    })
  }
  console.log(JSON.stringify(requests))
  assert.equal(requests.length, rows.filter(r => r.result?.defectsAfter.semanticDefects.length).length)
})

const livePath = '.test-artifacts/discipline-bench/sp-live.json'
test('completed local live audit matches the frozen cohort, call limits and per-source quotations', {
  skip: !fs.existsSync(livePath) && 'requires completed V2 live audit',
}, () => {
  const { reconcileReviews } = setup(() => assert.fail('offline check'))
  const offline = JSON.parse(fs.readFileSync(replayPath, 'utf8'))
  const live = JSON.parse(fs.readFileSync(livePath, 'utf8'))
  assert.equal(live.length, 15)
  let calls = 0
  let votes = 0
  for (const [i, row] of live.entries()) {
    assert.deepEqual(row.input, offline[i].input)
    assert.equal(row.frozen, offline[i].frozen)
    assert.equal(row.draftText, offline[i].draftText)
    assert.equal(row.eligible, offline[i].eligible)
    const changed = row.eligible && row.result.text !== row.draftText
    assert.equal(row.after.polishChanged, changed)
    assert.equal(row.reviews.length, changed ? 2 : 0)
    assert.equal(Boolean(row.result?.llmCalled), Boolean(offline[i].result?.defectsAfter.semanticDefects.length))
    if (row.result?.llmCalled) calls++
    else assert.equal(row.result?.text, offline[i].result?.text)
    for (const [j, pass] of row.reviews.entries()) {
      votes++
      assert.equal(pass.swapped, j === 1)
      assert.notEqual(pass.model, row.generator)
      if (!pass.valid) continue
      const [x, y] = j ? [row.result.text, row.draftText] : [row.draftText, row.result.text]
      assert.ok(x.includes(pass.vote.quoteA) && y.includes(pass.vote.quoteB))
      assert.ok(!y.includes(pass.vote.quoteA) || !x.includes(pass.vote.quoteB))
    }
    assert.deepEqual(row.verdicts, reconcileReviews(row.reviews))
  }
  assert.ok(calls <= 7 && votes <= 22)
})
