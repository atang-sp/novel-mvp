const { test } = require('node:test')
const assert = require('node:assert/strict')
const { reconcileStoredDraft, applyCloudSave } = require('./load-ts.cjs')('src/lib/draft-sync.ts')

const local = {
  id: 'draft-1', sequence: 1, prompt: '第一章', content: '旧正文',
  cloudRevision: 0, deviceId: 'device-1', localDirty: true,
}
const cloud = {
  id: 'draft-1', sequence: 1, prompt: '第一章', content: '旧正文',
  revision: 1, device_id: 'device-1',
}

test('restoring an identical cloud draft adopts its newer revision without a conflict', () => {
  assert.deepEqual(reconcileStoredDraft(local, cloud), {
    draft: { ...local, cloudRevision: 1, localDirty: false }, conflict: false,
  })
})

test('a newer cloud revision with different content requires a choice', () => {
  const result = reconcileStoredDraft({ ...local, content: '本地新增正文' }, cloud)
  assert.equal(result.conflict, true)
  assert.equal(result.draft.content, '本地新增正文')
})

test('local changes based on the current cloud revision are safe to sync', () => {
  const result = reconcileStoredDraft({ ...local, cloudRevision: 1, content: '本地新增正文' }, cloud)
  assert.equal(result.conflict, false)
  assert.equal(result.draft.localDirty, true)
})

test('a new chapter can continue from an older cloud checkpoint on the same device', () => {
  const result = reconcileStoredDraft({ ...local, content: '旧正文，新写的正文' }, cloud)
  assert.equal(result.conflict, false)
  assert.equal(result.draft.cloudRevision, 1)
  assert.equal(result.draft.localDirty, true)
  assert.equal(result.draft.content, '旧正文，新写的正文')
})

test('a different device or divergent edit still requires a choice', () => {
  assert.equal(reconcileStoredDraft({ ...local, content: '旧正文，新写的正文', deviceId: 'device-2' }, cloud).conflict, true)
  assert.equal(reconcileStoredDraft({ ...local, content: '改写过的正文' }, cloud).conflict, true)
})

test('a save response keeps text added while the request was in flight dirty', () => {
  const newer = { ...local, content: '旧正文，新写的正文' }
  assert.deepEqual(applyCloudSave(newer, local, 1), { ...newer, cloudRevision: 1, localDirty: true })
  assert.deepEqual(applyCloudSave(local, local, 1, newer), { ...local, cloudRevision: 1, localDirty: true })
  assert.deepEqual(applyCloudSave(local, local, 1), { ...local, cloudRevision: 1, localDirty: false })
})
