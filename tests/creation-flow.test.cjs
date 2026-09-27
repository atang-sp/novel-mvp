const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')
const { getQuickStoryPresets } = loadTS('src/lib/quick-story-presets.ts')

function creator() {
  let saved
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      if (table === 'adult_terms_acceptances') return { upsert: async () => ({ error: null }) }
      if (table === 'stories') return { insert: rows => {
        saved = rows[0]
        return { select: () => ({ single: async () => ({ data: { id: 'story-1' }, error: null }) }) }
      } }
      throw new Error(`unexpected table: ${table}`)
    },
  }
  const { createStoryForGeneration } = loadTS('src/app/[locale]/stories/new/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    'next-intl/server': { getTranslations: async () => key => key },
    'next/navigation': { redirect: () => {} },
  })
  return { createStoryForGeneration, saved: () => saved }
}

function form(fields) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ adult_terms: '2026-09-21', language: 'zh', ...fields })) data.set(key, value)
  return data
}

test('quick creation preserves the chosen relationship, style, elements and custom notes', async () => {
  const { pairings, styles, elements } = getQuickStoryPresets('zh')
  const { createStoryForGeneration, saved } = creator()
  const f = form({ creationMode: 'quick', pairingId: pairings[0].id,
    styleId: styles[5].id, notes: '加入一场真诚的道歉。' })
  f.append('elementIds', elements[0].id)
  const result = await createStoryForGeneration(f)
  assert.deepEqual(result, { id: 'story-1' })
  assert.equal(saved().settings.creationMode, 'quick')
  assert.match(saved().premise, /加入一场真诚的道歉/)
  assert.match(saved().premise, /温柔修复/)
  assert.match(saved().premise, new RegExp(elements[0].prompt))
  assert.equal(saved().title, `${pairings[0].names} 的故事`)
})

test('advanced creation persists edited character, opening and world setting', async () => {
  const { createStoryForGeneration, saved } = creator()
  const result = await createStoryForGeneration(form({ creationMode: 'advanced', title: '自定义小说',
    premise: '自定义世界观。', characterCards: '成年角色甲，31岁。', opening: '两人在车站对话。' }))
  assert.deepEqual(result, { id: 'story-1' })
  assert.equal(saved().settings.creationMode, 'advanced')
  assert.equal(saved().settings.characterCards, '成年角色甲，31岁。')
  assert.match(saved().premise, /两人在车站对话/)
  assert.match(saved().premise, /自定义世界观/)
})

test('both first chapter links start the three stage reader', () => {
  const library = fs.readFileSync('src/app/[locale]/stories/page.tsx', 'utf8')
  const advanced = fs.readFileSync('src/app/[locale]/stories/new/AdvancedStoryForm.tsx', 'utf8')
  const quick = fs.readFileSync('src/app/[locale]/stories/new/QuickStoryForm.tsx', 'utf8')
  assert.match(library, /\?init=multi/)
  assert.match(advanced, /\?init=multi/)
  assert.match(quick, /\?init=multi/)
})
