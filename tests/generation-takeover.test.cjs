const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const {
  ChapterGenerationError,
  generationTransportError,
  shouldTakeOverAfterDisconnect,
} = loadTS('src/lib/chapter-generation-client.ts')
const { applyRecoveredGenerationOutput } = loadTS('src/lib/generation-draft-recovery.ts')
const {
  TAKEOVER_POLL_TIMEOUT_MS,
  resolveGenerationPollOutcome,
} = loadTS('src/lib/use-generation-status.ts')

const reqId = '00000000-0000-4000-8000-000000000042'
const draftId = '00000000-0000-4000-8000-000000000010'

function makeDraft(content, ids = []) {
  return {
    id: draftId,
    sequence: 2,
    prompt: '推进核账',
    content,
    prompt_request_ids: ids,
    instruction_state: {},
  }
}

test('shouldTakeOverAfterDisconnect triggers only on transport interruptions without user stop or business rejection', () => {
  for (const phase of ['stream_idle', 'stream_read', 'stream_eof', 'response_headers']) {
    const err = generationTransportError(reqId, phase, new Error('network blip'), phase === 'response_headers' ? undefined : 200)
    assert.equal(shouldTakeOverAfterDisconnect(err), true, `expected takeover for ${phase}`)
    assert.equal(shouldTakeOverAfterDisconnect(err, { userStopped: true }), false, `user stop must suppress takeover for ${phase}`)
  }

  for (const status of [401, 402, 403, 409, 429, 503]) {
    const err = new ChapterGenerationError('REJECTED', status, false, reqId)
    assert.equal(shouldTakeOverAfterDisconnect(err), false, `HTTP ${status} must not trigger takeover`)
  }

  assert.equal(shouldTakeOverAfterDisconnect(new ChapterGenerationError('PROVIDER_UNAVAILABLE', 200, true, reqId)), false)
  assert.equal(shouldTakeOverAfterDisconnect(new ChapterGenerationError('CHAPTER_LENGTH_LIMIT', 200, false, reqId)), false)
  assert.equal(shouldTakeOverAfterDisconnect(new Error('plain error')), false)
})

