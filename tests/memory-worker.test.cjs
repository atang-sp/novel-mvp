const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')

function workerFixture(delta, { finishReason = 'stop', attempts = 1, onExtract, earlierParagraph = false } = {}) {
  const plans = Array.from({ length: 5 }, (_, index) => ({ chapter: index + 1, objective: `目标${index + 1}`, beats: ['核对凭证'], requiredPayoffs: [] }))
  const state = initialSerialState('first', '林晚', '完成书面更正', plans)
  state.lastReviewedChapter = 1
  state.facts.push({ key: 'sealed-source', value: '原始数据已经封存', evidence: { chapter: 1, quote: '原始数据已经封存' } })
  const story = { premise: '数据事故', long_term_outline: '旧大纲：原始数据已经封存', last_memory_sequence: 1, settings: { serialState: state }, review_context_version: 7 }
  const segment = { id: 'segment-2', sequence: 2, content: '我找到了新的原始凭证，沈见微当面签收。' }
  const lore = [{ name: '沈见微', aliases: [], category: 'character', content: '谨慎的负责人', entity_state: {} }]
  const job = { id: 'job-2', story_id: 'story-1', segment_id: segment.id, sequence: 2, attempts, last_error: null, locked_at: '2026-11-16T01:00:00.123456+00:00' }
  let prompt = ''
  let commit = null
  let retry = null
  let retryFilters = null
  let extractionCalls = 0
  let claimCalls = 0
  const wakes = []
  const queries = []
  const admin = {
    rpc: (name, args) => ({ abortSignal: async () => {
      if (name === 'claim_memory_job') {
        claimCalls++
        return claimCalls === 1 ? { data: [job], error: null } : { data: [], error: null }
      }
      if (name === 'commit_claimed_memory_job') { commit = args; return { data: null, error: null } }
      if (name === 'wake_memory_worker_if_runnable') { wakes.push(name); return { data: null, error: null } }
      if (name === 'due_generation_cancellations') return { data: [], error: null }
      if (name === 'refund_reserved_generation' || name === 'settle_generation') return { data: null, error: null }
      throw new Error(`Unexpected RPC ${name}`)
    } }),
    from: table => {
      const filters = {}
      const trace = { table, filters }
      queries.push(trace)
      const query = {
        abortSignal() { return this },
        select(columns) { trace.columns = columns; return this }, eq(key, value) { filters[key] = value; return this },
        neq(key, value) { trace.exclude = [key, value]; return this }, or(value) { trace.or = value; return this },
        is(key, value) { filters[key] = value; return this }, lt() { return this }, in() { return this }, order() { return this }, limit(value) { trace.limit = value; return this },
        single: async () => ({ data: table === 'stories' ? story : table === 'story_segments' ? segment : null, error: null }),
        then(resolve, reject) {
          const data = table === 'generation_requests' ? [] : table === 'lore_cards' ? lore : table === 'story_segments' ? [{ sequence: 1, content: '原始数据已经封存。' }] : null
          return Promise.resolve({ data, error: null }).then(resolve, reject)
        },
        update(values) { retry = values; retryFilters = filters; return this },
      }
      return query
    },
  }
  const { POST } = loadTS('src/app/api/internal/memory-jobs/route.ts', {
    ai: { generateText: async ({ prompt: text, maxOutputTokens }) => {
      prompt = text
      const response = Array.isArray(delta) ? delta[Math.min(extractionCalls, delta.length - 1)] : delta
      extractionCalls++
      onExtract?.(maxOutputTokens)
      if (response instanceof Error) throw response
      return { text: typeof response === 'string' ? response : JSON.stringify(response), finishReason: Array.isArray(finishReason) ? finishReason[extractionCalls - 1] : finishReason }
    }, NoObjectGeneratedError: { isInstance: () => false } },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/error-rate-alert': { checkAndRecordAlerts: async () => 0 },
    ...(earlierParagraph && { '@/lib/paragraph-summary': { hasEarlierParagraph: async () => true } }),
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
  })
  return { POST, state, story, segment, lore, queries, get prompt() { return prompt }, get commit() { return commit }, get retry() { return retry }, get extractionCalls() { return extractionCalls }, get claimCalls() { return claimCalls }, get retryFilters() { return retryFilters }, wakes }
}

