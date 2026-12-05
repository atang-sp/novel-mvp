const assert = require('node:assert/strict')
const { test } = require('node:test')
const { randomUUID } = require('node:crypto')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createSandbox, owner, storyId, draftId } = require('../scripts/writing/sandbox.cjs')
const loadTS = require('./load-ts.cjs')

test('draft conflict resolution atomically archives both versions and enforces ownership and revision', async () => {
  const local = await createWritingDb()
  try {
    const cloudRequest = randomUUID()
    const localRequest = randomUUID()
    const first = { draftId, sequence: 1, text: '云端正文第一版', prompt: '云端目标',
      promptRequestIds: [cloudRequest], instructionState: { stage: { number: 2, offset: 0 } } }
    const onDevice = { id: randomUUID(), sequence: 1, content: '本机正文', prompt: '本机目标', deviceId: 'other-device',
      cloudRevision: 0, prompt_request_ids: [localRequest], instruction_state: { continuationThroughEnd: [localRequest] } }
    await local.seed(createSandbox({ premise: '冲突版本验收' }).story,
      [[cloudRequest, draftId], [localRequest, onDevice.id]].map(([request_id, draft_id]) => ({
        request_id, draft_id, sequence: 1, mode: 'chapter', author_instruction: '验收',
        is_default: false, supplemental_instruction: '', history_incomplete: false,
        chapter_instruction: '验收', scope_start: 0,
      })))
    const actions = loadTS('src/app/[locale]/stories/[id]/actions.ts', {
      'server-only': {},
      '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('unused') } },
      '@/utils/supabase/server': { createClient: async () => local.client },
    })
    assert.equal(await local.writeDraft(first), 1)
    const revision = await local.writeDraft({ ...first, text: '云端正文第二版', cloudRevision: 1 })
    const stale = await actions.resolveDraftConflict(storyId, draftId, 1, randomUUID(), onDevice, 'local')
    assert.equal(stale.success, false)
    assert.equal(stale.draft.revision, revision)
    assert.deepEqual(await actions.listDraftConflicts(storyId), [])
    const operationId = randomUUID()
    const resolved = await actions.resolveDraftConflict(storyId, draftId, revision, operationId, onDevice, 'local')
    assert.equal(resolved.success, true)
    assert.equal(resolved.draft.id, onDevice.id)
    assert.equal(resolved.draft.revision, revision + 1)
    assert.deepEqual(await actions.resolveDraftConflict(storyId, draftId, revision, operationId, onDevice, 'local'), resolved)

    const entries = await actions.listDraftConflicts(storyId)
    assert.deepEqual(entries.map(({ id }) => id), [operationId])
    const archive = await actions.readDraftConflict(storyId, operationId)
    assert.equal(archive.local_draft.content, onDevice.content)
    assert.equal(archive.local_draft.prompt, onDevice.prompt)
    assert.deepEqual(archive.local_draft.prompt_request_ids, [localRequest])
    assert.deepEqual(archive.local_draft.instruction_state, onDevice.instruction_state)
    assert.equal(archive.cloud_draft.content, '云端正文第二版')
    assert.equal(archive.cloud_draft.prompt, first.prompt)
    assert.deepEqual(archive.cloud_draft.prompt_request_ids, [cloudRequest])
    assert.deepEqual(archive.cloud_draft.instruction_state, first.instructionState)

    const cloudOperation = randomUUID()
    await assert.rejects(actions.resolveDraftConflict(storyId, onDevice.id, revision + 1, operationId,
      { ...onDevice, content: '不应写入的内容' }, 'clear'))
    assert.equal((await actions.getCloudDraft(storyId)).content, onDevice.content)
    const keepCloud = await actions.resolveDraftConflict(storyId, onDevice.id, revision + 1, cloudOperation,
      { ...onDevice, content: '另一台设备的全文' }, 'cloud')
    assert.equal(keepCloud.success, true)
    assert.equal(keepCloud.draft.revision, revision + 1)
    assert.equal((await actions.readDraftConflict(storyId, cloudOperation)).local_draft.content, '另一台设备的全文')
    assert.equal((await actions.listDraftConflicts(storyId)).length, 2)
    await assert.rejects(actions.resolveDraftConflict(storyId, onDevice.id, revision + 1, randomUUID(),
      { ...onDevice, content: '外键校验必须回滚', prompt_request_ids: [randomUUID()] }, 'local'))
    assert.equal((await actions.getCloudDraft(storyId)).content, onDevice.content)
    assert.equal((await actions.listDraftConflicts(storyId)).length, 2)

    const clearOperation = randomUUID()
    assert.deepEqual(await actions.resolveDraftConflict(storyId, onDevice.id, revision + 1, clearOperation, onDevice, 'clear'),
      { success: true, draft: null })
    assert.equal(await actions.getCloudDraft(storyId), null)
    assert.deepEqual(await actions.resolveDraftConflict(storyId, onDevice.id, revision + 1, clearOperation, onDevice, 'clear'),
      { success: true, draft: null })
    assert.equal((await actions.readDraftConflict(storyId, clearOperation)).cloud_draft.content, onDevice.content)

    const auth = async (tx, asUser) => {
      await tx.exec('set local role authenticated')
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [asUser])
    }
    await local.db.transaction(async tx => {
      await auth(tx, randomUUID())
      assert.equal((await tx.query('select id from public.story_draft_conflicts where story_id=$1', [storyId])).rows.length, 0)
    })
    await assert.rejects(local.db.transaction(async tx => {
      await auth(tx, randomUUID())
      await tx.query("select public.resolve_story_draft_conflict($1, $2, $3, $4, '{}'::jsonb, 'clear')",
        [storyId, onDevice.id, revision + 1, randomUUID()])
    }), { code: '42501' })
    await assert.rejects(local.db.transaction(async tx => {
      await auth(tx, owner)
      await tx.query('delete from public.story_draft_conflicts where id=$1', [operationId])
    }), { code: '42501' })
    await local.db.transaction(async tx => {
      await tx.exec('set local role anon')
      await assert.rejects(tx.query('select id from public.story_draft_conflicts'), { code: '42501' })
    })
  } finally { await local.db.close() }
})
