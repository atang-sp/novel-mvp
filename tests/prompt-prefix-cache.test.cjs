const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')
const { buildAdvancedWritingPrompt } = loadTS('src/lib/prompts/advanced.ts')
const { activeLorePrompt } = loadTS('src/lib/lore-activation.ts')

function commonPrefixLength(a, b) {
  const max = Math.min(a.length, b.length)
  let i = 0
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

test('standard prompts share a long byte-identical static prefix across consecutive chapters and continuations in all 4 locales', () => {
  const premise = '【世界观】' + '海港钟楼夜班档案室与严密家规设定。'.repeat(160)
  const longTermOutline = '【长期大纲】' + '第一卷围绕夜班值守、证据核查与关系博弈展开。'.repeat(120)
  const reviewPreferences = '语言克制冷静，细节扎实，严格维持人称与伤势连续性。'
  const pinnedLore = '【沈知秋】(character)：主管，冷静严厉。\n【林晚】(character)：档案员，外柔内刚。'
  const loreText = `${pinnedLore}\n${'【档案室规矩】(rule)：夜班交接不得漏签。\n'.repeat(80)}`
  const priorText = '第2章末：林晚仍在书桌前核对账簿，手上带着轻微擦伤。'
  const existingProse = '夜雨敲打着玻璃窗，灯管发出轻微的电流声。\n\n沈知秋合上文件夹，把戒尺轻轻放在桌沿上。'

  const cases = [
    {
      locale: 'zh',
      chapterDirectiveHeader: '[作者本章要求]',
      contDirectiveHeader: '【本次续写必须严格执行的核心指令——最高优先级】',
      checklistHeader: '【动笔前必须落实的指令复核】',
    },
    {
      locale: 'zh-TW',
      chapterDirectiveHeader: '[作者本章要求]',
      contDirectiveHeader: '【本次續寫必須嚴格執行的核心指令——最高優先級】',
      checklistHeader: '【動筆前必須落實的指令複核】',
    },
    {
      locale: 'en',
      chapterDirectiveHeader: "[Author's Instructions for This Chapter]",
      contDirectiveHeader: '[Core Directions for This Continuation — HIGHEST PRIORITY]',
      checklistHeader: '[Final Checklist Before Writing]',
    },
    {
      locale: 'ja',
      chapterDirectiveHeader: '[著者のこの章への要望]',
      contDirectiveHeader: '【今回の続筆で厳守すべき核心指示——最優先事項】',
      checklistHeader: '【執筆前に必ず実行・確認すべき指示チェックリスト】',
    },
  ]

  for (const item of cases) {
    const provider = getPromptProvider(item.locale)
    const ch2 = provider.buildGenerationPrompt({
      premise,
      longTermOutline,
      reviewPreferences,
      loreText,
      priorText,
      chapterPlanText: 'Chapter 2 plan: inspect the ledger.',
      instruction: 'Chapter 2 unique instruction: examine the blue envelope.',
      activeDirections: 'Keep the rainstorm atmosphere.',
      variantInstruction: '',
      sequence: 2,
      lengthRange: '2800-3500',
      storyLength: 'long',
    })
    const ch3 = provider.buildGenerationPrompt({
      premise,
      longTermOutline,
      reviewPreferences,
      loreText,
      priorText: '第3章前：蓝信封已交到沈知秋手中。',
      chapterPlanText: 'Chapter 3 plan: confront the discrepancy.',
      instruction: 'Chapter 3 unique instruction: question the forged stamp.',
      activeDirections: 'No interruption from outside.',
      variantInstruction: '',
      sequence: 3,
      lengthRange: '2800-3500',
      storyLength: 'long',
    })

    const staticExpectedLen = premise.length + longTermOutline.length + reviewPreferences.length + loreText.length
    const consecutiveShared = commonPrefixLength(ch2, ch3)
    assert.ok(
      consecutiveShared > staticExpectedLen,
      `${item.locale}: consecutive chapters must share full static prefix (got ${consecutiveShared}, expected > ${staticExpectedLen})`,
    )
    assert.ok(
      consecutiveShared / ch2.length > 0.85,
      `${item.locale}: expected >85% shared prefix ratio for consecutive chapters, got ${(consecutiveShared / ch2.length * 100).toFixed(1)}%`,
    )

    // Directives and checklist remain in the high-priority tail after static context.
    assert.ok(ch2.indexOf(item.chapterDirectiveHeader) > consecutiveShared)
    assert.ok(ch2.indexOf(item.checklistHeader) > ch2.indexOf(item.chapterDirectiveHeader))

    // Same-chapter generation -> continuation 1 -> continuation 2 share the full static prefix.
    const cont1 = provider.buildContinuationPrompt({
      premise,
      longTermOutline,
      reviewPreferences,
      loreText,
      priorText,
      chapterPlanText: 'Chapter 2 plan: inspect the ledger.',
      existingProse,
      originalChapterGoal: 'Chapter 2 unique instruction: examine the blue envelope.',
      activeDirections: 'Keep the rainstorm atmosphere.',
      continuationInstruction: 'First continuation: focus on dialogue tension.',
      variantInstruction: '',
      sequence: 2,
      lengthRange: '800-1200',
      storyLength: 'long',
    })
    const cont2 = provider.buildContinuationPrompt({
      premise,
      longTermOutline,
      reviewPreferences,
      loreText,
      priorText,
      chapterPlanText: 'Chapter 2 plan: inspect the ledger.',
      existingProse,
      originalChapterGoal: 'Chapter 2 unique instruction: examine the blue envelope.',
      activeDirections: 'Keep the rainstorm atmosphere.',
      continuationInstruction: 'Second continuation: skip punishment and calm down.',
      variantInstruction: '',
      sequence: 2,
      lengthRange: '800-1200',
      storyLength: 'long',
    })

    const genToContShared = commonPrefixLength(ch2, cont1)
    assert.ok(
      genToContShared > staticExpectedLen,
      `${item.locale}: generation -> continuation must share full static prefix (got ${genToContShared}, expected > ${staticExpectedLen})`,
    )
    const contToContShared = commonPrefixLength(cont1, cont2)
    assert.ok(
      contToContShared > staticExpectedLen + priorText.length + existingProse.length,
      `${item.locale}: cont1 -> cont2 must share static + mid + existingProse prefix (got ${contToContShared})`,
    )
    assert.ok(cont2.indexOf(item.contDirectiveHeader) > cont2.indexOf(existingProse))
    assert.ok(cont2.indexOf(item.checklistHeader) > cont2.indexOf(item.contDirectiveHeader))

    // Multi-stage prompt shares static prefix across Stage 1 -> Stage 2 -> Stage 3.
    const st1 = provider.buildMultiStagePrompt({
      stage: 1,
      premise,
      outline: longTermOutline,
      reviewPreferences,
      loreText,
      writingMemory: priorText,
      chapterPlanText: 'Stage plan',
      instruction: 'Stage 1 instruction',
    })
    const st2 = provider.buildMultiStagePrompt({
      stage: 2,
      premise,
      outline: longTermOutline,
      reviewPreferences,
      loreText,
      writingMemory: priorText,
      chapterPlanText: 'Stage plan',
      context: existingProse,
      instruction: 'Stage 2 instruction',
      supplementalInstruction: 'Shift to quiet negotiation.',
    })
    const stageShared = commonPrefixLength(st1, st2)
    assert.ok(
      stageShared > staticExpectedLen + priorText.length,
      `${item.locale}: stage1 -> stage2 must share static + memory prefix (got ${stageShared})`,
    )
    const legacyCh2 = `[作者本章要求]\nChapter 2 unique instruction: examine the blue envelope.\n作者本章要求决定后续剧情。\n\n[世界观与初始背景]\n${premise}`
    const legacyCh3 = `[作者本章要求]\nChapter 3 unique instruction: question the forged stamp.\n作者本章要求决定后续剧情。\n\n[世界观与初始背景]\n${premise}`
    const legacyShared = commonPrefixLength(legacyCh2, legacyCh3)
    console.info(`[prompt-prefix-cache.${item.locale}]`, {
      legacySharedChars: legacyShared,
      newConsecutiveSharedChars: consecutiveShared,
      newConsecutiveTotalChars: ch2.length,
      newConsecutiveRatioPct: Number(((consecutiveShared / ch2.length) * 100).toFixed(2)),
      newGenToContSharedChars: genToContShared,
      newContToContSharedChars: contToContShared,
      newContToContRatioPct: Number(((contToContShared / cont1.length) * 100).toFixed(2)),
    })
  }
})

test('buildAdvancedWritingPrompt shares static prefix and keeps latest directions in the tail', () => {
  const authorInstruction = '海边灯塔维修故事。'.repeat(200)
  const outline = '第1章：上岛检查。第2章：暴雨夜抢修。'.repeat(80)
  const reviewPreferences = '第一人称，克制写实。'
  const lore = '程澜：维修员。雾笛：故障待修。'.repeat(60)
  const continuity = '当前位于灯塔二层。'
  const prose = '海风从破窗灌进来。'

  const a = buildAdvancedWritingPrompt({
    locale: 'zh',
    authorInstruction,
    outline,
    reviewPreferences,
    lore,
    continuity,
    existingProse: prose,
    chapterInstruction: '修好灯罩',
    continuationInstruction: '先检查电路保险丝',
    task: '续写 500 字',
  })
  const b = buildAdvancedWritingPrompt({
    locale: 'zh',
    authorInstruction,
    outline,
    reviewPreferences,
    lore,
    continuity,
    existingProse: prose,
    chapterInstruction: '修好灯罩',
    continuationInstruction: '改为先去顶层关闭雾笛阀门',
    task: '续写 500 字',
  })
  const shared = commonPrefixLength(a, b)
  assert.ok(shared > authorInstruction.length + outline.length + reviewPreferences.length + lore.length + continuity.length + prose.length)
  assert.ok(b.indexOf('【本次续写必须严格执行的核心指令——最高优先级】') > b.indexOf('[本章原定目标'))
  assert.ok(b.indexOf('【动笔前必须落实的指令复核】') > b.indexOf('【本次续写必须严格执行的核心指令——最高优先级】'))
})

test('activeLorePrompt orders pinned cards deterministically by id when ids are present', () => {
  const cardA = { id: 'a-id', name: '甲', aliases: [], category: 'character', content: '设定甲', entity_state: {}, pinned: true }
  const cardB = { id: 'b-id', name: '乙', aliases: [], category: 'character', content: '设定乙', entity_state: {}, pinned: true }
  const cardC = { id: 'c-id', name: '丙', aliases: [], category: 'rule', content: '设定丙', entity_state: {}, pinned: false }
  const first = activeLorePrompt([cardB, cardC, cardA], '丙', c => `${c.id}:${c.name}`)
  const second = activeLorePrompt([cardA, cardB, cardC], '丙', c => `${c.id}:${c.name}`)
  assert.equal(first, second)
  assert.equal(first, 'a-id:甲\nb-id:乙\nc-id:丙')
})
