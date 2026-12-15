const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { chapterLengths, generationTarget, stageLengthTarget } = loadTS('src/lib/chapter-lengths.ts')
const { tagCategories, getTagCategories, buildTagStoryPrompt } = loadTS('src/lib/tag-story-presets.ts')
const { activeLorePrompt, formatLoreEntityState, formatPinnedLorePrefix } = loadTS('src/lib/lore-activation.ts')
const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')

test('serial chapter length tier targets 3000–4000 characters', () => {
  assert.equal(chapterLengths.serial.range, '3000–4000 字')
  assert.equal(chapterLengths.serial.min, 3000)
  assert.equal(chapterLengths.serial.max, 4000)
  const target = generationTarget('', 0, 'zh', 'serial')
  assert.equal(target.range, '3000–4000 字')
  assert.equal(target.useDefaultLength, true)
  assert.equal(target.tokens, 10240)
  assert.ok(stageLengthTarget('serial', 3, 0).tokens <= 10240)
})

test('tag-story-presets includes relationship, implement, intensity, aftercare and serial-friendly conflict copy', () => {
  const ids = tagCategories.map(c => c.id)
  for (const required of ['relationship', 'implement', 'intensity', 'aftercare']) {
    assert.ok(ids.includes(required), `missing tag category ${required}`)
  }
  const conflict = tagCategories.find(c => c.id === 'conflict')
  assert.ok(!conflict.description.includes('本次惩罚'))

  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const localized = getTagCategories(locale)
    const rel = localized.find(c => c.id === 'relationship')
    assert.ok(rel && rel.options.length >= 6)
    const prompt = buildTagStoryPrompt(
      ['modern_corp', 'rel_mentor', 'imp_cane', 'int_medium', 'care_moderate'],
      '规训长卷',
      '',
      locale,
    )
    assert.ok(prompt.length > 100)
  }
})

test('voice lore cards activate on character appearance and format voice traits across locales', () => {
  const prompts = getPromptProvider('zh')
  const voiceCard = {
    name: '沈知秋',
    aliases: ['沈总'],
    category: 'voice',
    content: '表面温和礼貌，施罚前会先让人自己复盘细节。',
    entity_state: {
      title: '沈师兄',
      catchphrase: '“自己想清楚了吗？”',
      lectureStyle: '先沉默审视，再逐字拆解借口',
      bottomLine: '绝不容忍隐瞒伤情与伪造数据',
    },
    pinned: false,
    archived: false,
  }

  const activeWhenPresent = activeLorePrompt(
    [voiceCard],
    '今晚沈总要求核对第三季度报表',
    card => `${formatPinnedLorePrefix(card.category, card.name, 'zh')}\n${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state, card.aliases)}`,
  )
  assert.match(activeWhenPresent, /声线卡：沈知秋/)
  assert.match(activeWhenPresent, /称谓：沈师兄/)
  assert.match(activeWhenPresent, /口头禅：“自己想清楚了吗？”/)
  assert.match(activeWhenPresent, /训话风格：先沉默审视/)
  assert.match(activeWhenPresent, /底线：绝不容忍隐瞒伤情/)

  const absent = activeLorePrompt(
    [voiceCard],
    '林晚独自在档案室整理旧文件',
    card => prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state, card.aliases),
  )
  assert.equal(absent, '无')

  assert.match(formatLoreEntityState(voiceCard.entity_state, 'en'), /Address\/Title: 沈师兄/)
  assert.match(formatPinnedLorePrefix('voice', '沈知秋', 'ja'), /ボイスカード/)
})

test('lore_cards allows inserting voice category in local Postgres after migration', async () => {
  const { createLocalSerialDb } = require('../scripts/local-serial-db.cjs')
  const db = await createLocalSerialDb()
  try {
    const userId = '11111111-1111-4111-8111-111111111111'
    const storyId = '22222222-2222-4222-8222-222222222222'
    await db.exec(`
      insert into auth.users(id, raw_user_meta_data) values ('${userId}', '{}'::jsonb);
      insert into public.stories(id, user_id, title, premise) values ('${storyId}', '${userId}', '测试', '背景');
      insert into public.lore_cards(story_id, name, category, content, entity_state)
      values ('${storyId}', '沈知秋声线', 'voice', '沉稳冷峻', '{"title":"沈师兄"}'::jsonb);
    `)
    const res = await db.query(`select category from public.lore_cards where story_id = '${storyId}' and name = '沈知秋声线'`)
    assert.equal(res.rows[0].category, 'voice')
  } finally {
    await db.close()
  }
})
