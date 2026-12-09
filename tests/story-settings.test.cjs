const { test } = require('node:test');
const assert = require('node:assert/strict');
const loadTS = require('./load-ts.cjs');
const { getQuickStoryPresets, buildQuickStory } = loadTS('src/lib/quick-story-presets.ts');
const { composeStoryPremise } = loadTS('src/lib/story-starters.ts');
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts');

test('all quick SP presets contain the selected adult characters, style and elements', () => {
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    for (const locale of ['zh', 'zh-TW', 'en']) {
      let count = 0;
      const { pairings, styles, elements } = getQuickStoryPresets(locale);
      for (const pair of pairings) for (const style of styles) {
        const preset = buildQuickStory(pair.id, style.id, [elements[0].id], locale);
        assert.ok(preset.background.includes(pair.first));
        assert.ok(preset.background.includes(pair.second));
        assert.ok(preset.background.includes(style.prompt));
        assert.ok(preset.background.includes(elements[0].prompt));
        assert.ok(preset.title);
        count++;
      }
      assert.equal(count, pairings.length * styles.length, locale);
    }
    assert.equal(buildQuickStory('invalid', 'shame', ['lie'], 'zh'), null);
  } finally {
    Math.random = originalRandom;
  }
});

test('advanced character text is preserved in the composed prompt', () => {
  const card = '人物甲\r\n  特定口头禅：我记着。\r\n';
  assert.ok(composeStoryPremise('背景', card, '开场').includes(card));
  assert.equal(composeStoryPremise(' ', '', ''), '[基本设定]\n[开场要求]');
});

test('save retries with the same draft ID return the existing chapter instead of duplicating it', async () => {
  const stored = new Map();
  const client = { auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from(table) {
    if (table === 'stories') return {
      update: () => ({ eq: async () => ({ error: null }) }),
      select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { settings: { serialState: defaultSerialState('我在核对', '' ) }, last_memory_sequence: 0 } }) }) }) }),
    };
    return {
      insert: ([row]) => ({ select: () => ({ single: async () => {
        if (stored.has(row.id)) return { data: null, error: { code: '23505' } };
        stored.set(row.id, row); return { data: row, error: null };
      } }) }),
      select: () => { const filter = {}; const query = { eq: (key, value) => { filter[key] = value; return query; }, lt: () => query, order: () => query, limit: async () => ({ data: [] }), single: async () => ({ data: [...stored.values()].find(row => row.id === filter.id && row.story_id === filter.story_id) }), maybeSingle: async () => ({ data: [...stored.values()].find(row => row.id === filter.id && row.story_id === filter.story_id) }) }; return query; },
    };
  } };
  const { saveSegment } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: () => client }, 'next/cache': { revalidatePath() {} },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: () => ({ abortSignal: async () => ({ data: 1, error: null }) }), from: () => { const query = { select: () => query, eq: () => query, gte: () => query, maybeSingle: async () => ({ data: { created_at: new Date().toISOString() } }) }; return query; } }) },
  });
  const id = '00000000-0000-4000-8000-000000000001';
  const storyId = '00000000-0000-4000-8000-000000000002';
  const first = await saveSegment(storyId, '正文', 'prompt', 1, id);
  const retry = await saveSegment(storyId, '正文', 'prompt', 1, id);
  assert.equal(first.id, retry.id);
  assert.equal(stored.size, 1);
});