async function runWorker(fixture) {
  const oldSecret = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'local-worker-test'
  try {
    return await fixture.POST(new Request('http://localhost/api/internal/memory-jobs', { method: 'POST', headers: { authorization: 'Bearer local-worker-test' } }))
  } finally {
    if (oldSecret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = oldSecret
  }
}

test('formal memory worker reads prior outline and lore, then retains old facts in the commit', async () => {
  const fixture = workerFixture({ facts: [{ key: 'new-voucher', value: '新凭证已由沈见微签收', evidence: { chapter: 2, quote: '新的原始凭证，沈见微当面签收' } }] })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).processed, 1)
  assert.equal(fixture.wakes.length, 1)
  assert.match(fixture.prompt, /旧大纲：原始数据已经封存/)
  assert.match(fixture.prompt, /谨慎的负责人/)
  assert.match(fixture.prompt, /sealed-source/)
  assert.equal(fixture.commit.p_claimed_at, '2026-11-16T01:00:00.123456+00:00')
  assert.equal(fixture.commit.p_context_version, 7)
  assert.equal(fixture.commit.p_content_hash, require('node:crypto').createHash('sha256').update('我找到了新的原始凭证，沈见微当面签收。').digest('hex'))
  const cards = fixture.commit.p_lore_cards
  assert.ok(Array.isArray(cards))
  const merged = cards.find(card => card.name === '全书连续性档案').entity_state
  assert.equal(merged.lastReviewedChapter, 2)
  assert.ok(merged.facts.some(item => item.key === 'sealed-source' && item.value === '原始数据已经封存'))
  assert.ok(merged.facts.some(item => item.key === 'new-voucher'))
  assert.ok(!cards.some(card => card.name === '事实:sealed-source'), 'unchanged cards must not be rewritten')
  assert.ok(!cards.some(card => card.name === '事实:new-voucher'))
  assert.equal(cards.length, 1, 'facts remain in the full state snapshot without generating cards')
  assert.match(fixture.commit.p_updated_outline, /旧大纲：原始数据已经封存/)
  assert.match(fixture.commit.p_updated_outline, /新凭证已由沈见微签收/)
})

test('a repeated paragraph blocks memory immediately without queuing another attempt', async () => {
  const fixture = workerFixture({}, { earlierParagraph: true })
  assert.equal((await runWorker(fixture)).status, 500)
  assert.equal(fixture.extractionCalls, 0)
  assert.equal(fixture.retry.status, 'permanently_failed')
  assert.match(fixture.retry.last_error, /REPEATED_PARAGRAPH/)
})

test('memory worker reads bounded recent context but commits the complete outline', async () => {
  const fixture = workerFixture({})
  fixture.story.long_term_outline = `旧开篇${'早期事件。'.repeat(1100)}\n第1章：重要前情`
  fixture.lore.push({ name: '旧模型卡', category: 'rule', content: '不应重复进入提示词', entity_state: { source: 'memory-worker' } })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  assert.ok(fixture.prompt.length < 20000)
  assert.doesNotMatch(fixture.prompt, /旧开篇/)
  assert.match(fixture.prompt, /重要前情/)
  assert.doesNotMatch(fixture.prompt, /不应重复进入提示词/)
  assert.ok(fixture.commit.p_updated_outline.length > 4000)
  assert.match(fixture.commit.p_updated_outline, /旧开篇/)
  assert.match(fixture.commit.p_updated_outline, /第2章：/)
})

test('memory cards carry merged aliases and a changed character state across chapters', async () => {
  const fixture = workerFixture({ characters: [{ id: 'shen', name: '沈见微', aliases: ['负责人'], role: '签收人', physicalState: '手臂受伤', evidence: { chapter: 2, quote: '沈见微当面签收' } }] })
  fixture.state.characters.push({ id: 'shen', name: '沈见微', aliases: ['负责人'], role: '签收人', physicalState: '健康', evidence: { chapter: 1, quote: '沈见微在场' } })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  const card = fixture.commit.p_lore_cards.find(item => item.name === '沈见微')
  assert.deepEqual(card.aliases, ['负责人'])
  assert.equal(card.entity_state.physicalState, '手臂受伤')
  assert.equal(card.entity_state.stateEvidence.chapter, 2)
})

