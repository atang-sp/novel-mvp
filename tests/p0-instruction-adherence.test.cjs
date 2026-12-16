const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { generationRpc } = require('./fixtures/generation-rpc.cjs')

const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')
const { advancedWritingSystem } = loadTS('src/lib/prompts/advanced.ts')
const { getDisciplineCraftGuidance } = loadTS('src/lib/prompts/shared.ts')
const { DISCIPLINE_STRUCTURES, selectNextDisciplineStructure } = loadTS('src/lib/prompts/discipline-structures.ts')
const { enforceContextBudget, GENERATION_CONTEXT_CHAR_BUDGET } = loadTS('src/lib/context-budget.ts')
const {
  LEGACY_OUTLINE_COMPRESS_THRESHOLD,
  formatWritingMemory,
  writingMemory,
  writingOutline,
} = loadTS('src/lib/memory-context.ts')
const { defaultSerialState, initialSerialState } = loadTS('src/lib/serial-continuity.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const draftId = '00000000-0000-4000-8000-000000000010'
const req1 = '00000000-0000-4000-8000-000000000021'

test('P0: buildGenerationPrompt places buildFinalChecklist at the very end, includes activeDirections, and adapts lengthNote for sequence > 1 across all 4 locales', () => {
  const cases = [
    {
      locale: 'zh',
      checklistHeader: '【动笔前必须落实的指令复核】',
      lengthHeader: '[篇幅与输出约束]',
      seq1Match: /注重世界观的细致铺垫/,
      seq3Match: /第 3 章，直接推进本章核心冲突/,
      objectivePrefix: /严格落实本章核心要求：/,
    },
    {
      locale: 'zh-TW',
      checklistHeader: '【動筆前必須落實的指令複核】',
      lengthHeader: '[篇幅與輸出約束]',
      seq1Match: /注重世界觀的細緻鋪墊/,
      seq3Match: /第 3 章，直接推進本章核心衝突/,
      objectivePrefix: /嚴格落實本章核心要求：/,
    },
    {
      locale: 'en',
      checklistHeader: '[Final Checklist Before Writing]',
      lengthHeader: '[Length & Output Constraints]',
      seq1Match: /develop the setting, atmosphere, and character setup carefully/,
      seq3Match: /Chapter 3 of an ongoing serial/,
      objectivePrefix: /Fulfill this chapter's core direction:/,
    },
    {
      locale: 'ja',
      checklistHeader: '【執筆前に必ず実行・確認すべき指示チェックリスト】',
      lengthHeader: '[文字数と出力制約]',
      seq1Match: /世界観の緻密な伏線と背景設定に重点/,
      seq3Match: /第3章です。すでに説明済みの世界観や背景を繰り返さず/,
      objectivePrefix: /本章の核心指示を確実に実行する：/,
    },
  ]

  for (const item of cases) {
    const provider = getPromptProvider(item.locale)
    const prompt1 = provider.buildGenerationPrompt({
      premise: 'Premise',
      longTermOutline: 'Outline',
      loreText: 'Lore',
      priorText: 'Prior',
      instruction: 'Core chapter goal',
      activeDirections: 'Active constraint: keep tension high',
      variantInstruction: '',
      sequence: 1,
      lengthRange: '3000–4000',
      storyLength: 'long',
    })
    assert.match(prompt1, item.seq1Match)

    const prompt3 = provider.buildGenerationPrompt({
      premise: 'Premise',
      longTermOutline: 'Outline',
      loreText: 'Lore',
      priorText: 'Prior',
      instruction: 'Core chapter goal',
      activeDirections: 'Active constraint: keep tension high',
      variantInstruction: '',
      sequence: 3,
      lengthRange: '3000–4000',
      storyLength: 'long',
    })
    assert.match(prompt3, item.seq3Match)
    assert.match(prompt3, item.objectivePrefix)

    const activeIdx = prompt3.indexOf('Active constraint: keep tension high')
    const lengthIdx = prompt3.indexOf(item.lengthHeader)
    const checklistIdx = prompt3.indexOf(item.checklistHeader)
    assert.ok(activeIdx >= 0 && lengthIdx > activeIdx, `${item.locale}: activeDirections must appear before length constraints`)
    assert.ok(checklistIdx > lengthIdx, `${item.locale}: finalChecklist must appear at the very end after length constraints`)
    assert.doesNotMatch(prompt3.slice(checklistIdx), /不重复已写完部分|不重複已寫部分|without repeating completed prose|既出部分を繰り返さず/)
  }
})

test('P0: writingOutline compresses legacy outlines above LEGACY_OUTLINE_COMPRESS_THRESHOLD and caps older chapters', () => {
  assert.equal(LEGACY_OUTLINE_COMPRESS_THRESHOLD, 8000)
  const chapters = Array.from({ length: 40 }, (_, i) => `第${i + 1}章：${'核心事件推进与角色状态记录。'.repeat(20)}`).join('\n')
  assert.ok(chapters.length > LEGACY_OUTLINE_COMPRESS_THRESHOLD)

  const rendered = writingOutline({}, chapters, 'zh')
  assert.ok(rendered.length < chapters.length)
  assert.ok(rendered.length < 10000)
  assert.match(rendered, /第40章：/)
  assert.match(rendered, /第31章：/)
})

test('P0: enforceContextBudget snaps trimmed sections cleanly on line boundaries and preserves priority-1 sections', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `第${i + 1}条记录：这是一段较长的背景记录内容。`).join('\n')
  const budgeted = enforceContextBudget([
    { label: 'system', content: 'SYSTEM_CORE', priority: 1 },
    { label: 'outline', content: lines, priority: 3 },
  ], 320)

  assert.ok(budgeted.totalChars <= 320)
  assert.equal(budgeted.sections.find(s => s.label === 'system').content, 'SYSTEM_CORE')
  const trimmedOutline = budgeted.sections.find(s => s.label === 'outline').content
  assert.ok(trimmedOutline.endsWith('\n…'))
})

