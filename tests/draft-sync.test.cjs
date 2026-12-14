const { test } = require('node:test')
const assert = require('node:assert/strict')
const { reconcileStoredDraft, applyCloudSave } = require('./load-ts.cjs')('src/lib/draft-sync.ts')

const local = {
  id: 'draft-1', sequence: 1, prompt: '第一章', content: '旧正文',
  cloudRevision: 0, deviceId: 'device-1', localDirty: true, prompt_request_ids: [],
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

test('identical prose with divergent request histories still conflicts', () => {
  const localVersion = { ...local, prompt_request_ids: ['local-request'] }
  const cloudVersion = { ...cloud, prompt_request_ids: ['cloud-request'] }
  const conflict = reconcileStoredDraft(localVersion, cloudVersion)
  assert.equal(conflict.conflict, true)
  assert.deepEqual(conflict.draft.prompt_request_ids, ['local-request'])
  assert.deepEqual(reconcileStoredDraft(null, cloudVersion).draft.prompt_request_ids, ['cloud-request'])
})

test('an in-flight cloud write never marks a newer request list clean', () => {
  const newer = { ...local, prompt_request_ids: ['new-request'] }
  const merged = applyCloudSave(newer, local, 1)
  assert.equal(merged.localDirty, true)
  assert.deepEqual(merged.prompt_request_ids, ['new-request'])
})

test('a cloud checkpoint cannot replace a newer chapter instruction with identical prose', () => {
  const result = reconcileStoredDraft({ ...local, prompt: 'Use first person' }, cloud)
  assert.equal(result.conflict, true)
  assert.equal(result.draft.prompt, 'Use first person')
})

test('stale writes and deletes preserve the other tab, including prompt-only edits', t => {
  const { createDraftCheckpoint } = require('./load-ts.cjs')('src/lib/draft-sync.ts')
  for (const name of ['localStorage', 'sessionStorage']) {
    const data = new Map()
    global[name] = {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: key => data.delete(key),
    }
    t.after(() => { delete global[name] })
  }
  const tab = createDraftCheckpoint('draft')
  tab.capture()
  tab.write(local)
  const other = JSON.stringify({ ...local, prompt: '另一条指令' })
  localStorage.setItem('draft', other)
  tab.write({ ...local, localDirty: false })
  assert.equal(sessionStorage.getItem('draft:tab'), null)
  tab.write(local)
  const refreshed = createDraftCheckpoint('draft')
  assert.equal(refreshed.capture(), JSON.stringify(local))
  refreshed.write(null)
  assert.equal(localStorage.getItem('draft'), other)
  assert.equal(sessionStorage.getItem('draft:tab'), null)
  tab.capture()
  localStorage.removeItem('draft')
  tab.write(local)
  assert.equal(localStorage.getItem('draft'), null)
})

test('draft PUT preserves conflict, missing and refill outcomes across deployments', async t => {
  const { saveDraftToCloud } = require('./load-ts.cjs')('src/lib/draft-upload.ts')
  const refill = { segmentId: crypto.randomUUID(), visibilityVersion: 3 }
  const draft = { ...local, cloudRevision: 7, instruction_state: null, expectedCloudId: 'never replace' }
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/stories/story/draft')
    assert.equal(init.method, 'PUT')
    assert.equal(init.headers['Content-Type'], 'application/json')
    const body = JSON.parse(init.body)
    assert.deepEqual(body.refill, refill)
    assert.equal(body.cloudRevision, 7)
    for (const field of ['instruction_state', 'expectedCloudId', 'localDirty']) assert.ok(!(field in body))
    return Response.json({ success: true, revision: 8 })
  })
  const upload = () => saveDraftToCloud('story', draft, refill)
  assert.deepEqual(await upload(), { success: true, revision: 8 })
  const failure = { success: false, conflict: false }
  const conflict = { success: false, conflict: true, serverDraft: cloud }
  for (const [status, body, expected] of [
    [409, conflict, conflict],
    [409, { error: 'REFILL_TARGET_CHANGED' }, { ...failure, targetChanged: true }],
    [503, { ...failure, missing: true }, { ...failure, missing: true }],
    [503, failure, failure],
    [401, { error: 'UNAUTHORIZED' }, failure],
    [200, { success: true }, failure],
    [500, { success: true, revision: 8 }, failure],
  ]) {
    mock.mock.mockImplementationOnce(async () => Response.json(body, { status }))
    assert.deepEqual(await upload(), expected)
  }
})
