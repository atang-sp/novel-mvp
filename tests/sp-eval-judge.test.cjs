const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const {
  isSpEvaluationEnabled,
  inspectSpChapterQuality,
  validateSpEvaluationFindings,
  validateEvalEvidence,
} = loadTS('src/lib/eval-judge.ts')
const { filterProse } = loadTS('src/lib/prose-filter.ts')
const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')

const plans = Array.from({ length: 5 }, (_, index) => ({
  chapter: index + 1,
  objective: `目标${index + 1}`,
  beats: [`事件${index + 1}`],
  requiredPayoffs: [],
}))

test('prose-rules catches euphemisms like 裸露的皮肤, 褪下衣物, and 臀瓣 while leaving direct vernacular clean', () => {
  const bad = '她缓缓褪下衣物，裸露的皮肤暴露在空气中，随后臀瓣上落下几记。'
  const badIds = filterProse(bad, 'zh').matches.map(m => m.patch.ruleId)
  assert.ok(badIds.includes('formal-undress'))
  assert.ok(badIds.includes('euphemism-exposed-skin'))
  assert.ok(badIds.includes('formal-buttocks'))

  const good = '她自己脱了裤子伏在桌沿，光着屁股挨了十下藤条，皮肉很快红肿起来。'
  const goodIds = filterProse(good, 'zh').matches.map(m => m.patch.ruleId)
  assert.equal(goodIds.includes('formal-undress'), false)
  assert.equal(goodIds.includes('euphemism-exposed-skin'), false)
  assert.equal(goodIds.includes('formal-buttocks'), false)
})

test('isSpEvaluationEnabled triggers only when SP tags/elements or disciplineLog are present', () => {
  assert.equal(isSpEvaluationEnabled({ tagIds: ['modern_corp', 'cold'], elementIds: [], disciplineLog: [] }), false)
  assert.equal(isSpEvaluationEnabled({}), false)
  assert.equal(isSpEvaluationEnabled({ tagIds: ['naked'] }), true)
  assert.equal(isSpEvaluationEnabled({ elementIds: ['expose'] }), true)
  assert.equal(isSpEvaluationEnabled({ disciplineLog: [{ id: 'd1' }] }), true)
})

test('SP quality inspection flags negative fixture and passes positive fixture', () => {
  const state = initialSerialState('third', '林晚', '建立规矩', plans)
  state.disciplineLog = [{
    id: 'd1',
    chapter: 1,
    reason: '违约晚归',
    by: '沈知秋',
    to: '林晚',
    implement: '藤条',
    location: '书房',
    severity: 'heavy',
    witnesses: [],
    structure: 'cold-burst',
    evidence: { chapter: 1, quote: '光着屁股挨了二十下藤条' },
  }]
  state.injuries = [{
    id: 'inj-1',
    who: '林晚',
    area: '后臀',
    severity: '红肿青紫',
    sinceChapter: 1,
    evidence: { chapter: 1, quote: '后臀一片青紫' },
  }]

  const negativeProse = [
    '回到书房后，林晚若无其事地坐下喝茶。',
    '沈知秋拿出藤条，她褪下衣物露出一片裸露的皮肤，一阵教训很快过去。',
  ].join('\n')
  const negativeFindings = inspectSpChapterQuality(negativeProse, state, 2)
  const dims = new Set(negativeFindings.map(f => f.dimension))
  assert.ok(dims.has('ledgerConsistency'), 'should flag painless sitting with active injury')
  assert.ok(dims.has('perfunctoryProcess'), 'should flag perfunctory summary and euphemisms')
  assert.ok(dims.has('crossChapterRepetition'), 'should flag repeating same implement and location')
  for (const f of negativeFindings) {
    assert.ok(negativeProse.includes(f.quote), `quote must appear verbatim: ${f.quote}`)
  }

  const positiveProse = [
    '回到偏厅后，林晚想起昨夜屁股上的肿痛还没消，手扶着椅背犹豫了半天，还是小心站到窗边。',
    '沈知秋把皮带绕在腕间，冷冷拆解她隐瞒账目的真实动机，随后才勒令她自己脱了裤子伏在绒垫上，光着屁股一记接一记吃下皮带沉闷的抽打。',
  ].join('\n')
  const positiveFindings = inspectSpChapterQuality(positiveProse, state, 2)
  assert.deepEqual(positiveFindings, [])
})

test('validateSpEvaluationFindings and validateEvalEvidence verify verbatim quotes and drop fabricated ones', () => {
  const content = '林晚自己脱了裤子光着屁股趴在床沿，浑身止不住地发抖，耳边只听见戒尺破空的脆响。'
  const verified = validateSpEvaluationFindings([
    {
      dimension: 'shameAndPressure',
      quote: '脱了裤子光着屁股趴在床沿，浑身止不住地发抖',
      issue: '羞耻与生理反应到位',
      suggestion: '保持该节奏',
      severity: 'minor',
    },
    {
      dimension: 'lectureFit',
      quote: '这是完全编造的不存在引文',
      issue: '伪造问题',
      suggestion: '应被丢弃',
      severity: 'major',
    },
  ], content)
  assert.equal(verified.length, 1)
  assert.equal(verified[0].dimension, 'shameAndPressure')

  const evalResult = validateEvalEvidence({
    final_score: 86,
    evaluations: [],
    literaryScores: { prose: 86, continuity: 86, plotProgress: 86 },
    feedback: '整体推进扎实。',
    plotEvidence: { quote: '浑身止不住地发抖', resolvedPromises: [] },
    paragraphComments: [],
    spEvaluation: { enabled: true, findings: verified },
  }, content)
  assert.equal(evalResult.spEvaluation.findings.length, 1)
})
