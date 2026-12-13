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
      if (table === 'user_balances') return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: 'owner' }, error: null }) }) }),
      }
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
    'server-only': {},
  })
  return { createStoryForGeneration, saved: () => saved }
}

function form(fields) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ adult_terms: '2026-09-21', language: 'zh', ...fields })) data.set(key, value)
  return data
}

test('quick creation preserves the chosen relationship, style, elements and custom notes', async () => {
  const originalRandom = Math.random
  Math.random = () => 0
  try {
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
  } finally {
    Math.random = originalRandom
  }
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

test('tag creation includes presets, custom category text, and notes', async () => {
  const { createStoryForGeneration, saved } = creator()
  const data = form({ creationMode: 'tag', customTag_world: '海边城市', notes: '加入一场对话' })
  data.append('tagIds', 'modern_corp')
  assert.deepEqual(await createStoryForGeneration(data), { id: 'story-1' })
  assert.match(saved().premise, /现代都市背景/)
  assert.match(saved().premise, /海边城市/)
  assert.match(saved().premise, /加入一场对话/)
})

test('advanced creation saves free-form instructions and rejects whitespace-only input', async () => {
  const { createStoryForGeneration, saved } = creator()
  const data = form({ creationMode: 'advanced', title: '未命名故事', premise: '角色甲和乙在自定义城市相遇。', storyLength: 'short' })
  assert.deepEqual(await createStoryForGeneration(data), { id: 'story-1' })
  assert.equal(saved().premise, '角色甲和乙在自定义城市相遇。')
  assert.deepEqual(saved().settings.serialState.chapterPlans, [])
  assert.equal(saved().settings.characterCards, '')
  assert.equal(saved().settings.opening, '')
  assert.equal(saved().settings.storyLength, 'short')
  assert.deepEqual(await createStoryForGeneration(form({ creationMode: 'advanced', title: '未命名故事', premise: '   ' })), { error: 'missingPrompt' })
})

test('opening links let the reader select generation according to the story mode', () => {
  const library = fs.readFileSync('src/app/[locale]/stories/StoryCard.tsx', 'utf8')
  const advanced = fs.readFileSync('src/app/[locale]/stories/new/AdvancedStoryForm.tsx', 'utf8')
  const tag = fs.readFileSync('src/app/[locale]/stories/new/TagStoryForm.tsx', 'utf8')
  assert.match(library, /\?init=multi/)
  assert.match(library, /\?view=start/)
  assert.match(advanced, /\?init=true/)
  assert.match(tag, /\?init=multi/)
})

test('deleteStory requires login and validates story id before calling rpc', async () => {
  let calledRpc = null
  let currentUser = { id: 'owner' }
  const client = {
    auth: { getUser: async () => ({ data: { user: currentUser } }) },
    rpc: async (name, params) => {
      calledRpc = { name, params }
      return { data: true, error: null }
    }
  }
  const { deleteStory } = loadTS('src/app/[locale]/stories/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    'next-intl/server': { getTranslations: async () => key => key },
    'next/cache': { revalidatePath: () => {} }
  })

  // Invalid uuid
  const invalidRes = await deleteStory('invalid-uuid')
  assert.equal(invalidRes.success, false)
  assert.equal(calledRpc, null)

  // Not logged in
  currentUser = null
  const unauthRes = await deleteStory('00000000-0000-0000-0000-000000000001')
  assert.equal(unauthRes.success, false)
  assert.equal(calledRpc, null)

  // Valid deletion
  currentUser = { id: 'owner' }
  const validRes = await deleteStory('00000000-0000-0000-0000-000000000001')
  assert.equal(validRes.success, true)
  assert.deepEqual(calledRpc, { name: 'delete_story', params: { p_story_id: '00000000-0000-0000-0000-000000000001' } })
})