test('resolveGenerationPollOutcome handles running takeover, incremental output, settlement, failure degradation, and timeout', () => {
  const attempt = {
    requestId: reqId,
    hasProse: true,
    code: 'GENERATION_TIMEOUT',
    confirmMissing: false,
    reconnecting: true,
  }

  // 1. Running in background: keep reconnecting and fetch includeOutput=1
  const running = resolveGenerationPollOutcome({
    status: { active: { id: reqId, status: 'running', canCancel: true, cancelRequested: false }, attempt: { id: reqId, status: 'running' } },
    attempt,
    priorNotice: null,
    cancellationAtQuery: null,
    elapsedWaitMs: 5_000,
    hasRecoveryFor: () => true,
    requestId: reqId,
  })
  assert.equal(running.kind, 'active')
  assert.equal(running.shouldReadOutput, true)
  assert.equal(running.view.notice.reconnecting, true)
  assert.equal(running.nextDelayMs, 3000)

  // 2. Awaiting settlement after active dropped: stay checking at 3s interval while reconnecting
  const awaiting = resolveGenerationPollOutcome({
    status: { active: null, attempt: { id: reqId, status: 'running' } },
    attempt,
    priorNotice: null,
    cancellationAtQuery: null,
    elapsedWaitMs: 12_000,
    hasRecoveryFor: () => true,
    requestId: reqId,
  })
  assert.equal(awaiting.kind, 'awaiting_settlement')
  assert.equal(awaiting.shouldReadOutput, true)
  assert.equal(awaiting.nextDelayMs, 3000)

  // 3. Succeeded on server: clear reconnecting and schedule final output recovery
  const settledOk = resolveGenerationPollOutcome({
    status: { active: null, attempt: { id: reqId, status: 'succeeded' } },
    attempt,
    priorNotice: null,
    cancellationAtQuery: null,
    elapsedWaitMs: 18_000,
    hasRecoveryFor: () => true,
    requestId: reqId,
  })
  assert.equal(settledOk.kind, 'settled')
  assert.equal(settledOk.awaitingOutput, true)
  assert.equal(settledOk.notice.reconnecting, false)
  assert.equal(settledOk.notice.code, 'GENERATION_SETTLED_AFTER_DISCONNECT')

  // 4. Refunded/failed on server: degrade cleanly to recoverable notice with refunded flag
  const settledRefund = resolveGenerationPollOutcome({
    status: { active: null, attempt: { id: reqId, status: 'refunded' } },
    attempt,
    priorNotice: null,
    cancellationAtQuery: null,
    elapsedWaitMs: 20_000,
    hasRecoveryFor: () => true,
    requestId: reqId,
  })
  assert.equal(settledRefund.kind, 'settled')
  assert.equal(settledRefund.awaitingOutput, false)
  assert.equal(settledRefund.notice.reconnecting, false)
  assert.equal(settledRefund.notice.refunded, true)

  // 5. Polling timeout: degrade gracefully to GENERATION_TIMEOUT with reconnecting cleared
  const timedOut = resolveGenerationPollOutcome({
    status: { active: { id: reqId, status: 'running', canCancel: true, cancelRequested: false }, attempt: { id: reqId, status: 'running' } },
    attempt,
    priorNotice: null,
    cancellationAtQuery: null,
    elapsedWaitMs: TAKEOVER_POLL_TIMEOUT_MS,
    hasRecoveryFor: () => true,
    requestId: reqId,
  })
  assert.equal(timedOut.kind, 'timeout')
  assert.equal(timedOut.view.phase, 'ready')
  assert.equal(timedOut.view.notice.code, 'GENERATION_TIMEOUT')
  assert.equal(timedOut.view.notice.reconnecting, false)
})

test('applyRecoveredGenerationOutput merges incrementally without duplication and protects manual edits', () => {
  const base = makeDraft('开篇已有内容。')
  const expected = makeDraft('开篇已有内容。断流前收到。', [reqId])
  const recovery = { base, expected, startedAt: Date.now() }

  // Incremental merge while running
  const partialMerge = applyRecoveredGenerationOutput({
    currentDraft: expected,
    storedDraft: expected,
    recovery,
    requestId: reqId,
    output: { content: '断流前收到。后台新产出。', complete: false },
    settled: false,
  })
  assert.equal(partialMerge.status, 'merged')
  assert.equal(partialMerge.draft.content, '开篇已有内容。断流前收到。后台新产出。')
  assert.equal(partialMerge.draft.content.split('断流前收到。').length, 2)

  // Idempotent when already matching
  const unchanged = applyRecoveredGenerationOutput({
    currentDraft: expected,
    storedDraft: expected,
    recovery,
    requestId: reqId,
    output: { content: '断流前收到。', complete: false },
    settled: false,
  })
  assert.equal(unchanged.status, 'unchanged')

  // Manual edit in current draft triggers review instead of overwrite
  const edited = makeDraft('开篇已有内容。作者手动重写。', [reqId])
  const conflictCurrent = applyRecoveredGenerationOutput({
    currentDraft: edited,
    storedDraft: expected,
    recovery,
    requestId: reqId,
    output: { content: '断流前收到。后台新产出。', complete: true },
    settled: true,
  })
  assert.equal(conflictCurrent.status, 'review')

  // Concurrent edit in another tab (localStorage mismatch) triggers review instead of overwrite
  const conflictStored = applyRecoveredGenerationOutput({
    currentDraft: expected,
    storedDraft: edited,
    recovery,
    requestId: reqId,
    output: { content: '断流前收到。后台新产出。', complete: true },
    settled: true,
  })
  assert.equal(conflictStored.status, 'review')
})
