const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-ts.cjs')
const { supplementScopedQuotes } = load('src/lib/fact-evidence-supplement.ts')
const { verifyRequirementFindings } = load('src/lib/author-requirements.ts')

function chapter(content, ranges) {
  const requirements = ranges.map(([start, end, quote], i) => ({
    id: String(i),
    quote,
    source: { kind: 'continuation', key: String(start), range: { start, end } },
  }))
  const reported = requirements.map(({ id }) => ({ id, status: 'met', detail: '已完成' }))
  return { version: 'chapter', content, requirements, reported }
}
function check(v, run, protectedQuotes = []) {
  return supplementScopedQuotes(
    v,
    verifyRequirementFindings(v.requirements, v.reported, v.content),
    protectedQuotes,
    run,
  )
}
const answer = (id, evidence, status = 'met') => ({ id, status, evidence, detail: '核对原文' })
test('save can recover a missing citation past 5500', async () => {
  const v = chapter('雨'.repeat(5495) + '他走到码头。', [[0, 5501, '去码头']])
  const rows = await check(v, async () => ({ findings: [answer('0', '他走到码头')] }))
  assert.equal(rows[0].status, 'met')
})

test('seven gaps share all overlapping prose once, including the through-end direction', async () => {
  const content =
    '前'.repeat(6149) +
    '旧表记载，内部调度。她怕担责。只提过照片。'.padEnd(5935, '雨') +
    '旧库已空，所以改道。'.padEnd(5375, '风') +
    '他会被问话。'.padEnd(6739, '云') +
    '她终于拿到凭条。'.padEnd(4303, '雪') +
    '次'.repeat(77)
  const v = chapter(content, [
    [6149, 12084, '辨认旧表'],
    [6149, 12084, '写出顾虑'],
    [6149, 12084, '照片暂不出现'],
    [12084, 28578, '写出她改变主意的原因'],
    [17459, 24198, '写出代价'],
    [24198, 28501, '收束第一章'],
    [24198, 28501, '不要另起章节'],
  ])
  const quotes = ['旧表记载', '她怕担责', '只提过照片', '旧库已空', '他会被问话', '她终于拿到凭条', '她终于拿到凭条']
  let calls = 0
  const rows = await check(v, async (prompt) => {
    calls++
    const { tasks, passages } = JSON.parse(prompt)
    assert.equal(tasks.length, 7)
    assert.equal(passages.join(''), content.slice(6149))
    for (const { id, blocks } of tasks) {
      const { start, end } = v.requirements[id].source.range
      assert.equal(blocks.map((i) => passages[i]).join(''), content.slice(start, end))
    }
    return { findings: tasks.map(({ id }) => answer(id, quotes[id], id === '5' ? 'unverified' : 'met')) }
  })
  assert.equal(calls, 1)
  assert.deepEqual(
    rows.map((row) => row.status),
    ['met', 'met', 'met', 'met', 'met', 'unverified', 'met'],
  )
})

test('save review includes long nested scopes once without changing their text', () => {
  const { saveScopeText } = load('src/lib/fact-evidence-supplement.ts')
  const text = '甲'.repeat(6000) + '乙'.repeat(8000) + '丙'.repeat(1000)
  const ranges = [
    { start: 0, end: 15000 },
    { start: 6000, end: 14000 },
  ]
  const data = saveScopeText(ranges, text)
  assert.equal(data.passages.join(''), text)
  for (const { start, end } of ranges) {
    assert.equal(data.scopes[start + ':' + end].map((i) => data.passages[i]).join(''), text.slice(start, end))
  }
})

for (const size of [5500, 5501, 24000, 24001]) {
  test('whole scope budget ' + size, async () => {
    const v = chapter('照片落在地上。'.padEnd(size, '风'), [[0, size, '照片暂不出现']])
    let calls = 0
    const [row] = await check(v, async () => {
      calls++
      return { findings: [answer('0', '照片落在地上', 'unmet')] }
    })
    assert.equal(calls, size <= 24000 ? 1 : 0)
    assert.equal(row.status, size <= 24000 ? 'unmet' : 'unverified')
  })
}
test('no second opinion on overrides, protected directions, duplicates, uncertainty or violations', async () => {
  const v = chapter(
    '她打开相册。',
    Array.from({ length: 6 }, (_, i) => [0, 6, '指令' + i]),
  )
  v.reported[0].overrideId = '1'
  v.reported.push({ ...v.reported[1] })
  v.reported[2].status = 'unverified'
  v.reported[3] = answer('3', '她打开相册', 'unmet')
  v.reported[4] = answer('4', '她打开相册')
  const rows = await check(v, () => assert.fail(), ['指令5'])
  assert.deepEqual(
    rows.map((x) => x.status),
    ['unverified', 'unverified', 'unverified', 'unmet', 'met', 'unverified'],
  )
})
test('missing, short, out-of-range and duplicate citations stay unresolved', async () => {
  const v = chapter(
    '他打开箱子。她关上门。',
    Array.from({ length: 5 }, (_, i) => [6, 11, '指令' + i]),
  )
  v.reported[0].evidence = '他打开箱子'
  v.reported[1].evidence = '门。'
  v.reported[2].evidence = '不存在的原文'
  const rows = await check(v, async () => ({
    findings: [
      answer('0', '他打开箱子'),
      answer('1', '上门'),
      answer('2', undefined),
      answer('3', '她关上门'),
      answer('3', '不存在'),
      answer('4', '没有这句'),
    ],
  }))
  assert(rows.every((x) => x.status === 'unverified'))
})
test('task cap leaves excess directions pending but reserves room for later scopes', async () => {
  const v = chapter('她推开门。他在门口。', [
    ...Array.from({ length: 15 }, (_, i) => [0, 5, '开门' + i]),
    [5, 10, '写他出现'],
  ])
  const rows = await check(v, async (prompt) => {
    const { tasks } = JSON.parse(prompt)
    return { findings: tasks.map(({ id }) => answer(id, id === '15' ? '他在门口' : '她推开门')) }
  })
  assert.equal(rows.at(-1).status, 'met')
  assert.equal(rows.filter((x) => x.status === 'met').length, 12)
})

test('a bad citation value does not discard independent verified rows', async () => {
  const v = chapter('她转身离开。', [
    [0, 6, '离开'],
    [0, 6, '转身'],
  ])
  v.reported[0].evidence = null
  const rows = await check(v, async () => ({ findings: [answer('0', null), answer('1', '她转身离开')] }))
  assert.deepEqual(
    rows.map((x) => x.status),
    ['unverified', 'met'],
  )
})

test('an edited breakpoint excludes the earlier event and retains the whole redirected scope', async () => {
  const { relocateInstructionState } = load('src/lib/chapter-instructions.ts')
  const key = '11111111-1111-4111-8111-111111111111'
  const before = '她计划去西门。后来改去东站。'
  const after = '📌' + before
  const state = relocateInstructionState(
    { ranges: { [key]: { start: 7, end: before.length } }, continuationThroughEnd: [key] },
    before,
    after,
    { start: 0, end: 0, replacementLength: 2 },
  )
  const { start, end } = state.ranges[key]
  const v = chapter(after, [[start, end, '改去东站']])
  const [row] = await check(v, async (prompt) => {
    assert.equal(JSON.parse(prompt).passages.join(''), '后来改去东站。')
    return { findings: [answer('0', '改去东站')] }
  })
  assert.equal(row.status, 'met')
})