test('memory worker ignores model attempts to rewrite an existing future chapter plan', async () => {
  const fixture = workerFixture({ futurePlans: [
    { chapter: 3, objective: '模型试图改写原计划', beats: ['改写'], requiredPayoffs: [] },
  ] })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  const state = fixture.commit.p_lore_cards.find(card => card.name === '全书连续性档案').entity_state
  assert.deepEqual(state.chapterPlans.find(plan => plan.chapter === 3), fixture.state.chapterPlans.find(plan => plan.chapter === 3))
})

test('advanced memory keeps evidenced facts without sending or accepting plans', async () => {
  const fixture = workerFixture({
    facts: [{ key: 'new-voucher', value: '新凭证已签收', evidence: { chapter: 2, quote: '新的原始凭证，沈见微当面签收' } }],
    futurePlans: [{ chapter: 6, objective: '强制加上一条后续剧情', beats: ['虚构事件'], requiredPayoffs: [] }],
  })
  fixture.story.settings.creationMode = 'advanced'
  assert.equal((await runWorker(fixture)).status, 200)
  assert.doesNotMatch(fixture.prompt, /"pov"|"protagonist"|"chapterPlan"|"localArc"|futurePlans/)
  const state = fixture.commit.p_lore_cards.find(card => card.name === '全书连续性档案').entity_state
  assert.ok(state.facts.some(item => item.key === 'new-voucher'))
  assert.ok(!state.chapterPlans.some(plan => plan.chapter === 6))
  assert.equal(fixture.commit.p_chapter_title, '')
})

test('memory worker discards optional facts without a quote in the chapter', async () => {
  const fixture = workerFixture({ facts: [
    { key: 'invented-change-log', value: '不存在的记录', evidence: { chapter: 2, quote: '正文里没有这句话' } },
    { key: 'signed-voucher', value: '新凭证已签收', evidence: { chapter: 2, quote: '新的原始凭证，沈见微当面签收' } },
  ] })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  const state = fixture.commit.p_lore_cards.find(card => card.name === '全书连续性档案').entity_state
  assert.ok(state.facts.some(item => item.key === 'sealed-source'))
  assert.ok(state.facts.some(item => item.key === 'signed-voucher'))
  assert.ok(!state.facts.some(item => item.key === 'invented-change-log'))
})

test('memory worker accepts a single future plan encoded as an object', async () => {
  const fixture = workerFixture({ futurePlans: {
    chapter: 6, objective: '核对新凭证', beats: ['查验凭证'], requiredPayoffs: [],
  } })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  const state = fixture.commit.p_lore_cards.find(card => card.name === '全书连续性档案').entity_state
  assert.ok(state.chapterPlans.some(plan => plan.chapter === 6))
})

test('formal memory worker rejects conflicting fact updates before database commit', async () => {
  const fixture = workerFixture({ facts: [{ key: 'sealed-source', value: '原始数据没有封存', evidence: { chapter: 2, quote: '新的原始凭证，沈见微当面签收' } }] })
  const response = await runWorker(fixture)
  assert.equal(response.status, 500)
  assert.equal((await response.json()).failed, 1)
  assert.equal(fixture.commit, null)
  // A fact conflict is deterministic: retrying cannot change the committed
  // chapter text, so the job fails immediately and the author can skip it.
  assert.equal(fixture.retry.status, 'permanently_failed')
  assert.equal(fixture.retryFilters.locked_at, '2026-11-16T01:00:00.123456+00:00')
  assert.match(fixture.retry.last_error, /FACT_CONFLICT/)
  assert.equal(fixture.wakes.length, 1)
  assert.equal(fixture.extractionCalls, 1)
})

test('memory worker commits evidenced investigation progress on an existing open thread', async () => {
  const fixture = workerFixture({ unresolved: [{ key: 'voucher', value: '已找到新凭证，来源仍待核对', evidence: { chapter: 2, quote: '找到了新的原始凭证' } }] })
  fixture.state.unresolved.push({ key: 'voucher', value: '新凭证尚未找到', evidence: { chapter: 1, quote: '新凭证尚未找到' } })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  assert.equal(fixture.retry, null)
  const state = fixture.commit.p_lore_cards.find(card => card.name === '全书连续性档案').entity_state
  assert.equal(state.lastReviewedChapter, 2)
  assert.equal(state.unresolved.find(item => item.key === 'voucher').value, '已找到新凭证，来源仍待核对')
})

