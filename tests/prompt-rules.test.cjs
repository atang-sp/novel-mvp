const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { CORE_RULE_ORDER, getLocaleRules, renderCoreRules } = loadTS('src/lib/prompts/rules/index.ts')
const {
  getGlobalWritingBaseline,
  getDisciplineCraftGuidance,
  getEditorialDisciplineRule,
  buildFinalChecklist,
} = loadTS('src/lib/prompts/shared.ts')
const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')

const LOCALES = ['zh', 'zh-TW', 'en', 'ja']

const sampleSpec = {
  trigger: '复核单据时发现私改签字日期并隐瞒不报',
  implement: '紫檀戒尺',
  exposureAndPosition: '自己脱了裤子光着屁股趴在书桌沿上',
  intensityArc: '前三记立规慢打，中段针对隐瞒原因加重力度至哭出声，最后两记定格余痛',
  lectureAngle: '拆解她宁可担责也要替副手遮掩的侥幸心理',
  aftermathState: '屁股上留下清晰红肿尺印，当晚只能侧躺或扶桌站立',
  location: '书房',
  tone: '冷处理',
  turningPoint: '中途突然来电打断后继续',
}

test('CORE_RULE_ORDER has <= 5 rules and every locale defines non-empty rules rendered 1..5', () => {
  assert.ok(CORE_RULE_ORDER.length <= 5 && CORE_RULE_ORDER.length > 0)
  for (const locale of LOCALES) {
    const rules = getLocaleRules(locale)
    for (const id of CORE_RULE_ORDER) {
      assert.ok(rules.rules[id].title.trim().length > 0, `${locale}.${id}.title non-empty`)
      assert.ok(rules.rules[id].body.trim().length > 0, `${locale}.${id}.body non-empty`)
    }
    const baseline = getGlobalWritingBaseline(locale, { mode: 'standard' })
    for (let i = 1; i <= CORE_RULE_ORDER.length; i++) {
      assert.ok(baseline.includes(`${i}. `), `${locale} baseline contains numbered rule ${i}`)
    }
    assert.equal(baseline, renderCoreRules(locale, 'standard', locale))
  }
})

test('single-source reuse: baseline, craft guidance, editorial rule, checklist, and stage 3 pull from rules/', () => {
  for (const locale of LOCALES) {
    const rules = getLocaleRules(locale)

    const baseline = getGlobalWritingBaseline(locale, { mode: 'standard' })
    for (const id of CORE_RULE_ORDER) {
      assert.ok(baseline.includes(rules.rules[id].title), `${locale} baseline includes rule title ${id}`)
      assert.ok(baseline.includes(rules.rules[id].body), `${locale} baseline includes rule body ${id}`)
    }

    const craftExec = getDisciplineCraftGuidance(locale, { sequence: 2, requireExecution: true })
    assert.ok(craftExec.startsWith(rules.craft.headingExecute), `${locale} craftExec heading matches rules`)
    assert.ok(craftExec.includes(rules.craft.sceneGoals), `${locale} craftExec includes sceneGoals`)
    assert.ok(!craftExec.includes(rules.craft.optionalNote), `${locale} craftExec omits optionalNote`)

    const craftOpt = getDisciplineCraftGuidance(locale, { sequence: 2, requireExecution: false })
    assert.ok(craftOpt.startsWith(rules.craft.headingOptional), `${locale} craftOpt heading matches rules`)
    assert.ok(craftOpt.includes(rules.craft.sceneGoals), `${locale} craftOpt includes sceneGoals`)
    assert.ok(craftOpt.includes(rules.craft.optionalNote), `${locale} craftOpt includes optionalNote`)

    assert.equal(getEditorialDisciplineRule(locale), rules.editorial)

    const checklist = buildFinalChecklist(locale, {
      chapterGoal: '写惩戒',
      disciplineSpec: sampleSpec,
      isContinuation: false,
    })
    assert.ok(checklist.includes(rules.echoLine), `${locale} checklist echoes rules.echoLine`)

    const provider = getPromptProvider(locale)
    const stage3Short = provider.buildMultiStagePrompt({
      stage: 3,
      premise: '背景',
      instruction: '写惩戒',
      storyLength: 'short',
      hasExplicitPunishmentIntent: true,
    })
    assert.ok(stage3Short.includes(rules.stagePlain), `${locale} stage 3 short includes rules.stagePlain`)

    const stage3Long = provider.buildMultiStagePrompt({
      stage: 3,
      premise: '背景',
      instruction: '写惩戒',
      storyLength: 'long',
      hasExplicitPunishmentIntent: true,
    })
    assert.ok(stage3Long.includes(rules.stagePlain), `${locale} stage 3 long includes rules.stagePlain`)
  }
})

test('positive framing & prohibition budget: zh prompt has 5 positive goals, head/tail echo, and <= 8 prohibitions', () => {
  const rules = getLocaleRules('zh')
  const provider = getPromptProvider('zh')
  const system = provider.getSystemPrompt({ recentDisciplineLog: [], sequence: 3, requireExecution: true })
  const generation = provider.buildGenerationPrompt({
    premise: '前提',
    longTermOutline: '无',
    loreText: '无',
    priorText: '前情',
    instruction: '写惩戒',
    variantInstruction: '',
    sequence: 3,
    lengthRange: '3000-4000字',
    disciplineSpec: sampleSpec,
    chapterPlanText: '[第3章节奏计划]',
    activeDirections: '',
    hasExplicitInstruction: true,
  })

  // Contains the 5 positive scene goals ①..⑤
  for (const marker of ['①', '②', '③', '④', '⑤']) {
    assert.ok(system.includes(marker), `system includes positive goal ${marker}`)
  }

  // Head/tail rule echo
  assert.ok(system.includes(rules.rules['plain-words'].body))
  assert.ok(generation.includes(rules.echoLine))

  // Prohibition count in system + final checklist is bounded (<= 8, down from 20)
  const checklistStart = generation.indexOf('【动笔前必须落实的指令复核】')
  assert.ok(checklistStart >= 0)
  const combined = `${system}\n${generation.slice(checklistStart)}`
  const matches = combined.match(/严禁|禁止|绝不|不得|不可|不要|杜绝/g) ?? []
  assert.ok(matches.length <= 8, `expected <= 8 prohibition markers, got ${matches.length}: ${matches.join(', ')}`)
})