test('P0: /api/generate enforces GENERATION_CONTEXT_CHAR_BUDGET while preserving author directions and placing checklist last', async () => {
  const captured = []
  const state = initialSerialState('third', '林晚', '在高压规训下查清账目真相', [
    { chapter: 1, objective: '立规', beats: ['确立家法'], requiredPayoffs: [] },
    { chapter: 2, objective: '试探', beats: ['隐瞒漏洞'], requiredPayoffs: [] },
    { chapter: 3, objective: '清算', beats: ['当面核账并受罚'], requiredPayoffs: [], disciplineBeat: 'scene' },
    { chapter: 4, objective: '余波', beats: ['带伤复盘'], requiredPayoffs: [] },
    { chapter: 5, objective: '转折', beats: ['信任重构'], requiredPayoffs: [] },
  ])
  state.lastReviewedChapter = 2
  state.facts = [{ key: '账本位置', value: '账本锁在书房抽屉', evidence: { chapter: 2, quote: '账本锁在书房抽屉' } }]

  const hugeOutline = Array.from({ length: 60 }, (_, i) => `第${i + 1}章：${'旧章大纲与人物细节。'.repeat(30)}`).join('\n')
  const loreCards = Array.from({ length: 12 }, (_, i) => ({
    name: `设定卡${i}`,
    aliases: [],
    category: 'rule',
    content: `规则${i}：${'详尽设定描述。'.repeat(120)}`,
    entity_state: {},
    pinned: true,
    archived: false,
  }))

  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => {
      if (table === 'stories') {
        const storyRow = {
          id: storyId,
          premise: '世界观前提设定。' + '长前提背景。'.repeat(1200),
          long_term_outline: hugeOutline,
          review_preferences: '保持冷静压抑。',
          settings: { serialState: state, language: 'zh', storyLength: 'long', creationMode: 'tag', tagIds: ['sp', 'ruler'], authorOutline: '作者长期大纲。'.repeat(600) },
          last_memory_sequence: 2,
          last_allocated_sequence: 2,
          chapter_visibility_revision: 0,
        }
        const eqChain = {
          eq: () => eqChain,
          single: async () => ({ data: storyRow, error: null }),
        }
        return { select: () => eqChain }
      }
      if (table === 'story_segments') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: [{ sequence: 2 }], error: null }),
              }),
            }),
          }),
        }
      }
      return { select: () => ({ eq: async () => ({ data: loreCards, error: null }) }) }
    },
    rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
  }
  const admin = {
    rpc: generationRpc,
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) }) }) }),
  }
  const realPrompts = loadTS('src/lib/prompts/index.ts')
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    '@/lib/prompts': realPrompts,
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async () => ({ ok: true, state }),
    },
    '@/lib/record-generation-prompt': {
      recordGenerationPrompt: async () => true,
      finalizeGenerationPromptScope: async () => true,
    },
    ai: {
      ...require('ai'),
      streamText: input => {
        captured.push(input)
        return { fullStream: (async function* () { yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })

  const authorDir = '林晚必须当场脱了裤子光着屁股挨打，不得省略过程。'
  const response = await route.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req1,
      storyId,
      draftId,
      instruction: authorDir,
      length: 'serial',
      sequence: 3,
    }),
  }))
  assert.equal(response.status, 200)
  await response.text()
  assert.equal(captured.length, 1)

  const { system, prompt } = captured[0]
  assert.ok(system.length + prompt.length <= GENERATION_CONTEXT_CHAR_BUDGET + 2500, 'budget cap must bound context growth')
  assert.ok(prompt.length < 22000, 'prompt must be trimmed below raw ~27k size')
  assert.ok(prompt.includes(authorDir))
  assert.match(system, /本章须完整落实惩戒执行/)
  const checklistIdx = prompt.indexOf('【动笔前必须落实的指令复核】')
  const lengthIdx = prompt.indexOf('[篇幅与输出约束]')
  assert.ok(checklistIdx > lengthIdx)
  assert.ok(prompt.slice(checklistIdx).includes(authorDir))
})