test('items with missing evidence are silently dropped by normalizeSerialDeltaShape', async () => {
  const fixture = workerFixture({ unresolved: [{ key: 'voucher', value: '新凭证来源待查' }] })
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  assert.equal(fixture.extractionCalls, 1)
  assert.equal(fixture.retry, null)
  assert.ok(fixture.commit)
})

test('a schema type error is repaired within the same worker invocation', async () => {
  const fixture = workerFixture([
    { facts: [{ key: 'date', value: '11月15日', evidence: { chapter: 'two', quote: '找到了新的原始凭证' } }] },
    { facts: [{ key: 'date', value: '11月15日', evidence: { chapter: 2, quote: '找到了新的原始凭证' } }] },
  ])
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  assert.equal(fixture.extractionCalls, 2)
  assert.equal(fixture.retry, null)
  assert.match(fixture.prompt, /JSON 格式校验失败/)
  assert.ok(fixture.commit)
})

test('invalid JSON gets one bounded repair, then returns to the durable retry queue', async () => {
  const fixture = workerFixture('{"unresolved":[')
  const response = await runWorker(fixture)
  assert.equal(response.status, 500)
  assert.equal(fixture.extractionCalls, 2)
  assert.equal(fixture.commit, null)
  assert.equal(fixture.retry.status, 'retry')
})

test('worker accepts more than eight evidenced facts without re-extracting', async () => {
  const facts = Array.from({ length: 9 }, (_, index) => ({
    key: `event-${index}`, value: `凭证记录 ${index}`, evidence: { chapter: 2, quote: '新的原始凭证' },
  }))
  const fixture = workerFixture({ facts })
  assert.equal((await runWorker(fixture)).status, 200)
  assert.equal(fixture.extractionCalls, 1)
  const state = fixture.commit.p_lore_cards.find(item => item.name === '全书连续性档案').entity_state
  assert.ok(state.facts.some(fact => fact.key === 'event-8'))
})

test('quoted resolution strings are normalized and checked against the saved chapter', async () => {
  const verified = { id: 'verified', dueChapter: 3, description: '让沈见微签收原始凭证',
    evidence: { chapter: 1, quote: '承诺交付凭证' } }
  const unsupported = { ...verified, id: 'unsupported', description: '向监察员提交报告' }
  const fixture = workerFixture({ promises: [
    { ...verified, resolvedBy: '沈见微当面签收' },
    { ...unsupported, resolvedBy: '监察员已经收到了报告' },
  ] })
  fixture.state.promises.push(verified, unsupported)
  assert.equal((await runWorker(fixture)).status, 200)
  assert.equal(fixture.extractionCalls, 1)
  const state = fixture.commit.p_lore_cards.find(item => item.name === '全书连续性档案').entity_state
  assert.deepEqual(state.promises.find(promise => promise.id === 'verified').resolvedBy,
    { chapter: 2, quote: '沈见微当面签收' })
  assert.equal(state.promises.find(promise => promise.id === 'unsupported').resolvedBy, undefined)
})

test('a slow job hands remaining work to a fresh invocation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const fixture = workerFixture({}, { onExtract: () => t.mock.timers.tick(40_000) })
  assert.equal((await runWorker(fixture)).status, 200)
  assert.equal(fixture.claimCalls, 1)
  assert.equal(fixture.wakes.length, 1)
})

test('a late schema error leaves time to record a durable retry', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 })
  const fixture = workerFixture({ facts: [{ key: 'date', value: '日期', evidence: { chapter: 'wrong', quote: '新的原始凭证' } }] },
    { onExtract: () => t.mock.timers.tick(85_000) })
  assert.equal((await runWorker(fixture)).status, 500)
  assert.equal(fixture.extractionCalls, 1)
  assert.equal(fixture.claimCalls, 1)
  assert.equal(fixture.retry.status, 'retry')
  assert.equal(fixture.wakes.length, 1)
})

test('provider failures use durable backoff without an immediate extra model request', async () => {
  const fixture = workerFixture(new Error('Provider unavailable'))
  const response = await runWorker(fixture)
  assert.equal(response.status, 500)
  assert.equal(fixture.extractionCalls, 1)
  assert.equal(fixture.commit, null)
  assert.equal(fixture.retry.status, 'retry')
  assert.equal(fixture.retry.last_error, 'Provider unavailable')
})


