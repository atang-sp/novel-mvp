const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createLocalSerialDb } = require('../scripts/local-serial-db.cjs')

test('withdrawing a saved chapter makes it invisible to regular reads and keeps its slot', async () => {
  const db = await createLocalSerialDb()
  try {
    const owner = crypto.randomUUID()
    const story = crypto.randomUUID()
    const chapter = crypto.randomUUID()
    const content = '只有撤回章节记得纸箱上有蓝鲸封印。'
    await db.exec("insert into public.invitation_codes(code) values ('CHAPTERWITHDRAWAL00000001')")
    await db.query("insert into auth.users(id, raw_user_meta_data) values ($1, '{\"invite_code\":\"CHAPTERWITHDRAWAL00000001\"}')", [owner])
    await db.query("insert into public.stories(id,user_id,title) values ($1,$2,'撤回章测试')", [story, owner])
    await db.query("insert into public.story_segments (id,story_id,sequence,content,model) values ($1,$2,1,$3,'test')", [chapter, story, content])
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner])
    await db.query('select * from public.set_chapter_withdrawn($1,$2,true,0,$3)', [story, chapter, content])
    assert.deepEqual((await db.query('select sequence from public.story_segments where story_id=$1', [story])).rows, [])
    assert.equal((await db.query('select last_allocated_sequence from public.stories where id=$1', [story])).rows[0].last_allocated_sequence, 1)
    assert.equal((await db.query('select * from public.list_withdrawn_chapters($1,$2)', [story, chapter])).rows[0].content, content)
  } finally {
    await db.close()
  }
})

const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createHarness, storyId, owner } = require('../scripts/writing/sandbox.cjs')
const { fetchWholeStory } = require('./load-ts.cjs')('src/lib/chapter-client.ts')
const { defaultSerialState } = require('./load-ts.cjs')('src/lib/serial-continuity.ts')
const { createHash } = require('node:crypto')
const { chapterPlanVersion } = require('./load-ts.cjs')('src/lib/scoped-chapter-plan.ts')

const red = 'The harbor observatory password is Crimson Pelican.'
const blue = 'Nora registered the lantern under the name Silver Heron.'
const legacyOutline = 'Unclassified note for the author.\n第6章：' + red
const manual = 'The museum opens at daybreak.'
const authoredOutline = 'Bring the museum clerk back in the epilogue.'
const authorDirection = 'Keep the dialogue understated.'
const draftText = 'Nora set the ledger on the workbench and waited for the caretaker to unlock the cabinet.'
const contents = [
  'Nora found a waterproof notebook beside a rain gauge and brought it back to the reading room.',
  'A caretaker set out chairs for the evening meeting while Nora looked for the building map.',
  'Nora copied the tide readings into the margin. The speaker asked everyone to check the date.',
  'Nora left a pencil beside the receipt book. Outside, the watchman replaced a broken window latch.',
  'The clerk packed up the meeting records. Nora left a note asking for another copy of the harbor map.',
  red + ' Nora read the words aloud and set the slip in the bottom drawer.',
  blue + ' The clerk handed her the signed registration and she put it inside her coat.',
  'Nora found an oil stain on the archive floor. The caretaker swept the glass into an empty tin.',
  'The weather broke at noon. Nora carried folded receipts down the steps and stacked them by the door.',
  'Nora set a fresh ledger beside the oil lamp. The archivist finished counting the stamps and shut the cabinet.',
]
const evidence = (chapter, quote) => ({ chapter, quote })
const fact = (chapter, quote, key) => ({ key, value: quote, evidence: evidence(chapter, quote) })

