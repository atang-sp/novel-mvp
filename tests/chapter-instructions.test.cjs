const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { activeBreakpointDirections, finishContinuation, recordContinuationOutput, relocateInstructionState, storyInstructionSources } = loadTS('src/lib/chapter-instructions.ts')
const { resolveChapterInstructions } = loadTS('src/lib/resolve-chapter-instructions.ts')
const { extractAuthorRequirements, verifyRequirementFindings } = loadTS('src/lib/author-requirements.ts')
const { requirementCache, mockExtraction } = require('./requirement-fixture.cjs')

const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'

test('scope relocation follows known edits and leaves ambiguous repeated prose pending', () => {
  const source = { ranges: { [first]: { start: 0, end: 2 }, [second]: { start: 2, end: 4 } } }
  const uncertain = relocateInstructionState(source, '雨。雨。', '雨。')
  assert.deepEqual(uncertain.ranges, { [first]: null, [second]: null })
  const exact = relocateInstructionState(source, '雨。雨。', '雨。', { start: 0, end: 2, replacementLength: 0 })
  assert.deepEqual(exact.ranges, { [first]: null, [second]: { start: 0, end: 2 } })
  const boundary = relocateInstructionState(source, '雨。雪。', '雨。新增雪。', { start: 2, end: 2, replacementLength: 2 })
  assert.deepEqual(boundary.ranges, { [first]: { start: 0, end: 2 }, [second]: { start: 4, end: 6 } })
})

test('a paused local direction extends on resume while a chapter-end direction persists after its stream finishes', async () => {
  const records = [
    { request_id: first, mode: 'stage', author_instruction: '从车站开始。', chapter_instruction: '从车站开始。', supplemental_instruction: '', is_default: false },
    { request_id: second, mode: 'stage_continuation', supplemental_instruction: '从现在直到本章结束都不要引入新角色。' },
  ]
  const client = { from: () => ({ select() { return this }, eq() { return this }, async in() { return { data: records } } }) }
  const input = { storyId: first, chapterId: first, sequence: 1, settings: {}, premise: '', prompt: '从车站开始。',
    content: '早段。中段。末段。', prompt_request_ids: [first, second] }
  const throughEnd = finishContinuation(recordContinuationOutput({ chapterGoalCleared: true }, { start: 3, end: 6 }, { id: second, throughEnd: true }))
  const { sources } = await resolveChapterInstructions(client, { ...input, instruction_state: JSON.parse(JSON.stringify(throughEnd)) })
  assert.equal(sources.some(source => source.kind === 'chapter'), false)
  assert.deepEqual(sources[0].range, { start: 3, end: 9 })
  assert.deepEqual(activeBreakpointDirections(sources, { hasProse: true, existingLength: 9, currentRequestId: 'new' }), sources)
  const replaced = relocateInstructionState({ ...throughEnd, stage: { number: 2, offset: 3 } },
    input.content, '早段。中段余韵段。', { start: 5, end: 7, replacementLength: 2 })
  assert.deepEqual(replaced.ranges[second], { start: 3, end: 9 })
  assert.deepEqual(replaced.stage, { number: 2, offset: 3 })
  const paused = recordContinuationOutput({}, { start: 3, end: 6 }, { id: second, throughEnd: false })
  const resumed = recordContinuationOutput(paused, { start: 6, end: 9 })
  assert.deepEqual(resumed.ranges[second], { start: 3, end: 9 })
  assert.equal(finishContinuation(resumed).unfinishedContinuation, undefined)
})

test('a stage-arc supplement survives the first-chapter boundary and legacy preset boilerplate does not', () => {
  const premise = '请基于以下标签组合，为小说创作第一章：\n世界观。\n[开场要求]\n开场进城。\n\n[当前阶段主线补充]\n第六章起转入海边。'
  const sources = storyInstructionSources(premise, { opening: '较旧的开场。' }, 6)
  assert.deepEqual(sources.map(source => source.kind), ['premise'])
  assert.match(sources[0].text, /第六章起转入海边/)
  assert.doesNotMatch(sources[0].text, /创作第一章|开场进城/)
  assert.equal(storyInstructionSources(premise, { opening: '较旧的开场。' }, 1)[1].text.trim(), '开场进城。')
})

