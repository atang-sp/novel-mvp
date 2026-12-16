const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')

const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')
const { spFindingRefinementFeedback, refinementFeedback } = loadTS('src/lib/refine-review.ts')
const { reviewReportText } = loadTS('src/lib/review-report.ts')

const storyId = '00000000-0000-4000-8000-000000000001'

test('P2-B: PATCH /api/stories/[id]/chapter-plan updates and sanitizes disciplineSpec, clears spec cleanly, and enforces lock/validation', async () => {
  const state = defaultSerialState('第三人称', '林晚')
  state.chapterPlans = [
    {
      chapter: 3,
      objective: '正面核账并按契约落实责罚',
      beats: ['拆穿凭证差额', '执行木尺责罚'],
      requiredPayoffs: ['确立周五书面汇报制度'],
    },
  ]

  const rpcCalls = []
  const makeRoute = (overrides = {}) => loadTS('src/app/api/stories/[id]/chapter-plan/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: storyId,
                    premise: '契约与家法规则。',
                    settings: { serialState: state },
                    last_memory_sequence: 2,
                    last_allocated_sequence: 2,
                    memory_rebuild_from: null,
                    chapter_visibility_revision: 1,
                    review_context_version: 0,
                    ...overrides.story,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: async (name, args) => {
          rpcCalls.push({ name, args })
          return { data: [{ status: 'stored', serial_state: state }], error: null }
        },
      }),
    },
  })

  const route = makeRoute()

  // 1. Update with euphemistic spec -> sanitized to vernacular and persisted via replace_story_chapter_plan
  const patchUpdate = await route.PATCH(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=3`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      disciplineBeat: 'scene',
      disciplineSpec: {
        trigger: '隐瞒三号库房凭证差额',
        implement: '紫檀木尺',
        exposureAndPosition: '自己褪下长裤，光着臀峰趴在办公桌沿',
        intensityArc: '前十下打在左臀，后十五下加重打到臀腿交界直到哭出声',
        lectureAngle: '点破她拿人情换原则的侥幸心思',
        aftermathState: '双臀红肿发烫，只能侧坐',
      },
    }),
  }), { params: Promise.resolve({ id: storyId }) })

  assert.equal(patchUpdate.status, 200)
  const updatedJson = await patchUpdate.json()
  assert.equal(updatedJson.editable, true)
  assert.equal(updatedJson.chapterPlan.disciplineBeat, 'scene')
  assert.doesNotMatch(JSON.stringify(updatedJson.chapterPlan.disciplineSpec), /臀峰|臀腿交界|双臀|左臀|褪下/)
  assert.match(updatedJson.chapterPlan.disciplineSpec.exposureAndPosition, /脱下长裤/)
  assert.equal(rpcCalls.at(-1).name, 'replace_story_chapter_plan')
  assert.equal(rpcCalls.at(-1).args.p_chapter, 3)

  // 2. Clear disciplineSpec -> strips spec and switches scene -> none
  const patchClear = await route.PATCH(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=3`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ disciplineSpec: null }),
  }), { params: Promise.resolve({ id: storyId }) })

  assert.equal(patchClear.status, 200)
  const clearedJson = await patchClear.json()
  assert.equal(clearedJson.chapterPlan.disciplineSpec, undefined)

  // 3. Past chapter -> 409 locked
  const patchPast = await route.PATCH(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=2`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ disciplineSpec: null }),
  }), { params: Promise.resolve({ id: storyId }) })
  assert.equal(patchPast.status, 409)

  // 4. Invalid empty payload -> 400
  const patchInvalid = await route.PATCH(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=3`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  }), { params: Promise.resolve({ id: storyId }) })
  assert.equal(patchInvalid.status, 400)

  // 5. Missing chapter plan for next sequence -> 404
  const missingRoute = makeRoute({ story: { settings: { serialState: { ...state, chapterPlans: [] } } } })
  const patchMissing = await missingRoute.PATCH(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=3`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ disciplineSpec: null }),
  }), { params: Promise.resolve({ id: storyId }) })
  assert.equal(patchMissing.status, 404)
})

test('P2-B: spFindingRefinementFeedback and refinementFeedback preserve SP findings cleanly', () => {
  const finding = {
    dimension: 'perfunctoryProcess',
    quote: '她褪去衣物露出一片裸露的皮肤，一阵教训很快过去。',
    issue: '使用了委婉词并概括带过惩罚过程。',
    suggestion: '改为脱裤子光着屁股受罚的具体动作、触感与生理反应描写。',
    severity: 'major',
  }

  const singleFeedback = JSON.parse(spFindingRefinementFeedback(finding))
  assert.equal(singleFeedback.spDimension, 'perfunctoryProcess')
  assert.equal(singleFeedback.quote, finding.quote)
  assert.equal(singleFeedback.suggestion, finding.suggestion)

  const withSp = JSON.parse(refinementFeedback({
    base_score: 80,
    final_score: 80,
    evaluations: [],
    feedback: '需要展开惩戒过程。',
    spEvaluation: { enabled: true, findings: [finding] },
  }))
  assert.equal(withSp.spEvaluation.length, 1)
  assert.equal(withSp.spEvaluation[0].dimension, 'perfunctoryProcess')

  const withoutSp = JSON.parse(refinementFeedback({
    base_score: 88,
    final_score: 88,
    evaluations: [],
    feedback: '常规章节通过。',
  }))
  assert.equal('spEvaluation' in withoutSp, false)
})

test('P2-B: reviewReportText exports localized SP findings across 4 locales and leaves non-SP reports unchanged', () => {
  const spReport = {
    reviewStatus: 'complete',
    final_score: 84,
    evaluations: [],
    feedback: '情节扎实，但专项表述可更直白。',
    spEvaluation: {
      enabled: true,
      findings: [{
        dimension: 'lectureFit',
        quote: '沈知秋敲着桌面让她开始报数：“一。”',
        issue: '退回机械报数模板。',
        suggestion: '去掉报数，改为结合当下事件追问。',
        severity: 'major',
      }],
    },
  }

  const expectedHeaders = {
    zh: /## 训诫专项质检[\s\S]*训话贴合与反报数 \/ major/,
    'zh-TW': /## 訓誡專項質檢[\s\S]*訓話貼合與反報數 \/ major/,
    en: /## Discipline \/ SP Specialty Check[\s\S]*Situational Lecture & Anti-Counting \/ major/,
    ja: /## 規律・SP 専門チェック[\s\S]*説諭の適合性と反カウント \/ major/,
  }

  for (const [locale, pattern] of Object.entries(expectedHeaders)) {
    const exported = reviewReportText(spReport, locale)
    assert.match(exported, pattern)
    assert.ok(exported.includes('沈知秋敲着桌面让她开始报数：“一。”'))
  }

  const nonSpExport = reviewReportText({
    reviewStatus: 'complete',
    final_score: 88,
    evaluations: [],
    feedback: '普通章节无专项段落。',
  }, 'zh')
  assert.doesNotMatch(nonSpExport, /训诫专项质检/)
})

test('P2-B: all 4 locale catalogs have parity for new Reader disciplineSpec and CriticPanel SP keys', () => {
  const readerKeys = [
    'activePlanHasDisciplineSpec',
    'disciplineSpecTitle',
    'editDisciplineSpec',
    'saveDisciplineSpec',
    'clearDisciplineSpec',
    'savingDisciplineSpec',
    'disciplineSpecSaved',
    'disciplineSpecCleared',
    'disciplineSpecSaveFailed',
    'disciplineSpecValidationError',
  ]
  const beatKeys = ['scene', 'tension', 'aftermath', 'none']
  const specFieldKeys = ['trigger', 'implement', 'exposureAndPosition', 'intensityArc', 'lectureAngle', 'aftermathState']
  const criticKeys = ['spSectionTitle', 'spFindingsCount', 'spNoFindings', 'spReviseChapter']
  const dimKeys = ['shameAndPressure', 'perfunctoryProcess', 'lectureFit', 'crossChapterRepetition', 'ledgerConsistency']

  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const catalog = JSON.parse(fs.readFileSync(`messages/${locale}.json`, 'utf8'))
    for (const k of readerKeys) assert.equal(typeof catalog.Reader[k], 'string', `${locale}.Reader.${k} missing`)
    for (const k of beatKeys) assert.equal(typeof catalog.Reader.disciplineBeatLabel?.[k], 'string', `${locale}.Reader.disciplineBeatLabel.${k} missing`)
    for (const k of specFieldKeys) assert.equal(typeof catalog.Reader.disciplineSpecFields?.[k], 'string', `${locale}.Reader.disciplineSpecFields.${k} missing`)
    for (const k of criticKeys) assert.equal(typeof catalog.CriticPanel[k], 'string', `${locale}.CriticPanel.${k} missing`)
    for (const k of dimKeys) assert.equal(typeof catalog.CriticPanel.spDimension?.[k], 'string', `${locale}.CriticPanel.spDimension.${k} missing`)
  }
})