test('memory extraction specifies numeric deadlines and keeps malformed promises blocked', async () => {
  const fixture = workerFixture({ promises: [{ id: 'pending', dueChapter: null, description: '核查凭证', evidence: { chapter: 2, quote: '新的原始凭证，沈见微当面签收' } }] })
  const response = await runWorker(fixture)
  assert.equal(response.status, 500)
  assert.equal(fixture.commit, null)
  assert.match(fixture.prompt, /dueChapter.*正整数/)
  assert.match(fixture.prompt, /无法定期限.*unresolved/)
  assert.match(fixture.retry.last_error, /dueChapter/)
})

test('worker fetches only a bounded set of manual cards, excluding the full archive in the database', async () => {
  const fixture = workerFixture({})
  assert.equal((await runWorker(fixture)).status, 200)
  const query = fixture.queries.find(query => query.table === 'lore_cards')
  assert.deepEqual(query.exclude, ['name', '全书连续性档案'])
  assert.equal(query.or, 'entity_state->>source.is.null,entity_state->>source.neq.memory-worker')
  assert.equal(query.limit, 64)
  assert.doesNotMatch(query.columns, /entity_state/)
  assert.equal(fixture.commit.p_lore_cards.length, 1)
})

test('worker keeps long book history in the snapshot without rewriting its fact cards', async () => {
  const fixture = workerFixture({})
  for (let index = 0; index < 3000; index++) {
    fixture.state.facts.push({ key: `historical-${index}`, value: '封存资料保持不变', evidence: { chapter: 1, quote: '原始数据已经封存' } })
    fixture.state.unresolved.push({ key: `old-thread-${index}`, value: '等待核实的旧线索', evidence: { chapter: 1, quote: '原始数据已经封存' } })
  }
  assert.equal((await runWorker(fixture)).status, 200)
  assert.ok(fixture.prompt.length < 15000)
  assert.equal(fixture.commit.p_lore_cards.length, 1)
  const saved = fixture.commit.p_lore_cards[0].entity_state
  assert.equal(saved.facts.length, 3001)
  assert.equal(saved.unresolved.length, 3000)
})

test('long chapters get the larger extraction budget on their first attempt', async () => {
  const limits = []
  const fixture = workerFixture({}, { onExtract: limit => limits.push(limit) })
  fixture.segment.content += Array.from({ length: 450 }, (_, i) => '第' + i + '份凭证尚未核实。').join('')
  assert.equal((await runWorker(fixture)).status, 200)
  assert.deepEqual(limits, [5000])
})

test('a durable retry can use more output tokens than the first attempt', async () => {
  const limits = []
  for (const attempts of [1, 2]) {
    const fixture = workerFixture({}, { attempts, onExtract: limit => limits.push(limit) })
    assert.equal((await runWorker(fixture)).status, 200)
  }
  assert.deepEqual(limits, [3000, 5000])
})

test('worker never commits truncated extraction even if its JSON happens to parse', async () => {
  const fixture = workerFixture({}, { finishReason: 'length' })
  assert.equal((await runWorker(fixture)).status, 500)
  assert.equal(fixture.commit, null)
  assert.equal(fixture.retry.status, 'retry')
  assert.match(fixture.retry.last_error, /output truncated/)
})

test('memory truncation gets one compact re-extraction and commits only its evidenced result', async () => {
  const evidence = { chapter: 2, quote: '沈见微当面签收' }
  const limits = []
  const fixture = workerFixture([
    { facts: [{ key: 'discarded-partial', value: '签收', evidence }] },
    { facts: [{ key: 'verified', value: '新凭证已当面签收', evidence }] },
  ], { finishReason: ['length', 'stop'], onExtract: limit => limits.push(limit) })
  assert.equal((await runWorker(fixture)).status, 200)
  assert.deepEqual(limits, [3000, 5000])
  assert.match(fixture.prompt, /上次输出达到长度上限/)
  assert.equal(fixture.retry, null)
  const state = fixture.commit.p_lore_cards.find(card => card.name === '全书连续性档案').entity_state
  assert.ok(state.facts.some(fact => fact.key === 'verified'))
  assert.ok(!state.facts.some(fact => fact.key === 'discarded-partial'))
})

