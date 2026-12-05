const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { storyId } = require('../scripts/writing/sandbox.cjs')
const { createRefillStory, contents, outline, priorFact, oldFact, futureFact, transition, draftOpening, draftEnding, revisedEnding } = require('./fixtures/refill-story.cjs')

const prompt = 'Finish the inventory at the harbor museum.'
const writeBody = { length: 'short', instruction: prompt }
const query = refill => `refill=${refill.segmentId}&visibilityVersion=${refill.visibilityVersion}`
const readPrompt = capture => capture.body.messages.find(message => message.role === 'user').content

test('chapter six can be refilled with two turns, reviewed, saved once, and followed by chapter eleven', async t => {
  const book = await createRefillStory()
  t.after(book.close)
  const { db, call, action, memory, withdraw, target, ids, captures } = book
  const refill = target(6)
  const id = randomUUID()
  const persist = (content, cloudRevision = 0, requestIds = []) => call('writeDraft', {
    refill, id, sequence: 999, content, prompt, cloudRevision,
    deviceId: 'fixture-device', prompt_request_ids: requestIds,
  })
  const generate = async (existing = '', previousRequestId) => {
    const requestId = randomUUID()
    const response = await call('generate', { ...writeBody, storyId, draftId: id, refill, sequence: 11,
      requestId, continuation: existing, previousRequestId, promptRequestIds: previousRequestId ? [previousRequestId] : [] })
    return { response, requestId }
  }
  const readDraft = () => call('draft', undefined, { url: `http://localhost/draft?${query(refill)}` })
  const tailBefore = await action('getCloudDraft', storyId)
  assert.equal((await withdraw(6)).status, 200)
  assert.equal((await persist('')).status, 200)
  assert.equal((await (await readDraft()).json()).draft.sequence, 6)
  assert.equal((await generate()).response.status, 409)
  assert.equal((await call('commit', { refill, segmentId: id, sequence: 11, content: draftOpening, prompt, cloudRevision: 1 })).status, 409)
  assert.equal((await memory()).processed, 4)
  await db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [randomUUID()])
    assert.deepEqual((await tx.query('select * from public.get_story_refill_target($1,$2,1)', [storyId, refill.segmentId])).rows, [])
    assert.deepEqual((await tx.query('select content from public.story_refill_drafts where story_id=$1', [storyId])).rows, [])
  })
  assert.equal((await call('sharedChapters')).status, 404)

  const first = await generate()
  assert.equal(first.response.status, 200, first.response.ok ? undefined : await first.response.text())
  assert.match(await first.response.text(), /unlocked the east cabinet/)
  const firstDraft = await (await persist(draftOpening, 1, [first.requestId])).json()
  assert.equal(firstDraft.revision, 2)
  const second = await generate(draftOpening, first.requestId)
  assert.equal(second.response.status, 200, second.response.ok ? undefined : await second.response.text())
  assert.match(await second.response.text(), /signed the inventory/)
  const requests = [first.requestId, second.requestId]
  const prose = draftOpening + '\n\n' + draftEnding
  const draft = await (await persist(prose, 2, requests)).json()
  assert.equal(draft.revision, 3)
  const plan = await (await call('chapterPlan', undefined, { url: `http://localhost/chapter-plan?${query(refill)}` })).json()
  assert.equal(plan.chapterPlan.chapter, 6)
  const current = await (await call('refine', {
    refill, storyId, draftId: id, sequence: 11, scope: 'chapter', locale: 'en', originalText: prose,
    feedback: 'Adjust the final action.', revisionInstruction: 'Keep the final action brief.',
    chapterInstruction: prompt, promptRequestIds: requests,
  })).json()
  const content = draftOpening + '\n\n' + revisedEnding
  assert.equal(current.content, content)
  const revised = await (await persist(content, 3, requests)).json()
  assert.equal(revised.revision, 4)
  const commitInput = { refill, segmentId: id, sequence: 11, content, prompt, cloudRevision: 4, prompt_request_ids: requests }
  const review = () => call('evaluate', {
    refill, storyId, draftId: id, sequence: 11, text: content, purpose: 'save', locale: 'en',
    chapterInstruction: prompt, promptRequestIds: requests,
  }).then(response => response.json())
  assert.equal((await (await call('commit', commitInput)).json()).error, 'REVIEW_REQUIRED')
  book.conflict(true)
  const blocked = await review()
  assert.equal(blocked.needsRevision, true)
  assert.deepEqual(blocked.continuityIssues.find(issue => issue.code === 'REFILL_HANDOFF_CONFLICT')?.downstream, { sequence: 7, quote: transition })
  assert.equal((await (await readDraft()).json()).draft.content, content)
  book.conflict(true, true)
  const unverified = await review()
  assert.equal(unverified.reviewStatus, 'incomplete')
  assert.equal((await (await readDraft()).json()).draft.content, content)
  book.conflict(false)
  const passed = await review()
  assert.equal(passed.saveReviewReady, true, JSON.stringify(passed))
  const clear = await call('clearChapterPlan', undefined, { url: `http://localhost/chapter-plan?${query(refill)}` })
  assert.equal(clear.status, 200)
  assert.equal((await (await call('commit', commitInput)).json()).error, 'REVIEW_REQUIRED')
  assert.equal((await review()).saveReviewReady, true)
  const { rows: staleReceipts } = await db.query('select reviewed_memory_sequence,instruction_input from public.story_review_receipts where chapter_id=$1', [id])
  assert.equal(staleReceipts.at(-1).reviewed_memory_sequence, 5)
  assert.equal(staleReceipts.at(-1).instruction_input.refill.segmentId, ids[5])
  assert.equal((await (await call('commit', { ...commitInput, cloudRevision: 3 })).json()).error, 'SAVE_DRAFT_CONFLICT')

  const modelSteps = captures.filter(row => ['plan', 'write', 'refine', 'review'].includes(row.step))
  assert.equal(modelSteps.filter(row => row.step === 'write').length, 2)
  for (const capture of modelSteps) {
    const sent = readPrompt(capture)
    assert(sent.includes(priorFact), capture.step)
    assert(sent.includes(transition), capture.step)
    assert(sent.includes(outline), capture.step)
    assert(!sent.includes('BEYOND_HANDOFF_LIMIT'), capture.step)
    assert(!sent.includes(oldFact) && !sent.includes(futureFact), capture.step)
  }

  const commit = book.sandbox.client.rpc('commit_story_refill', {
    p_story_id: storyId, p_segment_id: refill.segmentId, p_visibility_version: refill.visibilityVersion,
    p_draft_id: id, p_draft_revision: 4, p_content: content, p_prompt: prompt, p_requests: requests,
    p_state: {}, p_review_status: 'passed', p_model: 'fixture',
  }).then(result => result)
  const [committed, restored] = await Promise.all([commit, withdraw(6, false)])
  assert.equal(committed.error, null, committed.error?.message)
  assert.equal(restored.status, 409)
  const outcomes = await Promise.all([call('commit', commitInput), call('commit', commitInput)])
  assert.deepEqual(outcomes.map(response => response.status), [200, 200])
  const results = await Promise.all(outcomes.map(response => response.json()))
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(results[0].chapter, { id: ids[5], sequence: 6, title: 'Room 6', content, review_status: 'passed' })
  assert.equal((await (await readDraft()).json()).draft, null)
  assert.deepEqual(await action('getCloudDraft', storyId), tailBefore)
  const { rows } = await db.query('select id,sequence,content,review_status,withdrawn_at,visibility_version from public.story_segments where story_id=$1 order by sequence', [storyId])
  assert.deepEqual(rows.map(row => row.content), contents.map((text, index) => index === 5 ? content : text))
  assert.equal(rows[5].id, ids[5])
  assert.equal(rows[5].visibility_version, 2)
  const versions = (await db.query('select id,content,prompt_used,prompt_request_ids from public.story_segment_versions where segment_id=$1', [ids[5]])).rows
  assert.equal(versions.length, 1)
  assert.equal(versions[0].content, contents[5])
  assert.equal(versions[0].prompt_used, book.oldDirection)
  assert.deepEqual(versions[0].prompt_request_ids, [book.originalPromptId])
  const archivedPrompt = await (await call('chapterPrompts', undefined, {
    segmentId: ids[5], url: `http://localhost/prompts?versionId=${versions[0].id}&requestId=${book.originalPromptId}`,
  })).json()
  assert.equal(archivedPrompt.detail.generation_prompt, 'Original model prompt for chapter six')
  const newHistory = await (await call('chapterPrompts', undefined, { segmentId: ids[5] })).json()
  assert.deepEqual(newHistory.history.requests.map(item => item.request_id), requests)
  assert.equal((await memory()).processed, 5)
  assert.equal((await db.query('select memory_rebuild_from from public.stories where id=$1', [storyId])).rows[0].memory_rebuild_from, null)
  assert.equal((await call('sharedChapters')).status, 404)
  const next = await call('generate', { ...writeBody, storyId, draftId: book.tailId, sequence: 11, requestId: randomUUID() })
  assert.equal(next.status, 200, next.ok ? undefined : await next.text())
  await next.text()
  assert(readPrompt(captures.filter(row => row.step === 'write').at(-1)).includes(futureFact))
})