test('P0: advanced mode with SP intent rotates discipline structures and places SP continuity before facts, while non-SP advanced mode omits SP blocks', () => {
  const state = defaultSerialState('第三人称', '主角：林晚', true)
  state.lastReviewedChapter = 2
  state.disciplineLog = [
    {
      id: 'd1',
      chapter: 1,
      reason: '迟到',
      by: '沈知秋',
      to: '林晚',
      implement: '木尺',
      position: '趴在桌沿',
      location: '书房',
      severity: 'medium',
      witnesses: [],
      structure: 'cold-burst',
      evidence: { chapter: 1, quote: '十下木尺' },
    },
  ]
  state.injuries = [{
    id: 'inj1',
    who: '林晚',
    area: '后臀',
    severity: '红肿',
    sinceChapter: 1,
    evidence: { chapter: 1, quote: '红肿' },
  }]
  state.facts = [
    { key: '旧钥匙', value: '藏在暗格', evidence: { chapter: 1, quote: '藏在暗格' } },
    { key: '钥匙', value: '放在抽屉', evidence: { chapter: 2, quote: '放在抽屉' } },
  ]
  state.promises = [{ id: 'p1', dueChapter: 3, description: '交接账目', evidence: { chapter: 2, quote: '交接账目' } }]

  const spAdvSystem = advancedWritingSystem('zh', {
    suppressDefaultTrope: false,
    recentDisciplineLog: state.disciplineLog,
    sequence: 3,
    requireExecution: true,
  })
  assert.match(spAdvSystem, /本章须完整落实惩戒执行/)
  assert.doesNotMatch(spAdvSystem, /【冷处理后爆发】/)

  const spMemory = writingMemory(state, 3, '林晚 账目', true, { includeSpContinuity: true })
  const spRendered = formatWritingMemory(spMemory, 'zh', {
    sequence: 3,
    advanced: true,
    includeSpContinuity: true,
    requireExecution: true,
  })
  const discIdx = spRendered.indexOf('[训诫连续性]')
  const promiseIdx = spRendered.indexOf('[待兑现承诺]')
  const factIdx = spRendered.indexOf('[已确立关键事实]')
  assert.ok(discIdx >= 0 && promiseIdx > discIdx && factIdx > discIdx)
  assert.match(spRendered, /\[近期惩罚摘要与本章避重建议/)

  const nonSpMemory = writingMemory(state, 3, '林晚 账目', true)
  const nonSpRendered = formatWritingMemory(nonSpMemory, 'zh', { sequence: 3, advanced: true })
  assert.doesNotMatch(nonSpRendered, /\[训诫连续性\]/)
  assert.doesNotMatch(nonSpRendered, /近期惩罚摘要/)
})

test('P0: selectNextDisciplineStructure with requireExecution never selects interrupted or lecture-only across chapters 1-20', () => {
  const recent = [{ chapter: 1, structure: 'cold-burst' }]
  for (let seq = 1; seq <= 20; seq++) {
    const picked = selectNextDisciplineStructure(recent, seq, undefined, { requireExecution: true })
    assert.equal(picked.completesExecution, true)
    assert.notEqual(picked.id, 'interrupted')
    assert.notEqual(picked.id, 'lecture-only')
  }

  const allPicked = new Set()
  for (let seq = 1; seq <= 20; seq++) {
    allPicked.add(selectNextDisciplineStructure([], seq).id)
  }
  assert.equal(allPicked.size, DISCIPLINE_STRUCTURES.length)

  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const guidance = getDisciplineCraftGuidance(locale, { recentDisciplineLog: recent, sequence: 3, requireExecution: true })
    assert.ok(guidance.length > 80)
  }
})
