const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')
const { initialSerialState, isReviewedShareReady, defaultSerialState } = loadTS('src/lib/serial-continuity.ts')

test('public reader hides pending or corrupt serial state before loading chapters', () => {
  const plans = Array.from({ length: 5 }, (_, index) => ({ chapter: index + 1, objective: `目标${index + 1}`, beats: ['推进'], requiredPayoffs: [] }))
  const state = initialSerialState('first', '林晚', '形成书面结果', plans)
  state.lastReviewedChapter = 4
  assert.equal(isReviewedShareReady(state, 4, 5), false)
  state.lastReviewedChapter = 5
  assert.equal(isReviewedShareReady(state, 5, 5), false)
  state.localArc.resolvedBy = { chapter: 5, quote: '书面结果已形成' }
  assert.equal(isReviewedShareReady(state, 5, 5), true)
  assert.equal(isReviewedShareReady({ version: 1 }, 5, 5), false)
  assert.equal(isReviewedShareReady(null, 0, 3), true)
})

test('share page verifies public visibility before querying chapter content', () => {
  const source = fs.readFileSync('src/app/[locale]/share/[id]/page.tsx', 'utf8')
  const publicStoryLookup = source.indexOf("from('stories').select('id, title, public_summary")
  const chapterLookup = source.indexOf("from('shared_story_segments').select('id, sequence, title, content')")
  assert.ok(publicStoryLookup >= 0 && chapterLookup > publicStoryLookup)
  assert.ok(source.slice(publicStoryLookup, chapterLookup).includes("eq('is_public', true)"))
})

test('chapter-write migration closes public sharing inside the save transaction', () => {
  const sql = fs.readFileSync('supabase/migrations/20260925095100_hide_share_on_segment_write.sql', 'utf8')
  assert.match(sql, /after insert or update of content on public\.story_segments/)
  assert.match(sql, /set is_public = false/)
})

test('database migration guards direct story, chapter, and continuity-card writes', () => {
  const sql = fs.readFileSync('supabase/migrations/20260925095200_guard_serial_writes.sql', 'utf8')
  assert.match(sql, /revoke insert, update on public\.stories from authenticated/)
  assert.match(sql, /revoke update, delete on public\.story_segments from authenticated/)
  assert.match(sql, /story_review_receipts/)
  assert.match(sql, /guard_serial_story_publication_before_update/)
  assert.match(sql, /guard_continuity_lore_card_before_write/)
})

test('public toggle waits for verified book memory and never updates when state is absent', async () => {
  let updates = 0
  const storyId = '00000000-0000-4000-8000-000000000001'
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from: table => table === 'stories' ? {
      select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { settings: {}, last_memory_sequence: 0 } }) }) }) }),
      update: () => { updates++; return { eq: () => ({ eq: async () => ({ error: null }) }) } },
    } : { select: () => ({ eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { sequence: 5 } }) }) }) }) }) },
  }
  const { toggleStoryPublic } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('unused') } },
    'next/cache': { revalidatePath() {} },
  })
  await assert.rejects(() => toggleStoryPublic(storyId, { isPublic: true, publicSummary: '简介', adultsConfirmed: true, consentConfirmed: true }), /复核未完成/)
  assert.equal(updates, 0)
})

test('share status explains pending and failed memory before permitting publication', async () => {
  const storyId = '00000000-0000-4000-8000-000000000001'
  let memorySequence = 0
  let failedSequence = null
  const state = defaultSerialState('开场', '设定')
  const chain = result => {
    const query = { select: () => query, eq: () => query, lte: () => query, order: () => query,
      limit: () => query, single: async () => ({ data: result }), maybeSingle: async () => ({ data: result }) }
    return query
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from: table => table === 'stories' ? chain({ is_public: false, settings: { serialState: state }, last_memory_sequence: memorySequence })
      : table === 'story_segments' ? chain({ sequence: 1 })
        : chain(failedSequence === null ? null : { sequence: failedSequence }),
  }
  const { getStoryShareStatus } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('unused') } },
    'next/cache': { revalidatePath() {} },
  })
  assert.match((await getStoryShareStatus(storyId)).reason, /记忆更新尚未完成/)
  failedSequence = 1
  assert.match((await getStoryShareStatus(storyId)).reason, /第 1 章记忆更新失败/)
  memorySequence = 1
  state.lastReviewedChapter = 1
  assert.equal((await getStoryShareStatus(storyId)).reason, '')
})

test('private trial import and saved edit migrations retain the sharing boundary', () => {
  const importSql = fs.readFileSync('supabase/migrations/20260925095000_import_private_serial_trial.sql', 'utf8')
  const rebuildSql = fs.readFileSync('supabase/migrations/20260925094800_serial_state_rebuild.sql', 'utf8')
  assert.match(importSql, /is_public\)\s*values[\s\S]*false\)/)
  assert.match(importSql, /grant execute on function public\.import_private_serial_trial\([^)]*\) to service_role/)
  assert.match(importSql, /public\.serial_state_snapshots/)
  assert.match(rebuildSql, /is_public = false/)
})

test('legacy rebuild can only be queued by an owner once, and closes sharing', () => {
  const sql = fs.readFileSync('supabase/migrations/20260925094900_queue_legacy_serial_rebuild.sql', 'utf8')
  assert.match(sql, /user_id = auth\.uid\(\)/)
  assert.match(sql, /settings \? 'serialState'/)
  assert.match(sql, /is_public = false/)
  assert.match(sql, /last_memory_sequence = 0/)
  assert.match(sql, /grant execute on function public\.queue_legacy_serial_rebuild\(uuid,jsonb\) to authenticated/)
})
