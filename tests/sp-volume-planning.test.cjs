const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const {
  SerialStateSchema,
  initialSerialState,
  defaultSerialState,
  defaultDisciplineChapterPlans,
  isPresetChapterPlan,
  getCurrentVolume,
  shouldPromptNextVolume,
  suggestNextDisciplineBeat,
  generateVolumeRollingPlans,
} = loadTS('src/lib/serial-continuity.ts')

test('legacy state without volumes or bookArc retains original behavior', () => {
  const legacy = defaultSerialState('我坐在门边。', '主角：林晚', false, { includeDefaultPlans: true })
  assert.equal(legacy.volumes, undefined)
  assert.equal(legacy.bookArc, undefined)
  assert.equal(legacy.localArc.dueChapter, 5)
  assert.equal(getCurrentVolume(legacy, 1), undefined)
  assert.equal(shouldPromptNextVolume(legacy, 5), false)
  assert.equal(isPresetChapterPlan(legacy.chapterPlans[0]), true)

  const parsed = SerialStateSchema.parse(legacy)
  assert.equal(parsed.chapterPlans.length, 5)
})

test('SP fallback plans cover 立规→试探→首次破规→记账→清算与关系转折', () => {
  const spState = defaultSerialState('林晚低头站在书房门前。', '主角：林晚。契约管教。', false, {
    includeDefaultPlans: true,
    spGenre: true,
  })
  assert.equal(spState.chapterPlans.length, 5)
  assert.equal(spState.chapterPlans[0].objective, defaultDisciplineChapterPlans[0].objective)
  assert.equal(isPresetChapterPlan(spState.chapterPlans[0]), true)
  assert.equal(spState.chapterPlans[2].disciplineBeat, 'scene')
  assert.equal(spState.chapterPlans[3].disciplineBeat, 'aftermath')
})

test('volume-based state derives chapters 6-10 rolling plans and detects volume completion', () => {
  const volumes = [
    {
      index: 1,
      title: '立规与磨合',
      chapterRange: [1, 5],
      goal: '确立门规并完成第一次清算',
      relationshipStage: '试探对抗',
      climax: '当众自请受罚后达成临时默契',
      punishmentIntensity: 'medium',
    },
    {
      index: 2,
      title: '暗账与越界',
      chapterRange: [6, 10],
      goal: '追查账目缺口并在重罚与护短间拉锯',
      relationshipStage: '高压依赖',
      climax: '第10章拆穿替罪羊并公开清算旧账',
      punishmentIntensity: 'high',
    },
  ]

  const state = initialSerialState('third', '林晚', '完成第一卷磨合', [], {
    dueChapter: 10,
    bookArc: { endState: '林晚摆脱被动受控，成为平等合作者', coreConflict: '信任缺失与严格规训的撕扯' },
    volumes,
  })
  assert.equal(state.localArc.dueChapter, 10)
  assert.equal(getCurrentVolume(state, 7)?.title, '暗账与越界')
  assert.equal(shouldPromptNextVolume(state, 5), false, 'vol 2 already exists after ch 5')
  assert.equal(shouldPromptNextVolume(state, 9), false)
  assert.equal(shouldPromptNextVolume(state, 10), true, 'prompts author for vol 3 at end of vol 2')

  const vol2 = getCurrentVolume(state, 6)
  const rolling6to10 = generateVolumeRollingPlans(vol2, 6, 5, state.chapterPlans)
  assert.deepEqual(rolling6to10.map(p => p.chapter), [6, 7, 8, 9, 10])
  assert.ok(rolling6to10[0].objective.includes('暗账与越界'))
  assert.ok(rolling6to10[4].objective.includes(vol2.climax))
  assert.deepEqual(rolling6to10[4].requiredPayoffs, [vol2.goal])
})

test('disciplineBeat density rule prevents three consecutive punishment scenes', () => {
  const twoScenes = [
    { chapter: 1, objective: '目标1', beats: ['a'], requiredPayoffs: [], disciplineBeat: 'scene' },
    { chapter: 2, objective: '目标2', beats: ['b'], requiredPayoffs: [], disciplineBeat: 'scene' },
  ]
  assert.equal(suggestNextDisciplineBeat(twoScenes, 3), 'aftermath')
  assert.equal(
    suggestNextDisciplineBeat(twoScenes, 3, {
      index: 1,
      title: '温和卷',
      chapterRange: [1, 5],
      goal: '培养信任',
      relationshipStage: '磨合',
      climax: '坦诚对话',
      punishmentIntensity: 'low',
    }),
    'none',
  )
})
