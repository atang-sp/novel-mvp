const { test } = require('node:test');
const assert = require('node:assert/strict');
const loadTS = require('./load-ts.cjs');
const { getQuickStoryPresets, buildQuickStory } = loadTS('src/lib/quick-story-presets.ts');
const { composeStoryPremise } = loadTS('src/lib/story-starters.ts');

test('all 144 quick SP presets contain the selected adult characters, style and opening', () => {
  let count = 0;
  const { pairings, styles, scenarios } = getQuickStoryPresets('zh');
  for (const pair of pairings) for (const style of styles) for (const scene of scenarios) {
    const preset = buildQuickStory(pair.id, style.id, scene.id, 'zh');
    assert.ok(preset.background.includes(pair.first));
    assert.ok(preset.background.includes(pair.second));
    assert.ok(preset.background.includes(style.prompt));
    assert.equal(preset.opening, scene.opening);
    assert.ok(preset.title);
    count++;
  }
  assert.equal(count, 24);
  assert.equal(buildQuickStory('invalid', 'shame', 'office-door', 'zh'), null);
});

test('advanced character text is preserved in the composed prompt', () => {
  const card = '人物甲\r\n  特定口头禅：我记着。\r\n';
  assert.ok(composeStoryPremise('背景', card, '开场').includes(card));
  assert.equal(composeStoryPremise(' ', '', ''), '[基本设定]\n[开场要求]');
});

test('save retries with the same draft ID return the existing chapter instead of duplicating it', async () => {
  const stored = new Map();
  const client = { auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from(table) {
    if (table === 'stories') return { update: () => ({ eq: async () => ({ error: null }) }) };
    return {
      insert: ([row]) => ({ select: () => ({ single: async () => {
        if (stored.has(row.id)) return { data: null, error: { code: '23505' } };
        stored.set(row.id, row); return { data: row, error: null };
      } }) }),
      select: () => { const filter = {}; const query = { eq: (key, value) => { filter[key] = value; return query; }, single: async () => ({ data: [...stored.values()].find(row => row.id === filter.id && row.story_id === filter.story_id) }) }; return query; },
    };
  } };
  const { saveSegment } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: () => client }, 'next/cache': { revalidatePath() {} },
  });
  const id = '00000000-0000-4000-8000-000000000001';
  const storyId = '00000000-0000-4000-8000-000000000002';
  const first = await saveSegment(storyId, '正文', 'prompt', 1, id);
  const retry = await saveSegment(storyId, '正文', 'prompt', 1, id);
  assert.equal(first.id, retry.id);
  assert.equal(stored.size, 1);
});