test('memory worker normalizes and clamps overlong chapter plan objectives before atomic commit', async () => {
  const fixture = workerFixture({})
  fixture.state.chapterPlans[1].objective = `  ${'很长的章节目标'.repeat(30)}\n跨行说明  `
  const response = await runWorker(fixture)
  assert.equal(response.status, 200)
  const title = fixture.commit.p_chapter_title
  assert.equal([...title].length, 100)
  assert.ok(title.endsWith('…'))
  assert.doesNotMatch(title, /\n/)
})

test('commit_claimed_memory_job clamps overlong titles/lore cards in PostgreSQL and migration re-queues title_check failures', async () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const crypto = require('node:crypto')
  const { createLocalSerialDb } = require('../scripts/local-serial-db.cjs')
  const db = await createLocalSerialDb()
  try {
    assert.equal((await db.query("select has_function_privilege('authenticated','public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer)','EXECUTE') as allowed")).rows[0].allowed, false)
    assert.equal((await db.query("select has_function_privilege('service_role','public.commit_memory_job(uuid,uuid,uuid,jsonb,text,text,integer)','EXECUTE') as allowed")).rows[0].allowed, false)

    const owner = crypto.randomUUID()
    const storyId = crypto.randomUUID()
    const seg1 = crypto.randomUUID()
    const seg2 = crypto.randomUUID()
    const content1 = '第一段正文内容足够长，用于验证原子提交长度保护。'
    const content2 = '第二段正文内容，用于验证无关失败任务不会被误重排。'
    const hash1 = crypto.createHash('sha256').update(content1).digest('hex')

    await db.exec("insert into public.invitation_codes(code) values ('MEMORYTITLECHECKFIX0001')")
    await db.query("insert into auth.users(id, raw_user_meta_data) values ($1, '{\"invite_code\":\"MEMORYTITLECHECKFIX0001\"}')", [owner])
    await db.query("insert into public.stories(id,user_id,title) values ($1,$2,'标题长度兜底测试')", [storyId, owner])
    await db.query("insert into public.story_segments(id,story_id,sequence,content,model) values ($1,$2,1,$3,'test'),($4,$2,2,$5,'test')", [seg1, storyId, content1, seg2, content2])

    const claimed = (await db.query('select * from public.claim_memory_job()')).rows[0]
    assert.equal(claimed.segment_id, seg1)

    const overlongTitle = `${'长目标'.repeat(45)}\n额外描述`
    const overlongCardName = '角'.repeat(130)
    const loreCards = [{ name: overlongCardName, aliases: [], category: 'character', content: '描述', entity_state: { source: 'memory-worker' } }]
    await db.query('select public.commit_claimed_memory_job($1,$2,$3,$4::jsonb,$5,$6,1,$7,$8,0)', [
      claimed.id, storyId, seg1, JSON.stringify(loreCards), overlongTitle, '第1章：完成', claimed.locked_at, hash1,
    ])

    const savedTitle = (await db.query('select title from public.story_segments where id=$1', [seg1])).rows[0].title
    assert.equal([...savedTitle].length, 100)
    assert.ok(savedTitle.endsWith('…'))

    const savedCard = (await db.query("select name from public.lore_cards where story_id=$1 and entity_state->>'source'='memory-worker'", [storyId])).rows[0]
    assert.equal([...savedCard.name].length, 100)

    const seg3 = crypto.randomUUID()
    await db.query("insert into public.story_segments(id,story_id,sequence,content,model) values ($1,$2,3,'第三段正文','test')", [seg3, storyId])
    await db.query("update public.memory_jobs set status='failed', attempts=5, last_error='Atomic commit failed: new row for relation \"story_segments\" violates check constraint \"story_segments_title_check\"' where segment_id=$1", [seg2])
    await db.query("update public.memory_jobs set status='failed', attempts=5, last_error='Provider unavailable' where segment_id=$1", [seg3])

    await db.exec(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261215000000_guard_memory_commit_title_length.sql'), 'utf8'))

    const jobs = (await db.query('select segment_id, status, attempts, last_error from public.memory_jobs where story_id=$1 order by sequence', [storyId])).rows
    const retried = jobs.find(j => j.segment_id === seg2)
    const untouched = jobs.find(j => j.segment_id === seg3)
    assert.equal(retried.status, 'retry')
    assert.equal(retried.attempts, 0)
    assert.match(retried.last_error, /auto_retry/)
    assert.equal(untouched.status, 'failed')
    assert.equal(untouched.attempts, 5)
  } finally {
    await db.close()
  }
})