test('first, last and adjacent refill slots use retained neighbors and preserve conflicting drafts', async t => {
  const book = await createRefillStory()
  t.after(book.close)
  const { db, call, action, memory, withdraw, target, captures } = book
  for (const sequence of [1, 2, 10]) assert.equal((await withdraw(sequence)).status, 200)
  const first = target(1)
  const adjacent = target(2)
  const last = target(10)
  const draft = { id: randomUUID(), sequence: 11, prompt, content: draftOpening, cloudRevision: 0, deviceId: 'left', prompt_request_ids: [] }
  assert.equal((await call('writeDraft', { ...draft, refill: first })).status, 200)
  const other = { ...draft, id: randomUUID(), deviceId: 'right', content: draftEnding }
  const conflict = await call('writeDraft', { ...other, refill: first })
  assert.equal(conflict.status, 409)
  const { serverDraft } = await conflict.json()
  assert.equal(serverDraft.sequence, 1)
  assert.equal(serverDraft.content, draftOpening)
  const archived = await action('resolveDraftConflict', storyId, serverDraft.id, serverDraft.revision, randomUUID(), other, 'local', first)
  assert.equal(archived.success, true)
  assert.equal(archived.draft.content, draftEnding)
  assert.equal((await action('listDraftConflicts', storyId, 0, first)).length, 1)
  assert.equal((await action('listDraftConflicts', storyId, 0, adjacent)).length, 0)
  assert.equal((await action('listDraftConflicts', storyId)).length, 0)
  const adjacentDraft = { ...draft, id: randomUUID(), refill: adjacent }
  const lastDraft = { ...draft, id: randomUUID(), refill: last }
  assert.equal((await call('writeDraft', adjacentDraft)).status, 200)
  assert.equal((await call('writeDraft', lastDraft)).status, 200)
  assert.equal((await action('getCloudDraft', storyId, first)).content, draftEnding)
  assert.equal((await action('getCloudDraft', storyId, adjacent)).content, draftOpening)
  assert.equal((await action('getCloudDraft', storyId)).content, book.tailText)
  await memory()

  for (const [refill, draftId, sequence] of [[first, other.id, 1], [adjacent, adjacentDraft.id, 2], [last, lastDraft.id, 10]]) {
    const response = await call('generate', { ...writeBody, storyId, draftId, sequence: 11, refill, requestId: randomUUID() })
    assert.equal(response.status, 200, response.ok ? undefined : await response.text())
    await response.text()
    const delivered = readPrompt(captures.filter(row => row.step === 'write').at(-1))
    assert(delivered.includes(`Refill Chapter ${sequence}`))
    if (sequence === 10) assert(!delivered.includes('Transition target'))
    else {
      assert(delivered.includes('opening of retained Chapter 3'))
      assert(!delivered.includes('Room 1') && !delivered.includes('Room 2'))
    }
  }

  // Restoration wins this time. The losing fill stays in its old slot.
  assert.equal((await withdraw(1, false)).status, 200)
  const lost = await call('commit', { refill: first, segmentId: other.id, sequence: 11,
    content: draftEnding, prompt, cloudRevision: archived.draft.revision })
  assert.equal((await lost.json()).error, 'REFILL_TARGET_CHANGED')
  assert.equal((await action('getCloudDraft', storyId, first)).content, draftEnding)
  await memory()
  const skippedInput = { refill: last, segmentId: lastDraft.id, sequence: 11,
    content: lastDraft.content, prompt, cloudRevision: 1, confirmation: 'confirmed-unreviewed' }
  const skipped = await call('commit', skippedInput)
  assert.equal(skipped.status, 200, skipped.ok ? undefined : await skipped.text())
  const confirmed = await skipped.json()
  assert.equal(confirmed.chapter.review_status, 'skipped')
  assert.deepEqual(await (await call('commit', skippedInput)).json(), confirmed)
  assert.equal((await db.query('select review_status from public.story_segments where id=$1', [last.segmentId])).rows[0].review_status, 'skipped')
  assert.equal((await withdraw(1, true, 2)).status, 200)
  assert.equal(await action('getCloudDraft', storyId, target(1, 3)), null)
})