function modelResponse(body, text) {
  const packet = { id: 'withdrawal-fixture', model: body.model, choices: [{ index: 0, finish_reason: 'stop' }] }
  if (!body.stream) {
    packet.choices[0].message = { role: 'assistant', content: text }
    return Response.json(packet)
  }
  const chunk = choice => 'data: ' + JSON.stringify({ ...packet, choices: [{ index: 0, ...choice }] }) + '\n\n'
  return new Response(chunk({ delta: { content: text }, finish_reason: null }) +
    chunk({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}

test('chapter 6 withdrawal and restoration replay retained prose and change actual provider inputs', async t => {
  const live = process.env.NOVEL_WITHDRAWAL_LIVE === '1'
  if (live) assert(process.env.OPENCODE_GO_API_KEY, 'A configured OpenCode key is required for the live run')
  const originalKey = process.env.OPENCODE_GO_API_KEY
  const originalCron = process.env.CRON_SECRET
  if (!live) process.env.OPENCODE_GO_API_KEY = 'chapter-withdrawal-test'
  process.env.CRON_SECRET = 'chapter-withdrawal-test'
  t.after(() => {
    if (originalKey === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = originalKey
    if (originalCron === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = originalCron
  })
  const sandbox = await createWritingDb()
  const { db } = sandbox
  t.after(() => db.close())
  const premise = 'A quiet mystery about an adult archivist named Nora and a harbor museum.'
  const initial = defaultSerialState('', premise)
  await sandbox.seed({ premise, settings: { language: 'en', serialState: initial,
    authorOutline: legacyOutline + '\n' + authoredOutline, authorOutlineSavedThrough: 10 } })
  const ids = contents.map(() => crypto.randomUUID())
  for (const [index, content] of contents.entries()) {
    await db.query("insert into public.story_segments(id,story_id,sequence,title,content,prompt_used,model) values ($1,$2,$3,$4,$5,$6,'test')",
      [ids[index], storyId, index + 1, 'Original title ' + (index + 1), content, index === 5 ? 'Original chapter six direction' : null])
  }
  const version = await db.query("insert into public.story_segment_versions(story_id,segment_id,sequence,content) values ($1,$2,6,'Original sixth chapter version') returning id", [storyId, ids[5]])
  const draftId = crypto.randomUUID()
  const oldRequest = crypto.randomUUID()
  const oldPlan = { chapter: 11, objective: red, beats: [red, 'Open the drawer'], requiredPayoffs: [] }
  const oldInstructionState = { ranges: { [oldRequest]: { start: 0, end: draftText.length } }, unfinishedContinuation: oldRequest }
  const oldWritingContext = { continuationPlan: oldPlan, planChanges: { baseVersion: chapterPlanVersion(), newBeats: [red], newPayoffs: [] } }
  for (const chapter of [5, 6, 10]) {
    const facts = [chapter >= 6 && fact(6, red, 'red-password'), chapter >= 7 && fact(7, blue, 'blue-lantern')].filter(Boolean)
    await db.query('update public.stories set settings=jsonb_set(settings,\'{serialState}\',$2), last_memory_sequence=$3 where id=$1',
      [storyId, JSON.stringify({ ...initial, facts, lastReviewedChapter: chapter, chapterPlans: [oldPlan] }), chapter])
  }
  await db.query('update public.stories set long_term_outline=$2 where id=$1', [storyId, legacyOutline])
  await db.query("insert into public.lore_cards (story_id,name,category,content) values ($1,'Museum admission','rule',$2)", [storyId, manual])
  await db.query("insert into public.lore_cards (story_id,name,category,content,entity_state) values ($1,'Generated password','rule',$2,'{\"source\":\"memory-worker\"}')", [storyId, red])
  await db.query("insert into public.generation_requests (id,user_id,story_id,kind,status) values ($1,$2,$3,'chapter','succeeded')", [oldRequest, owner, storyId])
  await db.query(`insert into public.generation_prompt_snapshots(request_id,story_id,draft_id,sequence,mode, model,
    author_instruction,is_default,supplemental_instruction,history_incomplete,system_prompt,system_version,generation_prompt,writing_context)
    values ($1,$2,$3,11,'chapter','fixture',$4,false,'',false,'',repeat('0',64),$5,$6)`,
  [oldRequest, storyId, draftId, authorDirection, red, JSON.stringify(oldWritingContext)])
  await sandbox.writeDraft({ draftId, sequence: 11, text: draftText, prompt: authorDirection, promptRequestIds: [oldRequest], instructionState: oldInstructionState })
  const originalDraft = (await db.query('select * from public.story_drafts where story_id=$1', [storyId])).rows[0]
  await db.query("update public.memory_jobs set status='succeeded' where story_id=$1", [storyId])
  const stale = (await db.query("update public.memory_jobs set status='running',locked_at=now() where segment_id=$1 returning id,locked_at::text", [ids[5]])).rows[0]
  const ctx = (await db.query("select review_context_version from public.stories where id=$1", [storyId])).rows[0].review_context_version
  const digest = value => createHash('sha256').update(value).digest('hex')
  await db.query("select public.issue_story_review_receipt($1,$2,11,$3,10,$4,$5,'{}',$3,'passed')", [storyId, owner, digest(draftText), ctx, draftId])
  const publish = () => db.query("update public.stories set is_public=true, adults_confirmed=true, consent_confirmed=true, public_summary='Harbor records' where id=$1", [storyId])
  await publish()

  const captures = []
  if (live) t.after(() => {
    const fs = require('node:fs')
    fs.mkdirSync('.test-artifacts/chapter-withdrawal', { recursive: true })
    fs.writeFileSync('.test-artifacts/chapter-withdrawal/provider-inputs.json', JSON.stringify(captures, null, 2))
  })
  let impactTimeout = false
  const run = createHarness(async (url, init, { body, step }) => {
    if (live && (step === 'plan' || step === 'write' || step === 'review')) return fetch(url, init)
    const input = body.messages.find(message => message.role === 'user')?.content ?? ''
    if (step === 'memory') {
      const chapter = Number(/\[第(\d+)章正文\]\n/.exec(input)?.[1])
      const facts = chapter === 6 ? [fact(6, red, 'red-password')] : chapter === 7 ? [fact(7, blue, 'blue-lantern')] : []
      return modelResponse(body, JSON.stringify({ facts }))
    }
    if (step === 'impact') {
      if (impactTimeout) return new Response('Synthetic provider timeout', { status: 504 })
      return modelResponse(body, JSON.stringify({ checks: [] }))
    }
    if (step === 'plan') return modelResponse(body, JSON.stringify({ objective: 'Find the correct signed receipt', beats: ['Open the archive cabinet', 'Compare the signed receipts'], requiredPayoffs: [] }))
    if (step === 'write') return modelResponse(body, 'Nora compared the date on the receipt with the register. She slid the signed copy towards the caretaker and watched him check it under the light.')
    if (step === 'extract') return modelResponse(body, JSON.stringify({ sources: JSON.parse(input).map(source => ({ version: source.version, requirements: [] })) }))
    if (step === 'review') return modelResponse(body, JSON.stringify({
      literaryScores: { prose: 87, continuity: 88, plotProgress: 86 }, feedback: 'The archive scene is consistent.',
      paragraphComments: [], requestAdherence: { followed: true, detail: 'Observed.' }, plotEvidence: { quote: draftText },
      planEvidence: { objectiveQuote: draftText, beats: [], requiredPayoffs: [] }, requirementFindings: [],
    }))
    throw new Error(`Unexpected model call: ${step}`)
  })
  const call = (route, input, options) => run(route, sandbox, input, { captures, ...options })
  const change = (withdrawn, expectedVersion = Number(!withdrawn)) => call('withdraw', { segmentId: ids[5], expectedContent: contents[5], expectedVersion, withdrawn })
  const directory = () => call('chapters', undefined, { url: 'http://localhost/chapters?directory=1' })
  const share = () => call('sharedChapters', undefined, { url: 'http://localhost/chapters?limit=20' })
  const memory = () => call('memory', {}, { headers: { authorization: 'Bearer chapter-withdrawal-test' } })
  const generate = () => call('generate', {
    storyId, draftId, sequence: 11, length: 'standard', instruction: authorDirection, continuation: draftText, promptRequestIds: [oldRequest],
    previousRequestId: oldRequest, instructionState: oldInstructionState, requestId: crypto.randomUUID(),
  })

  const load = require('./load-ts.cjs')
  const pageMocks = {
    '@/utils/supabase/server': { createClient: async () => sandbox.client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => sandbox.admin },
    '@/i18n/routing': { Link: 'a' },
    './actions': {},
    './ReaderClient': () => null,
    './PublicReaderClient': () => null,
    './AgeGate': () => null,
    'next/headers': { cookies: async () => ({ get: () => ({ value: '1' }) }) },
    'next-intl/server': { getTranslations: async () => key => key },
    'next/navigation': { notFound: () => { throw new Error('CHAPTER_PAGE_NOT_FOUND') } },
  }
  const privatePage = load('src/app/[locale]/stories/[id]/page.tsx', pageMocks).default
  const publicPage = load('src/app/[locale]/share/[id]/page.tsx', pageMocks).default
  const chapterPage = (page, chapter) => page({
    params: Promise.resolve({ id: storyId, locale: 'en' }), searchParams: Promise.resolve({ chapter: String(chapter) }),
  })
  const readerBody = tree => tree.props.children[1].props.initialSegments.find(chapter => chapter.content)
  assert.equal(readerBody(await chapterPage(privatePage, 6)).content, contents[5])
  await chapterPage(publicPage, 6)

  assert.equal((await share()).status, 200)
  const impactInput = { storyId, segmentId: ids[5], expectedContent: contents[5], withdrawal: true, locale: 'en' }
  assert.equal((await (await call('revisionImpact', impactInput)).json()).checked, 4)
  impactTimeout = true
  const unavailable = await call('revisionImpact', impactInput)
  assert.equal(unavailable.status, 503)
  assert.deepEqual(await unavailable.json(), { error: 'IMPACT_UNAVAILABLE', attempted: { count: 4, through: 10 } })
  impactTimeout = false
  const withdrawal = await change(true)
  assert.equal(withdrawal.status, 200)
  assert.deepEqual(await withdrawal.json(), { latest_sequence: 10, rebuild_from: 7, memory_revision: 1 })
  assert.deepEqual(await (await change(true)).json(), { latest_sequence: 10, rebuild_from: 7, memory_revision: 1 })
  assert.deepEqual((await (await directory()).json()).chapters.map(chapter => chapter.sequence), [1, 2, 3, 4, 5, 7, 8, 9, 10])
  const exact = await (await call('chapters', undefined, { url: 'http://localhost/chapters?after=5&limit=1' })).json()
  assert.equal(exact.chapters[0].sequence, 7)
  await assert.rejects(chapterPage(privatePage, 6), /CHAPTER_PAGE_NOT_FOUND/)
  assert.equal(readerBody(await chapterPage(privatePage, 7)).content, contents[6])
  const archive = await (await call('withdrawn', undefined, { url: `http://localhost/archive?segmentId=${ids[5]}` })).json()
  assert.equal(archive.chapter.content, contents[5])
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = url => call('chapters', undefined, { url })
    const exported = await fetchWholeStory('http://localhost/chapters', 9)
    assert.deepEqual(exported.map(chapter => chapter.content), contents.filter((_content, index) => index !== 5))
  } finally { globalThis.fetch = originalFetch }
  assert.equal((await share()).status, 404)
  await assert.rejects(publish(), /requires reviewed serial memory/)
  assert.equal((await generate()).status, 409)
  assert.equal((await (await call('evaluate', { storyId, draftId, sequence: 11, text: draftText, purpose: 'save' })).json()).errorCode, 'PREVIOUS_MEMORY_PENDING')
  assert.deepEqual((await db.query('select * from public.story_drafts where story_id=$1', [storyId])).rows[0], originalDraft)
  assert.equal((await db.query('select count(*)::integer as count from public.story_review_receipts where story_id=$1', [storyId])).rows[0].count, 0)
  await assert.rejects(db.query('select public.commit_claimed_memory_job($1,$2,$3,\'[]\',\'\',\'old\',6,$4,$5,$6)',
    [stale.id, storyId, ids[5], stale.locked_at, digest(contents[5]), ctx]), /context changed/)
  const backup = await (await call('withdrawn')).json()
  assert.equal(backup.legacyOutline, legacyOutline + '\n' + authoredOutline + '\n\n' + legacyOutline)
  const cleaned = (await db.query("select settings->>'authorOutline' as outline from public.stories where id=$1", [storyId])).rows[0].outline
  assert.equal(cleaned, authoredOutline)
  await db.query("update public.memory_jobs set status='failed' where segment_id=$1", [ids[6]])
  const failure = await (await call('memoryStatus', undefined, { url: `http://localhost/memory?storyId=${storyId}&sequence=10` })).json()
  assert.deepEqual(failure, { status: 'failed', failedSequence: 7, rebuilding: true })
  await assert.rejects(db.query('select public.force_skip_memory_job($1,$2)', [storyId, ids[6]]), /memory rebuild pending/)
  assert.deepEqual(await run.action('retryMemoryUpdate', sandbox, [storyId, 7]), { status: 'pending' })
  let workerResponse = await memory()
  assert.equal(workerResponse.status, 200)
  assert.equal((await workerResponse.json()).processed, 4)
  // A preserved guided draft must be reviewable without generating more prose.
  const saveReview = await call('evaluate', {
    storyId, draftId, sequence: 11, text: draftText, purpose: 'save',
    promptRequestIds: [oldRequest], instructionState: oldInstructionState,
  })
  assert.equal(saveReview.status, 200)
  await saveReview.text()
  const planState = (await db.query("select settings->'serialState'->'chapterPlans' as plans from public.stories where id=$1", [storyId])).rows[0].plans
  assert(planState.some(plan => plan.chapter === 11 && plan.objective !== red))
  const generateResponse = await generate()
  assert.equal(generateResponse.status, 200, generateResponse.ok ? undefined : await generateResponse.text())
  await generateResponse.text()
  const articleReview = await call('evaluate', { storyId, draftId, sequence: 11, text: draftText, purpose: 'critique', promptRequestIds: [oldRequest], instructionState: oldInstructionState })
  await articleReview.text()
  const afterWithdrawal = captures.filter(row => ['plan', 'write', 'review'].includes(row.step))
  for (const step of ['plan', 'write', 'review']) {
    const sent = afterWithdrawal.find(row => row.step === step)
    assert(sent, `Expected a captured ${step} request`)
    const delivered = JSON.stringify(sent.body.messages)
    assert(delivered.includes(blue), step)
    assert(!delivered.includes(red), step)
    assert(delivered.includes(authoredOutline), step)
  }
  const outline = (await db.query('select long_term_outline,memory_rebuild_from from public.stories where id=$1', [storyId])).rows[0]
  assert.equal(outline.memory_rebuild_from, null)
  assert(outline.long_term_outline.includes(blue) && !outline.long_term_outline.includes(red))
  assert.equal((await share()).status, 404)
  await publish()
  await assert.rejects(chapterPage(publicPage, 6), /CHAPTER_PAGE_NOT_FOUND/)
  await chapterPage(publicPage, 7)
  assert.deepEqual((await (await share()).json()).chapters.map(chapter => chapter.sequence), [1, 2, 3, 4, 5, 7, 8, 9, 10])

  assert.equal((await change(false)).status, 200)
  assert.equal((await share()).status, 404)
  workerResponse = await memory()
  assert.equal(workerResponse.status, 200)
  assert.equal((await workerResponse.json()).processed, 5)
  assert.equal((await db.query('select content,title from public.story_segments where id=$1', [ids[5]])).rows[0].title, 'Original title 6')
  assert.equal((await db.query('select content from public.story_segment_versions where id=$1', [version.rows[0].id])).rows[0].content, 'Original sixth chapter version')
  assert.equal(readerBody(await chapterPage(privatePage, 6)).content, contents[5])
  const restored = (await db.query("select settings->'serialState'->'facts' as facts from public.stories where id=$1", [storyId])).rows[0].facts
  assert(restored.some(item => item.value === red) && restored.some(item => item.value === blue))
  assert.equal((await change(true, 0)).status, 409)

})

test('first, last, only and adjacent withdrawals retain allocation and stay owner-only', async t => {
  const sandbox = await createWritingDb()
  const { db } = sandbox
  t.after(() => db.close())
  const other = crypto.randomUUID()
  await db.exec("insert into public.invitation_codes(code) values ('CHAPTERWITHDRAWAL00000002')")
  await db.query("insert into auth.users(id,raw_user_meta_data) values ($1,'{\"invite_code\":\"CHAPTERWITHDRAWAL00000002\"}')", [other])

  const seed = async (count, legacy = false) => {
    const id = crypto.randomUUID()
    const settings = legacy ? { language: 'en', creationMode: 'advanced' } : {
      serialState: defaultSerialState('', 'Starting setting'), language: 'en', authorOutline: 'Confirmed author outline',
    }
    await db.query('insert into public.stories(id,user_id,title,premise,settings) values ($1,$2,$3,$4,$5)',
      [id, owner, 'Chapter edge case', 'Starting setting', JSON.stringify(settings)])
    const chapters = []
    for (let sequence = 1; sequence <= count; sequence++) {
      const content = contents[sequence - 1]
      const result = await db.query("insert into public.story_segments(story_id,sequence,content,model) values ($1,$2,$3,'test') returning id", [id, sequence, content])
      chapters.push({ sequence, content, id: result.rows[0].id })
    }
    return { id, chapters }
  }
  const story = await seed(4)
  const only = await seed(1, true)
  const mutate = (book, sequence, withdrawn, version) => {
    const chapter = book.chapters[sequence - 1]
    return sandbox.client.rpc('set_chapter_withdrawn', {
      p_story_id: book.id, p_segment_id: chapter.id, p_withdrawn: withdrawn, p_expected_version: version, p_expected_content: chapter.content,
    }).single()
  }
  assert.equal((await mutate(story, 1, true, 0)).data.rebuild_from, 2)
  assert.equal((await mutate(story, 2, true, 0)).data.rebuild_from, 3)
  assert.equal((await mutate(story, 4, true, 0)).data.latest_sequence, 3)
  assert.equal((await mutate(only, 1, true, 0)).data.rebuild_from, null)
  assert.equal((await mutate(only, 1, true, 0)).data.latest_sequence, 0)
  for (const book of [story, only]) {
    const row = (await db.query("select last_allocated_sequence, settings->>'authorOutline' as outline from public.stories where id=$1", [book.id])).rows[0]
    assert.equal(row.last_allocated_sequence, book.chapters.length)
    assert.equal(row.outline, book === story ? 'Confirmed author outline' : '')
  }
  await db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [other])
    assert.equal((await tx.query('select * from public.story_segments where story_id=$1', [story.id])).rows.length, 0)
    assert.equal((await tx.query('select * from public.list_withdrawn_chapters($1,$2)', [story.id, story.chapters[0].id])).rows.length, 0)
  })
  await assert.rejects(db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [other])
    return tx.query('select * from public.set_chapter_withdrawn($1,$2,false,1,$3)', [story.id, story.chapters[0].id, contents[0]])
  }), /story not owned/)
  const nextId = crypto.randomUUID()
  const nextContent = 'Nora writes a new chapter after the withdrawn slot.'
  const hash = createHash('sha256').update(nextContent).digest('hex')
  const context = (await db.query('select review_context_version from public.stories where id=$1', [only.id])).rows[0].review_context_version
  await db.query(`select public.issue_story_review_receipt($1,$2,2,$3,0,$4,$5,
    '{"prompt":"","requestIds":[],"state":{}}',$3,'passed')`, [only.id, owner, hash, context, nextId])
  await db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [owner])
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'authenticated' })])
    await tx.query(`insert into public.story_segments(id,story_id,sequence,content,model,review_status)
      values ($1,$2,2,$3,'fixture','passed')`, [nextId, only.id, nextContent])
  })
  assert.equal((await mutate(only, 1, false, 1)).data.latest_sequence, 2)
  const jobs = await db.query("select sequence from public.memory_jobs where story_id=$1 order by sequence", [only.id])
  assert.deepEqual(jobs.rows, [{ sequence: 1 }, { sequence: 2 }])
})
