const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const loadTS = require('./load-ts.cjs')
const { defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

test('a split draft plan uses the submitted text and instructions after checking its origin', async () => {
  const storyId = randomUUID()
  const chapterId = randomUUID()
  const splitFromChapterId = randomUUID()
  const revisionId = randomUUID()
  const state = defaultSerialState('', '')
  state.chapterPlans = []
  const plans = []
  const { prepareDraftChapterPlan } = loadTS('src/lib/draft-chapter-planning.ts', {
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async input => { plans.push(input); return { ok: true } },
    },
  })
  const admin = {
    from(table) {
      const filters = {}
      const query = {
        select: columns => {
          if (table === 'story_segments') assert.equal(columns, 'id')
          return query
        },
        eq: (field, value) => { filters[field] = value; return query },
        lt: () => query,
        order: () => query,
        limit: async () => ({ data: [{ id: splitFromChapterId, sequence: 1 }] }),
        maybeSingle: async () => table === 'stories'
          ? { data: { settings: { serialState: state }, last_memory_sequence: 1 } }
          : table === 'story_segments' ? { data: filters.id === splitFromChapterId ? { id: splitFromChapterId } : null }
            : { data: { content: '尚未同步的旧正文。', instruction_state: { splitFromChapterId } } },
      }
      return query
    },
  }
  const content = '这段刚修改的正文将作为第二章的开头。'
  const input = {
    storyId, chapterId, userId: 'owner', sequence: 2, splitFromChapterId, content, prompt: '',
    instruction_state: { splitFromChapterId, revisions: [{ id: revisionId, text: '多描写港口的灯。', range: { start: 0, end: content.length } }] },
  }
  assert.equal(await prepareDraftChapterPlan(admin, { ...input, splitFromChapterId: randomUUID() }), 'unavailable')
  assert.equal(plans.length, 0)
  assert.equal(await prepareDraftChapterPlan(admin, input), 'ready')
  assert.equal(plans[0].existingProse, content)
  assert.match(plans[0].directions, /多描写港口的灯/)
})
