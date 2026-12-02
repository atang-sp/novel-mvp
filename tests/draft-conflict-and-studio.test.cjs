const assert = require('node:assert/strict')
const { test } = require('node:test')
const loadTS = require('./load-ts.cjs')

const { describeDraftConflict, differingExcerpt } = loadTS('src/lib/draft-conflict.ts')
const { selectPrimaryStudioAction } = loadTS('src/lib/reader-studio.ts')

test('describeDraftConflict exposes instruction differences when prose is identical', () => {
  const sharedProse = '雨夜里的站台只剩最后一盏黄灯，两人的伞沿几乎碰在一起。'.repeat(6)
  const local = {
    id: '00000000-0000-4000-8000-000000000001',
    sequence: 3,
    prompt: '写两人在站台核对回执',
    content: sharedProse,
    prompt_request_ids: ['00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000012'],
    instruction_state: {
      chapterGoalCleared: true,
      continuationThroughEnd: ['00000000-0000-4000-8000-000000000012'],
      revisions: [{ id: '00000000-0000-4000-8000-000000000021', text: '把对话再压冷一点', range: 'chapter' }],
    },
    deviceId: 'device-a',
  }
  const server = {
    id: '00000000-0000-4000-8000-000000000001',
    sequence: 3,
    prompt: '写两人在站台正面冲突',
    content: sharedProse,
    prompt_request_ids: ['00000000-0000-4000-8000-000000000011'],
    instruction_state: {},
    deviceId: 'device-b',
  }

  const diff = describeDraftConflict(local, server)
  assert.equal(diff.proseChanged, false)
  assert.equal(diff.proseBlocks.length, 0)
  assert.deepEqual(diff.differences.map(item => item.kind), ['goal', 'goalCleared', 'continuations', 'revisions'])
  assert.deepEqual(diff.differences.find(item => item.kind === 'goal'), {
    kind: 'goal',
    local: '写两人在站台核对回执',
    server: '写两人在站台正面冲突',
  })
  assert.deepEqual(diff.differences.find(item => item.kind === 'revisions'), {
    kind: 'revisions',
    local: ['把对话再压冷一点'],
    server: [],
  })
})

test('describeDraftConflict isolates trailing differences past the opening 120 characters', () => {
  const lead = '第一章开篇就已经确立了北窗与十八号柜门的约定。'.repeat(12)
  const second = '夜班员沿着走廊走过一排铁柜，把钥匙挂回钉子上。'.repeat(10)
  const localTail = '本地结尾：她翻开账本最后一页，发现签名换成了程竹。'
  const serverTail = '云端结尾：她翻开账本最后一页，确认签名仍旧是叶榕。'
  const local = {
    id: '00000000-0000-4000-8000-000000000001',
    sequence: 4,
    prompt: '',
    content: `${lead}\n\n${second}\n\n${localTail}`,
    deviceId: 'device-a',
  }
  const server = {
    id: '00000000-0000-4000-8000-000000000002',
    sequence: 4,
    prompt: '',
    content: `${lead}\n\n${second}\n\n${serverTail}`,
    deviceId: 'device-b',
  }

  const diff = describeDraftConflict(local, server)
  assert.equal(diff.proseChanged, true)
  assert.equal(diff.proseBlocks.length, 1)
  assert.equal(diff.proseBlocks[0].afterStart, 3)
  assert.deepEqual(diff.proseBlocks[0].after, [localTail])
  assert.deepEqual(diff.proseBlocks[0].before, [serverTail])
  assert.match(diff.localExcerpt, /本地结尾/)
  assert.match(diff.serverExcerpt, /云端结尾/)

  const longSingleLocal = `${'前面是完全相同的一千字铺垫。'.repeat(40)}尾部改成了新线索。`
  const longSingleServer = `${'前面是完全相同的一千字铺垫。'.repeat(40)}尾部保留了旧线索。`
  assert.match(differingExcerpt(longSingleLocal, longSingleServer, 120), /尾部改成了新线索/)
  assert.match(differingExcerpt(longSingleServer, longSingleLocal, 120), /尾部保留了旧线索/)
})

test('selectPrimaryStudioAction selects one primary action for each stage of progress', () => {
  const base = {
    isGenerating: false,
    hasDraft: false,
    hasDraftProse: false,
    hasSaveError: false,
    syncChoiceRequired: false,
    isStaged: false,
    hasContinuationInput: false,
    needsRevision: false,
    reviewComplete: false,
    saveReviewReady: false,
  }
  assert.equal(selectPrimaryStudioAction(base), 'startChapter')
  assert.equal(selectPrimaryStudioAction({ ...base, isGenerating: true }), 'stop')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true, hasSaveError: true }), 'retrySave')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true, syncChoiceRequired: true }), 'retrySave')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true, isStaged: true }), 'resumeStage')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true, hasContinuationInput: true }), 'continueChapter')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true, reviewComplete: true, needsRevision: true }), 'reviewChapter')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true, reviewComplete: true, saveReviewReady: true }), 'completeChapter')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true, hasDraftProse: true }), 'completeChapter')
  assert.equal(selectPrimaryStudioAction({ ...base, hasDraft: true }), 'continueChapter')
})
