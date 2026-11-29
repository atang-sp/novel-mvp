const { performance } = require('node:perf_hooks')
const { frozenConfirmation, frozenContext } = require('./calibration-input.cjs')
const { hash } = require('./calibration.cjs')
const { status: providerStatus } = require('./provider.cjs')
const { draftId, storyId } = require('./sandbox.cjs')

const model = 'deepseek-v4.1-flash'
const reviewBudgetMs = 220000

async function evaluateAndCommit(run, sandbox, reviewInput, { purpose = 'save' } = {}) {
  const calls = []
  const signal = AbortSignal.timeout(reviewBudgetMs + 15000)
  const start = performance.now()
  const response = await run('evaluate', sandbox, { ...reviewInput, purpose, locale: 'zh' },
    { arm: 'off', target: 'review', captures: calls, signal })
  const review = await response.json()
  const reviewMs = performance.now() - start
  const reviewMode = providerStatus(calls.filter(row => row.step === 'review'), 'off')
  const { db } = sandbox
  const contentHash = hash(reviewInput.text.trim())
  const receipts = (await db.query(
    'select decision, content_hash, instruction_input from public.story_review_receipts where chapter_id=$1', [reviewInput.draftId])).rows
  const receipt = receipts.some(row => row.content_hash === contentHash && row.decision === 'passed')
  const commitStart = performance.now()
  const saved = await run('commit', sandbox, {
    segmentId: reviewInput.draftId, sequence: reviewInput.sequence, content: reviewInput.text, prompt: reviewInput.prompt ?? '',
    prompt_request_ids: reviewInput.promptRequestIds ?? [], instruction_state: reviewInput.instructionState,
    cloudRevision: reviewInput.cloudRevision,
  })
  const commit = await saved.json()
  const commitMs = performance.now() - commitStart
  const stored = (await db.query('select id,sequence,content,review_status from public.story_segments where id=$1', [reviewInput.draftId])).rows[0] ?? null
  const actuallySaved = saved.ok && commit.chapter?.id === reviewInput.draftId && stored?.review_status === 'passed' &&
    stored.sequence === reviewInput.sequence && hash(stored.content) === contentHash
  return { reviewInput, contentHash, reviewMs, commitMs, reviewStatus: review.reviewStatus, reviewHttp: response.status,
    modelCalls: calls.length, reviewMode, actualModels: [...new Set(calls.flatMap(row => row.actualModel ?? []))],
    status: reviewMode === 'ok' || reviewMode === 'no-model-call'
      ? review.reviewStatus === 'complete' ? 'complete' : 'incomplete'
      : reviewMode, saveReady: review.saveReviewReady === true, receipt, receipts,
    commitHttp: saved.status, commit, actuallySaved, stored, review, calls }
}

async function frozenSave(run, database, sample, draft, options) {
  const text = sample.prefix + sample[draft]
  const { common, sandbox } = frozenContext(sample, text)
  await database.seed(sandbox.story, sandbox.snapshots)
  const requirementConfirmation = await frozenConfirmation(sample, common, sandbox, text)
  const cloudRevision = await database.writeDraft({ ...common, text })
  return evaluateAndCommit(run, database, { ...common, text, cloudRevision, requirementConfirmation }, options)
}

async function skipReview(run, database, input) {
  return run.action('trySaveSegment', database, [storyId, input.text, '', input.sequence, draftId, true,
    'confirmed-unreviewed', input.promptRequestIds, input.instructionState, input.cloudRevision])
}

module.exports = { evaluateAndCommit, frozenSave, model, reviewBudgetMs, skipReview }
