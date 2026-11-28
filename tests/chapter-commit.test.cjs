const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const segmentId = '00000000-0000-4000-8000-000000000002'
const content = '人物完成核对，并将证据交给负责人。'

function setup(insertError = null, committedBeforeResponse = false, previouslyCommitted = false) {
  let inserted = previouslyCommitted
  let wakes = 0
  const saved = { id: segmentId, story_id: storyId, content, sequence: 1, review_status: 'passed',
    prompt_used: '写第一章', prompt_request_ids: [], instruction_state: {} }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      if (table === 'stories') return {
        select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { settings: { serialState: {} }, last_memory_sequence: 0 } }) }) }) }),
        update: () => ({ eq: async () => ({ error: null }) }),
      }
      if (table !== 'story_segments') throw new Error(`unexpected table ${table}`)
      const query = {
        select: () => query, eq: () => query, lt: () => query,
        order: () => query,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: inserted ? saved : null }),
        single: async () => ({ data: null }),
      }
      return {
        select: () => query,
        insert: () => ({ select: () => ({ single: async () => {
          inserted = !insertError || committedBeforeResponse
          return insertError ? { data: null, error: insertError } : { data: saved, error: null }
        } }) }),
      }
    },
  }
  const admin = {
    rpc: () => ({ abortSignal: async () => { wakes++; return { data: 1, error: null } } }),
    from: () => {
      const query = { select: () => query, eq: () => query, gte: () => query, maybeSingle: async () => ({ data: { created_at: new Date().toISOString() }, error: null }) }
      return query
    },
  }
  const { saveSegment, trySaveSegment } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/serial-continuity': { SerialStateSchema: { safeParse: () => ({ success: true, data: {} }) }, inspectChapter: () => [], defaultSerialState: () => ({}) },
    'next/cache': { revalidatePath() {} },
  })
  return { saveSegment, trySaveSegment, wakeCount: () => wakes }
}

test('confirmed chapter commit starts memory processing', async () => {
  const subject = setup()
  const result = await subject.saveSegment(storyId, content, '写第一章', 1, segmentId)
  assert.equal(result.id, segmentId)
  assert.equal(subject.wakeCount(), 1)
})

test('lost insert acknowledgement is reconciled by chapter ID', async () => {
  const subject = setup({ code: 'PGRST000', message: 'connection closed' }, true)
  const result = await subject.saveSegment(storyId, content, '写第一章', 1, segmentId)
  assert.equal(result.content, content)
  assert.equal(subject.wakeCount(), 1)
})

test('an acknowledged save matches the reviewed prompt and decision as well as prose', async () => {
  const subject = setup(null, false, true)
  const different = await subject.trySaveSegment(storyId, content, '换一个本章指令', 1, segmentId)
  assert.deepEqual(different, { ok: false, error: 'CHAPTER_SEQUENCE_CONFLICT:1' })
  const skipped = await subject.trySaveSegment(storyId, content, '写第一章', 1, segmentId, undefined, 'confirmed-unreviewed')
  assert.deepEqual(skipped, { ok: false, error: 'CHAPTER_SEQUENCE_CONFLICT:1' })
  assert.equal(subject.wakeCount(), 0)
})

test('database review rejection is reported as a review problem', async () => {
  const subject = setup({ code: 'P0001', message: 'chapter review receipt required' })
  await assert.rejects(() => subject.saveSegment(storyId, content, '写第一章', 1, segmentId), /REVIEW_REQUIRED/)
  assert.equal(subject.wakeCount(), 0)
})

test('cloud draft read errors remain distinct from an absent draft', async () => {
  const makeAction = result => loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => result }
      return query
    } }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({}) },
    '@/lib/serial-continuity': { SerialStateSchema: { safeParse: () => ({ success: true, data: {} }) }, inspectChapter: () => [], defaultSerialState: () => ({}) },
    'next/cache': { revalidatePath() {} },
  }).getCloudDraft
  assert.equal(await makeAction({ data: null, error: null })(storyId), null)
  await assert.rejects(() => makeAction({ data: null, error: { message: 'connection lost' } })(storyId), /读取云草稿失败/)
})


test('saved chapter edits wake the memory rebuild and remain successful when cache refresh fails', async () => {
  let wakes = 0
  const client = {
    from() { const query = { select: () => query, eq: () => query, limit: async () => ({ error: null }),
      maybeSingle: async () => ({ data: { content: '原来的章节正文足够长。', sequence: 1 } }) }; return query },
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    rpc: () => ({ single: async () => ({ data: { segment_id: segmentId, updated_content: content, segment_sequence: 1 }, error: null }) }),
  }
  const { replaceSavedSegment } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: name => {
      assert.equal(name, 'invoke_memory_worker')
      return { abortSignal: async () => { wakes++; return { error: null } } }
    } }) },
    'next/cache': { revalidatePath() { throw new Error('cache unavailable') } },
  })
  assert.deepEqual(await replaceSavedSegment(storyId, segmentId, '原来的章节正文足够长。', content), { id: segmentId, content, sequence: 1 })
  assert.equal(wakes, 1)
})
