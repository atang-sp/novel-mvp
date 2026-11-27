const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { relocateInstructionState } = loadTS('src/lib/chapter-instructions.ts')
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
