const { generationRpc } = require('./fixtures/generation-rpc.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

const { isLoreCardActive, activeLorePrompt } = loadTS('src/lib/lore-activation.ts')
const { findUniqueSelectedSpan, replaceSourceSpan } = loadTS('src/lib/selection-rewrite.ts')

test('pinned character stays active when first-person prose omits every name', () => {
  const card = { name: '沈见微', aliases: ['沈老师'], pinned: true }
  assert.equal(isLoreCardActive(card, '她冷冷地看着我。'), true)
  assert.equal(isLoreCardActive({ ...card, pinned: false }, '她冷冷地看着我。'), false)
  assert.equal(isLoreCardActive({ ...card, pinned: false }, '沈老师冷冷地看着我。'), true)
})

test('active lore stays bounded and prioritizes pinned cards over a large archive', () => {
  const cards = [
    { name: '全书连续性档案', aliases: [], pinned: true, category: 'rule', content: '重复档案', entity_state: {} },
    { name: '沈见微', aliases: [], pinned: true, category: 'character', content: '冷静的负责人', entity_state: {} },
    ...Array.from({ length: 20 }, (_, index) => ({ name: `卡${index}`, aliases: [], pinned: false, category: 'rule', content: '设定'.repeat(1000), entity_state: {} })),
  ]
  const text = activeLorePrompt(cards, cards.map(card => card.name).join(' '), card => `${card.name}:${card.content}`)
  assert.ok(text.length <= 8000)
  assert.match(text, /^沈见微:/)
  assert.doesNotMatch(text, /重复档案/)
})

test('selected prose maps to one raw span despite paragraph whitespace differences', () => {
  const source = '她停下。\n\n我没有回答。其余正文保留。'
  const span = findUniqueSelectedSpan(source, '她停下。\n我没有回答。')
  assert.deepEqual(span, { start: 0, end: 12 })
  assert.equal(replaceSourceSpan(source, span, '她停下，我攥紧了手。'), '她停下，我攥紧了手。其余正文保留。')
  assert.equal(findUniqueSelectedSpan('他点头。他点头。', '他点头。'), null)
})

test('pin and saved edit migrations retain owner controls', () => {
  const migration = fs.readFileSync('supabase/migrations/20260925093426_pin_lore_cards.sql', 'utf8')
  assert.match(migration, /add column pinned boolean not null default false/)
  assert.match(migration, /auth\.uid\(\)/)
  assert.match(migration, /v_content <> p_expected_content/)
  assert.match(migration, /grant execute on function public\.replace_story_segment\(uuid,uuid,text,text\) to authenticated/)
})

test('ordinary chapter generation injects pinned lore with only pronouns in the request', async () => {
  const prompts = []
  const serialState = defaultSerialState('我在这里', '设定')
  serialState.lastReviewedChapter = 1
  serialState.facts = [{ key: '木尺归属', value: '木尺留在陈恪的抽屉', evidence: { chapter: 1, quote: '陈恪把木尺收进抽屉。' } }]
  serialState.chapterPlans = [{ chapter: 2, objective: '测试推进', beats: ['对话', '收束'], requiredPayoffs: [] }]
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => table === 'stories'
      ? { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: 'story', premise: '设定', settings: { serialState }, last_memory_sequence: 1 }, error: null }) }) }) }) }
      : table === 'story_segments'
        ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [{ sequence: 1, title: '', content: '陈恪把木尺收进抽屉。' }], error: null }) }) }) }) }
        : { select: () => ({ eq: async () => ({ data: [{ name: '沈见微', aliases: [], category: 'character', content: '冷静', entity_state: {}, pinned: true }], error: null }) }) },
    rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
  }
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: generationRpc }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test' }) },
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async () => ({ ok: true, state: serialState }),
    },
    '@/lib/prompts': { getPromptProvider: () => ({ formatLoreCard: name => name,
      getVariantInstruction: () => '', getSystemPrompt: () => '', buildGenerationPrompt: ({ loreText, priorText }) => `${loreText}\n${priorText}` }) },
    '@/lib/chapter-stream': {
      GenerationMessage: class extends Error {},
      streamFinishErrorCode: () => null,
      chapterStreamResponse: async parts => {
        for await (const part of parts) { void part }
        return new Response('ok')
      },
    },
    ai: { streamText: input => { prompts.push(input.prompt); return { fullStream: (async function* () {})() } } },
  })
  const response = await route.POST(new Request('http://localhost/api/generate', { method: 'POST',
    body: JSON.stringify({ requestId: '00000000-0000-4000-8000-000000000002', storyId: '00000000-0000-4000-8000-000000000001',
      instruction: '她冷冷地看着我。', length: 'short', sequence: 2 }),
  }))
  assert.equal(response.status, 200)
  await response.text()
  assert.equal(prompts.length, 1)
  assert.match(prompts[0], /全局常驻角色：沈见微/)
  assert.match(prompts[0], /即使只出现代词/)
  assert.match(prompts[0], /木尺留在陈恪的抽屉/)
  assert.doesNotMatch(prompts[0], /陈恪把木尺收进抽屉/)
  assert.match(prompts[0], /\[前情衔接提醒\].*物品归属/)
})
