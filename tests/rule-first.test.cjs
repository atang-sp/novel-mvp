const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const loadTS = require('./load-ts.cjs')
const { cases, createReviewFixture, normalChapter } = require('./rule-first-fixture.cjs')

const { filterProse, continuationEchoPatch, deduplicateContinuation } = loadTS('src/lib/prose-filter.ts')
const { applyDraftPatches } = loadTS('src/lib/refine-patch.ts')
const { proseMarkdownParagraphs } = loadTS('src/lib/prose-paragraphs.ts')

test('style, duplicate and date suggestions retain the source and point to exact raw ranges', () => {
  const style = '雪松的冷香中，空气仿佛凝固。'
  const source = `😀${style}\r\n\r\n今天是周一，她说明天是周三。\r\n\t\r\n${style}\r\n\r\n  ${style}`
  const result = filterProse(source)
  const { matches } = result
  assert.deepEqual(result, filterProse(source))
  assert.equal(result.filtered, source)
  assert.equal(filterProse(style).filtered, style)
  assert.equal(result.stats.autoFixed, 0)
  assert.deepEqual(matches.slice(0, 2).map(({ patch }) => patch.expected), ['雪松的冷香', '空气仿佛凝固'])
  assert.deepEqual(matches.filter(({ kind }) => kind === 'duplicate').map(({ paragraph }) => paragraph), [4])
  assert.deepEqual(matches.filter(({ kind }) => kind === 'date').map(({ patch }) => patch.expected), ['明天是周三'])
  for (const { patch } of matches) assert.equal(source.slice(patch.start, patch.end), patch.expected)
  const crossChapter = filterProse('次日，他们在周三核对档案。', 'zh', '今天是周一，她先检查了账簿。').matches
  assert.equal(crossChapter.find(({ kind }) => kind === 'date')?.patch.expected, '次日，他们在周三')
  assert.equal(filterProse('她并没有回答。\n她并没有回答。').matches[0].patch.ruleId, 'duplicate-line')
})

test('display normalization preserves Markdown breaks and indentation', () => {
  const source = '    indented\r\n    text\r\n\t\r\nFirst line  \r\nSecond line\\\nThird line\nSoft wrap\n\n***\n\n**Next**'
  const paragraphs = proseMarkdownParagraphs(source)
  assert.deepEqual(paragraphs, ['    indented\n    text', 'First line  \nSecond line\\\nThird line\nSoft wrap', '***', '**Next**'])
  assert.deepEqual(filterProse(source).matches.map(({ patch }) => patch.expected), ['***', '**Next**'])
})

test('patch batches validate their version, exact text and non-overlapping ranges before applying', () => {
  const source = { id: 'draft', version: 3, content: '甲段。\r\n\r\n乙段。' }
  const first = { ruleId: 'author', start: 0, end: 2, expected: '甲段', replacement: '第一段' }
  const second = { ruleId: 'author', start: 7, end: 9, expected: '乙段', replacement: '$&' }
  assert.equal(applyDraftPatches(source, source, [second, first]), '第一段。\r\n\r\n$&。')
  assert.throws(() => applyDraftPatches({ ...source, version: 4 }, source, [first]), /STALE_DRAFT_PATCH/)
  assert.throws(() => applyDraftPatches({ ...source, content: source.content + '新增。' }, source, [first]), /STALE_DRAFT_PATCH/)
  assert.throws(() => applyDraftPatches(source, source, [first, { ...first, expected: '乙段' }]), /STALE_DRAFT_PATCH/)
  assert.throws(() => applyDraftPatches(source, source, [first, { ...first, start: 1, end: 3, expected: '段。' }]), /OVERLAPPING_DRAFT_PATCH/)
})

test('continuation only removes a complete, delimited generation-side echo and reaches a fixed point', () => {
  const previous = ('旧稿中的线索仍然有效。\r\n').repeat(25) + '上一段最后一句带硬换行。  '
  const newText = '\r\n\r\n新段保留。  \r\n换行也保留。'
  const earlierStage = '早先完成的阶段。\n\n'
  const start = earlierStage.length + previous.length
  const raw = { id: 'draft', version: 2, content: earlierStage + previous + previous + newText }
  const patch = continuationEchoPatch(raw.content, start, previous)
  assert.equal(patch.expected, previous)
  const fixed = applyDraftPatches(raw, raw, [patch])
  assert.equal(fixed, earlierStage + previous + newText)
  assert.equal(continuationEchoPatch(fixed, start, previous), null)
  assert.equal(deduplicateContinuation(previous, previous + newText), newText)
  for (const candidate of [previous, ' ' + previous + newText, previous.slice(0, -1) + newText,
    previous + '直接连写的新字', previous + '\n\n' + previous + newText]) {
    assert.equal(continuationEchoPatch(previous + candidate, previous.length, previous), null)
  }
})

