const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const story = '11111111-1111-4111-8111-111111111111'
const segment = '22222222-2222-4222-8222-222222222222'
const original = '她先核对原始凭证，再按照日期整理了账本。'
const revised = '她先核对原始凭证，纠正日期后才重新整理账本。'

function setup(error, options = {}) {
  let calls = 0
  const actions = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: {user: options.anonymous ? null : {id: 'owner'}} }) },
      from() {
        const query = { select: () => query, eq: () => query,
          limit: async () => ({ error: options.archiveError ? { code: 'PGRST205' } : null }),
          maybeSingle: async () => ({ data: { content: original, sequence: 2 } }) }
        return query
      },
      rpc: (name, input) => {
        calls++
        assert.equal(name, 'replace_story_segment')
        assert.deepEqual(input, {p_story_id: story, p_segment_id: segment, p_expected_content: original, p_new_content: revised,
          p_selection_prefix: null, p_selection_suffix: null, p_expected_instruction_state: {}, p_instruction_state: {}})
        return {single: async () => ({error, data: error ? null : {segment_id: segment, updated_content: revised, segment_sequence: 2}})}
      },
    }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({}) },
    'next/cache': { revalidatePath: () => {if (options.cacheError) throw new Error('cache unavailable')} },
  })
  return {actions, calls: () => calls}
}

test('saved chapter write errors remain specific across the production server action boundary', async () => {
  for (const [message, expected] of [
    ['review required', 'REVIEW_REQUIRED'],
    ['previous memory snapshot missing', 'CONTINUITY_CONTEXT_PENDING'],
    ['memory update in progress', 'MEMORY_UPDATE_IN_PROGRESS'],
    ['chapter changed', 'SOURCE_CHANGED'],
  ]) {
    const {actions} = setup({code: 'P0001', message})
    const result = await actions.tryReplaceSavedSegment(story, segment, original, revised)
    // Plain serializable data survives the Next.js error redaction boundary.
    assert.deepEqual(JSON.parse(JSON.stringify(result)), {ok: false, error: expected})
  }
})

test('saved chapter replacement validates auth, handles database failures, and reports committed writes despite cache errors', async () => {
  const anonymous = setup(null, {anonymous: true})
  assert.deepEqual(await anonymous.actions.tryReplaceSavedSegment(story, segment, original, revised), {ok: false, error: 'SAVE_PERMISSION_DENIED'})
  assert.equal(anonymous.calls(), 0)
  const invalid = setup(null)
  assert.deepEqual(await invalid.actions.tryReplaceSavedSegment('invalid', segment, original, revised), {ok: false, error: 'INVALID_SEGMENT'})
  assert.equal(invalid.calls(), 0)
  const failed = setup({code: 'XX000', message: 'database unavailable'})
  assert.deepEqual(await failed.actions.tryReplaceSavedSegment(story, segment, original, revised), {ok: false, error: 'SAVE_WRITE_FAILED'})
  const saved = setup(null, {cacheError: true})
  assert.deepEqual(await saved.actions.tryReplaceSavedSegment(story, segment, original, revised), {ok: true, segment: {id: segment, content: revised, sequence: 2}})
})

 test('saved chapter is not written when version archive is unavailable', async () => {
  const {actions, calls} = setup(null, {archiveError: true})
  assert.deepEqual(await actions.tryReplaceSavedSegment(story, segment, original, revised), {ok:false, error:'VERSION_ARCHIVE_UNAVAILABLE'})
  assert.equal(calls(), 0)
})

test('a saved annotation writes its verified paragraph without an editorial review', async () => {
  const before = '门外的脚步声停了。\n\n木尺还搁在桌上。\n\n陈恪翻开账簿。'
  const after = before.replace('木尺还搁在桌上。', '陈恪从抽屉里取出木尺，搁在桌上。')
  const anchor = { paragraph: 2, quote: '木尺还搁在桌上。' }
  const calls = []
  let stored = before
  let contextUnchanged = true
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      const query = { select: () => query, eq: () => query, limit: async () => ({ error: null }),
        maybeSingle: async () => ({ data: table === 'stories' ? { review_context_version: 7 } : { content: stored, sequence: 8 } }) }
      return query
    },
    rpc(name, args) {
      calls.push(name)
      assert.equal(name, 'replace_story_segment')
      assert.equal(args.p_expected_content, before)
      assert.equal(args.p_new_content, after)
      stored = after
      return { single: async () => ({ data: { segment_id: segment, updated_content: stored, segment_sequence: 8 } }) }
    },
  }
  const { tryReplaceSavedSegment } = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc(name, args) {
      calls.push(name)
      if (name === 'invoke_memory_worker') return { abortSignal: async () => ({ error: null }) }
      assert.equal(name, 'issue_story_review_receipt')
      assert.equal(args.p_reviewed_memory_sequence, 7)
      assert.equal(args.p_content_hash, require('node:crypto').createHash('sha256').update(after).digest('hex'))
      assert.equal(args.p_context_version, 7)
      assert.equal(args.p_decision, 'adopted')
      return { data: contextUnchanged }
    } }) },
    'next/cache': { revalidatePath() {} },
  })
  assert.deepEqual(await tryReplaceSavedSegment(story, segment, before, after.replace('账簿', '文件夹'), anchor),
    { ok: false, error: 'INVALID_SUGGESTION_PATCH' })
  assert.deepEqual(await tryReplaceSavedSegment(story, segment, before, after, { ...anchor, quote: '旧批注' }),
    { ok: false, error: 'SOURCE_CHANGED' })
  assert.deepEqual(calls, [])
  contextUnchanged = false
  assert.deepEqual(await tryReplaceSavedSegment(story, segment, before, after, anchor),
    { ok: false, error: 'CONTINUITY_CONTEXT_PENDING' })
  assert.deepEqual(calls.splice(0), ['issue_story_review_receipt'])
  contextUnchanged = true
  assert.deepEqual(await tryReplaceSavedSegment(story, segment, before, after, anchor),
    { ok: true, segment: { id: segment, content: after, sequence: 8 } })
  assert.deepEqual(calls.splice(0), ['issue_story_review_receipt', 'replace_story_segment', 'invoke_memory_worker'])
  assert.deepEqual(await tryReplaceSavedSegment(story, segment, before, after, anchor),
    { ok: false, error: 'SOURCE_CHANGED' })
  assert.deepEqual(calls, [])
})
