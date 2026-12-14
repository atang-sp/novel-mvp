const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createHarness, createSandbox, draftId, storyId } = require('../scripts/writing/sandbox.cjs')
const { modelResponse } = require('../scripts/writing/browser-fixture.cjs')
const { ids } = require('../scripts/writing/calibration-input.cjs')

const directions = ['照片暂不出现', '写出顾虑', '核对班次', '写出改道的原因', '写出代价', '收束本章', '不要另起章节']
const proof = [
  '她只听说有张照片',
  '她怕担责',
  '核对了班次',
  '桥塌了，必须改道',
  '扣掉半天工资',
  '列车驶出站台',
  '她收起车票',
]
const prefix = '她在西站见过一张照片。'.padEnd(6149, '雨')
const text =
  prefix +
  '她只听说有张照片。她怕担责，但还是核对了班次。'.padEnd(5935, '风') +
  '桥塌了，必须改道。'.padEnd(5375, '云') +
  '因此她要被扣掉半天工资。'.padEnd(6739, '雪') +
  '她收起车票。'.padEnd(4296, '灯') +
  '列车驶出站台。' +
  '夜'.repeat(76) +
  '。'
const requestIds = ids.slice(0, 5)
const ranges = {
  [ids[1]]: { start: 6149, end: 12084 },
  [ids[2]]: { start: 12084, end: 28578 },
  [ids[3]]: { start: 17459, end: 24198 },
  [ids[4]]: { start: 24198, end: 28501 },
}
const instructionState = { ranges, continuationThroughEnd: [ids[2]] }
const input = {
  storyId,
  draftId,
  sequence: 1,
  purpose: 'save',
  locale: 'zh',
  text,
  promptRequestIds: requestIds,
  instructionState,
}
let db
const oldKey = process.env.OPENCODE_GO_API_KEY
before(async () => {
  process.env.OPENCODE_GO_API_KEY = 'local-test'
  db = await createWritingDb()
})
after(async () => {
  if (oldKey === undefined) delete process.env.OPENCODE_GO_API_KEY
  else process.env.OPENCODE_GO_API_KEY = oldKey
  await db?.db.close()
})