test('snapshot lookup fences chapter identity and keeps old supplemental text pending', async () => {
  const record = { request_id: first, mode: 'continuation', author_instruction: '用第一人称。', supplemental_instruction: '只在新增正文里写雨。', history_incomplete: true }
  const client = { from() {
    const filters = {}
    return { select() { return this }, eq(key, value) { filters[key] = value; return this },
      async in() { return { data: filters.draft_id === first && filters.sequence === 1 ? [record] : [] } } }
  } }
  const input = { storyId: first, chapterId: first, sequence: 1, settings: {}, premise: '',
    prompt: 'MULTI_STAGE:2:0', content: '下雨了。', prompt_request_ids: [first] }
  await assert.rejects(resolveChapterInstructions(client, { ...input, chapterId: second }), /INVALID_PROMPT_HISTORY/)
  const context = await resolveChapterInstructions(client, input)
  assert.equal(context.historyIncomplete, true)
  assert.deepEqual(context.sources.map(item => [item.text, item.range]), [
    ['用第一人称。', 'chapter'], ['只在新增正文里写雨。', null],
  ])
})

test('an author can restore the range of a legacy continuation without a snapshot', async () => {
  const { instructionStateSchema } = loadTS('src/lib/chapter-instructions.ts')
  const input = { storyId: first, chapterId: first, sequence: 1, settings: {}, premise: '',
    prompt: '用第一人称。\n\n[续写补充指令] 让她把账册封存。', content: '前文。她把账册封存了。' }
  const state = instructionStateSchema.parse({ ranges: { 'legacy:0': { start: 3, end: input.content.length } } })
  const before = await resolveChapterInstructions({}, input)
  const after = await resolveChapterInstructions({}, { ...input, instruction_state: state })
  assert.equal(before.sources.find(item => item.kind === 'continuation').range, null)
  assert.deepEqual(after.sources.find(item => item.kind === 'continuation').range, state.ranges['legacy:0'])
})

test('repeating an old direction in a new scoped snapshot preserves both legacy ranges', async () => {
  const content = '封账。查信。再次封账。'
  const snapshot = { request_id: first, mode: 'continuation', is_default: true, history_incomplete: true,
    supplemental_instruction: '封账。', scope_start: 6 }
  const client = { from() { return { select() { return this }, eq() { return this }, async in() { return { data: [snapshot] } } } } }
  const result = await resolveChapterInstructions(client, { storyId: first, chapterId: first, sequence: 1, settings: {}, premise: '',
    prompt: '旧指令。\n\n[续写补充指令] 封账。\n\n[续写补充指令] 查信。', content, prompt_request_ids: [first],
    instruction_state: { ranges: { 'legacy:0': { start: 0, end: 3 }, 'legacy:1': { start: 3, end: 6 }, [first]: { start: 6, end: content.length } } },
  })
  assert.deepEqual(result.sources.filter(item => item.kind === 'continuation').map(({ key, range }) => [key, content.slice(range.start, range.end)]),
    [['legacy:0', '封账。'], ['legacy:1', '查信。'], [first, '再次封账。']])
})

test('an override of one literal still requires all other literals and extraction reuses source versions', async () => {
  const source = [
    { key: 'opening', text: 'Use “First” and “Second” verbatim', kind: 'opening', range: 'chapter' },
    { key: 'chapter', text: 'Do not use “First”', kind: 'chapter', range: 'chapter' },
  ]
  const cache = requirementCache()
  const client = { from: () => cache }
  const extractor = mockExtraction(source)
  const requirements = await extractAuthorRequirements(client, source, async sources => JSON.parse((await extractor({ prompt: JSON.stringify(sources) })).text).sources)
  const again = await extractAuthorRequirements(client, source, () => { throw Error('Extraction should be cached') })
  assert.deepEqual(again, requirements)
  const findings = verifyRequirementFindings(requirements, [{
    id: requirements[0].id, overrideId: requirements[1].id, overrideQuote: requirements[1].quote, status: 'met',
    detail: 'The newer direction forbids First.',
  }], 'Neither literal appears.')
  assert.deepEqual(findings.map(item => item.status), ['unmet', 'met'])
})

test('an exact closing sentence is checked at the end of its authorized range', async () => {
  const source = { key: 'chapter', text: '最后一句保留原句“灯灭了。”', kind: 'chapter', range: 'chapter' }
  const client = { from: () => requirementCache() }
  const requirements = await extractAuthorRequirements(client, [source], sources => sources.map(item => ({
    version: item.version, requirements: [],
  })))
  assert.equal(verifyRequirementFindings(requirements, [], '灯灭了。她听见哥哥进门。')[0].status, 'unmet')
  assert.equal(verifyRequirementFindings(requirements, [], '她听见哥哥进门。灯灭了。')[0].status, 'met')
})
