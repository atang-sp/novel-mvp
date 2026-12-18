const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createSandbox, createHarness, storyId, owner, draftId } = require('../scripts/writing/sandbox.cjs')
const { createRefillStory } = require('./fixtures/refill-story.cjs')
const { historyCandidate } = require('./load-ts.cjs')('src/lib/history-recovery.ts')

test('history is private, paginates ties, includes fresh late results, and checks expiry again', async (t) => {
  const local = await createWritingDb()
  t.after(() => local.db.close())
  const { db, client, admin } = local
  const sandbox = createSandbox({ premise: '港口' })
  await local.seed(sandbox.story)
  Object.assign(sandbox, { client, admin })
  const run = createHarness(() => {
    throw Error()
  })
  const list = (params) =>
    run('history', sandbox, undefined, { url: 'http://localhost/?' + new URLSearchParams(params) })
  await db.query(
    "insert into generation_requests(id,story_id,user_id,kind,status,reserved_at) select gen_random_uuid(),$1,$2,'chapter','succeeded',now() from generate_series(1,5)",
    [storyId, owner],
  )
  const { rows } = await db.query('select id from generation_requests order by id desc')
  const id = rows[0].id
  await db.query("insert into generation_outputs(request_id,story_id,content) values($1,$2,'private')", [id, storyId])
  const first = await list({ limit: 2 })
  assert.equal(first.status, 200)
  assert.match(first.headers.get('Cache-Control'), /private, no-store/)
  const { items, more } = await first.json()
  assert.ok(more)
  assert.equal(items[0].chars, 7)
  assert.equal(JSON.stringify(items).includes('private'), false)
  const rest = await (await list({ time: items[1].time, id: items[1].id })).json()
  assert.deepEqual(
    [...items, ...rest.items].map((x) => x.id),
    rows.map((x) => x.id),
  )
  for (const p of [{ limit: 31 }, { limit: -1 }, { id }, { time: '2020' }]) assert.equal((await list(p)).status, 400)
  const read = async (story = storyId) =>
    (await client.rpc('read_story_generation_output', { p_story_id: story, p_request_id: id })).data
  assert.equal(await read(randomUUID()), null)
  await db.transaction(async (tx) => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [randomUUID()])
    const result = await tx.query(
      'select story_generation_history($1) h, read_story_generation_output($1,$2) o, generation_recovery_base($1,$2) b,restore_generation_draft($1,$2,0,null) d',
      [storyId, id],
    )
    assert.deepEqual(result.rows, [{ h: null, o: null, b: null, d: null }])
  })
  for (const sql of [
    'set local role authenticated;select * from generation_outputs',
    'set local role anon;select story_generation_history(null)',
  ])
    await assert.rejects(
      db.transaction((tx) => tx.exec(sql)),
      /permission denied/,
    )
  await db.query("update generation_requests set reserved_at=now()-interval '8 days' where id=$1", [id])
  assert.equal((await (await list({})).json()).items.length, 5)
  assert.equal((await read()).content, 'private')
  await db.exec("update generation_outputs set updated_at=now()-interval '7 days'")
  assert.equal(await read(), null)
  assert.equal((await (await list({})).json()).items.length, 4)
})

test('recovery validates instruction ranges, duplicate attempts, conflicts, stage progress and capacity', () => {
  const id = randomUUID(),
    first = randomUUID()
  const content = '原稿'
  const base = {
    id: draftId,
    sequence: 1,
    revision: 1,
    ids: [first],
    offset: 2,
    prompt: '',
    state: {},
    throughEnd: true,
    hash: createHash('sha256').update(content).digest('hex'),
  }
  const draft = { id: draftId, sequence: 1, revision: 1, prompt: '', content, prompt_request_ids: [first] }
  const output = { content: '新增段落', complete: true }
  const recover = (cloud, b = base, o = output) => historyCandidate(b, cloud, id, o)
  const partial = recover(draft, base, { content: '新增', complete: false }).next
  assert.equal(partial.instruction_state.unfinishedContinuation, id)
  const full = recover({ ...partial, revision: 2 }).next
  assert.equal(full.content, '原稿新增段落')
  assert.deepEqual(full.instruction_state.ranges[id], { start: 2, end: 6 })
  assert.equal(full.instruction_state.unfinishedContinuation, undefined)
  assert.deepEqual(full.prompt_request_ids, [first, id])
  assert.equal(recover({ ...full, revision: 3 }), null)
  assert.equal(recover({ ...partial, revision: 2, content: '手改' }), null)
  assert.equal(recover({ ...draft, id: randomUUID() }), null)
  assert.equal(recover(null), null)
  assert.equal(recover(draft, base, { content: '长'.repeat(50000), complete: true }), null)
  const conflict = recover({ ...draft, content: '改稿' })
  assert.equal(conflict.conflict, true)
  assert.equal(conflict.next.content, '改稿新增段落')
  assert.equal(recover({ ...draft, content: '原稿新增' }), null)
  assert.equal(
    recover({ ...draft, content: '手改开头的一二三四五六' }, base, { content: '开头的一二三四五六七八', complete: true }),
    null,
  )
  const state = { stage: { number: 2, offset: 1 } }
  const stage = { ...base, stage: 2, stageOffset: 1, next: 3, state, baseState: state }
  const staged = { ...draft, instruction_state: state }
  assert.equal(recover(staged, stage, { ...output, complete: false }).next.instruction_state.stage.number, 2)
  assert.equal(recover(staged, stage).next.instruction_state.stage.number, 3)
  assert.equal(recover(staged, { ...stage, next: 2 }), null)
})