async function setup(mode) {
  const clauses = ['', directions.slice(0, 3).join('。'), directions[3], directions[4], directions.slice(5).join('。')]
  if (mode === 'conflict') clauses[1] += '。照片必须立即出现'
  const snapshots = requestIds.map((id, i) => ({
    request_id: id,
    draft_id: draftId,
    sequence: 1,
    mode: i ? 'continuation' : 'chapter',
    author_instruction: '',
    chapter_instruction: '',
    supplemental_instruction: clauses[i],
    is_default: false,
    history_incomplete: false,
    scope_start: ranges[id]?.start ?? 0,
  }))
  const { story } = createSandbox({ premise: '一段旅程', settings: { creationMode: 'advanced', storyLength: 'short' } })
  await db.seed(story, snapshots)
  const content =
    mode === 'violation'
      ? text.replace('她只听说有张照片', '她拿出了那张照片').replace('灯灯灯灯灯灯', '第二章 新程')
      : text
  const cloudRevision = await db.writeDraft({ ...input, text: content })
  const captures = []
  const controller = new AbortController()
  const run = createHarness(async (_, init, { body, step }) => {
    const prompt = body.messages.find((m) => m.role === 'user').content
    let payload
    if (step === 'quote-supplement') {
      const { tasks, passages } = JSON.parse(prompt)
      assert.equal(passages.join(''), content.slice(prefix.length))
      if (mode === 'cancel') controller.abort()
      if (mode === 'timeout') throw new DOMException('Deadline exceeded', 'TimeoutError')
      payload = {
        findings: tasks.map(({ id, direction }) => {
          const i = directions.indexOf(direction)
          const violated = mode === 'violation' && (i === 0 || i === 6)
          return {
            id,
            status: violated ? 'unmet' : 'met',
            detail: '核对适用正文',
            evidence: violated
              ? i === 0
                ? '她拿出了那张照片'
                : '第二章 新程'
              : mode === 'unknown'
                ? '她在西站见过一张照片'
                : proof[i],
          }
        }),
      }
    } else if (step === 'extract') {
      payload = {
        sources: JSON.parse(prompt).map(({ version, text }) => ({
          version,
          requirements: directions.filter((q) => text.includes(q)).map((quote) => ({ quote })),
        })),
      }
    } else {
      const items = JSON.parse(prompt.split('[逐条核查清单]\n')[1].split('\n')[0])
      const scopeData = JSON.parse(prompt.split('[适用范围对应的逐字正文]\n')[1].split('\n')[0])
      for (const { start, end } of Object.values(ranges)) {
        assert.equal(
          scopeData.scopes[start + ':' + end].map((i) => scopeData.passages[i]).join(''),
          content.slice(start, end),
        )
      }
      payload = {
        feedback: '已核对',
        paragraphComments: [],
        paragraphScores: [],
        plotEvidence: { quote: proof[3], resolvedPromises: [] },
        unlistedRequirements: [],
        requirementFindings: items.map(({ id, quote }) => ({
          id,
          status: 'met',
          detail: '已核对',
          evidence: mode === 'clean' ? proof[directions.indexOf(quote)] : undefined,
        })),
      }
    }
    if (step === 'review' && mode === 'conflict')
      payload.requirementConflict = {
        first: { sourceKey: ids[1], quote: directions[0] },
        second: { sourceKey: ids[1], quote: '照片必须立即出现' },
        question: '是否展示照片？',
      }
    return modelResponse(body, JSON.stringify(payload), false, init.signal)
  })
  const evaluate = async () =>
    (await run('evaluate', db, { ...input, text: content }, { captures, signal: controller.signal })).json()
  const commit = async (value = content) =>
    run('commit', db, {
      segmentId: draftId,
      sequence: 1,
      content: value,
      prompt: '',
      prompt_request_ids: requestIds,
      instruction_state: instructionState,
      cloudRevision,
    })
  return { evaluate, commit, captures, content }
}

test('repaired review is reusable and its receipt binds the saved draft and generation history', async () => {
  const { evaluate, commit, captures } = await setup('repair')
  const result = await evaluate()
  assert.equal(result.requirementFindings?.length, 7)
  assert.equal(result.saveReviewReady, true)
  assert.deepEqual(captures.map(call => call.step), ['extract', 'review', 'quote-supplement'])
  const calls = captures.length
  assert.equal((await evaluate()).saveReviewReady, true)
  assert.equal(captures.length, calls)
  assert.equal((await commit(text + '改稿')).status, 409)
  assert.equal((await commit()).status, 200)
  const {
    rows: [row],
  } = await db.db.query(
    'select content,review_status,instruction_state,prompt_request_ids from public.story_segments where id=$1',
    [draftId],
  )
  assert.deepEqual(row, {
    content: text,
    review_status: 'passed',
    instruction_state: instructionState,
    prompt_request_ids: requestIds,
  })
})

for (const mode of ['clean', 'violation', 'unknown', 'cancel', 'timeout', 'conflict'])
  test('save review ' + mode, async () => {
    const { evaluate, commit, captures, content } = await setup(mode)
    const result = await evaluate()
    assert.equal(
      captures.filter((c) => c.step === 'quote-supplement').length,
      mode === 'clean' || mode === 'conflict' ? 0 : 1,
    )
    if (mode === 'clean') return assert.equal(result.saveReviewReady, true)
    if (mode === 'conflict') assert(result.requirementConflict)
    if (mode === 'violation') assert.equal(result.requirementFindings.filter((f) => f.status === 'unmet').length, 2)
    if (mode === 'unknown' || mode === 'timeout') assert.equal(result.errorCode, 'REQUIREMENTS_UNVERIFIED')
    assert.notEqual(result.saveReviewReady, true)
    assert.equal((await commit()).status, 409)
    const { rows } = await db.db.query('select content from public.story_drafts where id=$1', [draftId])
    assert.equal(rows[0].content, content)
  })