const blocked = {
  'memory-pending': 'PREVIOUS_MEMORY_PENDING',
  'previous-chapter-missing': 'PREVIOUS_MEMORY_PENDING',
  'plan-missing': 'CHAPTER_PLAN_MISSING',
  'exact-duplicate-block': 'DETERMINISTIC_BLOCKED',
}
test('save preflight returns distinct, non-retryable action hints with zero model calls or receipts', async () => {
  for (const sample of cases.filter(item => blocked[item.name])) {
    const fixture = createReviewFixture(sample)
    const result = await fixture.evaluate('save')
    assert.equal(result.errorCode, blocked[sample.name], sample.name)
    assert.equal(result.reviewStatus, 'incomplete')
    assert.equal(result.retryable, false)
    assert.equal(result.needsRevision, true)
    assert.equal(result.saveReviewReady, undefined)
    assert.ok(result.feedback)
    assert.equal(fixture.stats.providerLoads, 0)
    assert.equal(fixture.stats.modelCalls, 0)
    assert.equal(fixture.stats.guardCalls, 0)
    assert.equal(fixture.stats.receipts.length, 0)
    if (sample.repeated) {
      assert.ok(result.continuityIssues.some(issue => issue.code === 'REPEATED_PARAGRAPH'))
    }
  }
})

test('an inferred change of viewpoint gets an advisory review and can be saved', async () => {
  const fixture = createReviewFixture(cases.find(sample => sample.name === 'pov-advisory'))
  const result = await fixture.evaluate('save')
  assert.ok(result.continuityIssues.some(issue => issue.code === 'POV_SWITCH' && issue.blocking === false))
  assert.equal(result.saveReviewReady, true)
  assert.equal(fixture.stats.modelCalls, 1)
  assert.equal(fixture.stats.receipts.length, 1)
})

test('failed context reads stop save review without presenting a prose blocker', async () => {
  const fixture = createReviewFixture({ text: normalChapter, paragraphError: true })
  const result = await fixture.evaluate('save')
  assert.equal(result.errorCode, 'CONTINUITY_CONTEXT_PENDING')
  assert.equal(result.retryable, false)
  assert.equal(fixture.stats.modelCalls, 0)
  assert.deepEqual(fixture.stats.receipts, [])
})

test('normal saving reviews the exact canonical submission and rejects a concurrent context change', async () => {
  const text = `  ${normalChapter}\r\n\r\n另一段保留硬换行。  \r\n开始下一行。\n`
  const allowed = createReviewFixture({ text })
  const result = await allowed.evaluate('save')
  assert.equal(result.saveReviewReady, true)
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.equal(allowed.stats.modelCalls, 1)
  assert.equal(allowed.stats.receipts.length, 1)
  assert.equal(allowed.stats.receipts[0].p_content_hash, createHash('sha256').update(text.trim()).digest('hex'))
  assert.equal(allowed.stats.receipts[0].p_reviewed_memory_sequence, 1)
  assert.equal(allowed.stats.receipts[0].p_context_version, 7)
  const stale = createReviewFixture({ text, contextUnchanged: false })
  assert.equal((await stale.evaluate('save')).saveReviewReady, undefined)
  assert.equal(stale.stats.receipts.length, 1)
})

test('manual and legacy critique still call the model when a save precondition is missing', async () => {
  for (const purpose of ['critique', undefined]) {
    const fixture = createReviewFixture({ text: normalChapter, missingPlan: true })
    const result = await fixture.evaluate(purpose)
    assert.equal(result.reviewStatus, 'incomplete')
    assert.equal(result.errorCode, undefined)
    assert.equal(fixture.stats.modelCalls, 1)
    assert.deepEqual(fixture.stats.receipts, [])
  }
})