test('refill recovery cannot target the book tail or a different visibility version', async (t) => {
  const book = await createRefillStory()
  t.after(book.close)
  const { call, withdraw, target, memory, action } = book
  const refill = target(6),
    id = randomUUID(),
    requestId = randomUUID()
  const prompt = 'Finish the inventory at the harbor museum.'
  const before = await action('getCloudDraft', storyId)
  await withdraw(6)
  await memory()
  await call('writeDraft', {
    refill,
    id,
    sequence: 6,
    prompt,
    content: '',
    cloudRevision: 0,
    deviceId: 'a',
    prompt_request_ids: [],
  })
  const response = await call('generate', {
    storyId,
    draftId: id,
    requestId,
    refill,
    sequence: 6,
    instruction: prompt,
    legacyInstruction: prompt,
    length: 'short',
    recovery: { revision: 1 },
  })
  assert.equal(response.status, 200)
  await response.text()
  const restore = (args) => call('restore', { requestId, deviceId: 'b', ...args })
  assert.equal((await restore({})).status, 409)
  assert.equal((await restore({ refill: { ...refill, visibilityVersion: 99 } })).status, 409)
  const plan = await (await restore({ refill })).json()
  assert.ok(plan.token)
  assert.equal((await restore({ refill, token: plan.token })).status, 200)
  assert.equal((await restore({ refill, token: plan.token })).status, 409)
  assert.equal((await action('getCloudDraft', storyId, refill)).content, plan.next.content)
  assert.deepEqual(await action('getCloudDraft', storyId), before)
})

test('restore_generation_draft validates output provenance, prompt, prior revision, and rejects no-ops for owner RPC', async (t) => {
  const local = await createWritingDb()
  t.after(() => local.db.close())
  const { db, client } = local
  const sandbox = createSandbox({ premise: '港口' })
  await local.seed(sandbox.story)
  const reqId = randomUUID()
  const basePrompt = '第一章指令'
  await db.query(
    "insert into generation_requests(id,story_id,user_id,kind,status) values($1,$2,$3,'chapter','succeeded')",
    [reqId, storyId, owner],
  )
  await db.query("insert into generation_outputs(request_id,story_id,content,complete) values($1,$2,'生成正文',true)", [
    reqId,
    storyId,
  ])
  await db.query(
    'insert into generation_prompt_snapshots(request_id,story_id,draft_id,sequence,mode,model,author_instruction,is_default,supplemental_instruction,history_incomplete,system_prompt,system_version,generation_prompt,recovery) values($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [
      reqId,
      storyId,
      draftId,
      'chapter',
      'test',
      basePrompt,
      true,
      '',
      false,
      'sys',
      '0'.repeat(64),
      'gen',
      JSON.stringify({
        revision: 0,
        hash: createHash('sha256').update('').digest('hex'),
        ids: [],
        state: {},
        prompt: basePrompt,
      }),
    ],
  )
  const baseLocal = {
    id: draftId,
    sequence: 1,
    prompt: basePrompt,
    content: '生成正文',
    device_id: 'dev-a',
    prompt_request_ids: [reqId],
    instruction_state: {},
  }
  const rpcRestore = (rev, payload) =>
    client.rpc('restore_generation_draft', {
      p_story_id: storyId,
      p_request_id: reqId,
      p_revision: rev,
      p_local: payload,
    })
  assert.equal((await rpcRestore(0, { ...baseLocal, content: '伪造正文' })).data, null)
  assert.equal((await rpcRestore(0, { ...baseLocal, prompt: '被篡改指令' })).data, null)
  assert.equal((await rpcRestore(1, baseLocal)).data, null)
  assert.equal((await rpcRestore(0, { ...baseLocal, content: '' })).data, null)
  const ok = await rpcRestore(0, baseLocal)
  assert.equal(ok.error, null)
  assert.equal(ok.data.content, '生成正文')
  assert.equal(ok.data.revision, 1)
  assert.equal((await rpcRestore(1, baseLocal)).data, null)
})
