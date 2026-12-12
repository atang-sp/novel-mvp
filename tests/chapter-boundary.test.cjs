const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const loadTS = require('./load-ts.cjs')
const { appendChapterProse, nextChapterHeadings, partitionChapter, splitContinuationState } = loadTS('src/lib/chapter-boundary.ts')

test('detects standalone next-chapter headings and keeps exact original offsets', () => {
  const prose = '第二章讲到了远处的灯。\r\n“第二章”是书签上的字。\r\n```\r\n第二章 潮声\r\n```\r\n## **第 ２ 章：潮汐**\r\n她走了。'
  const headings = nextChapterHeadings(prose, 1)
  assert.deepEqual(headings.map(({ start, end }) => prose.slice(start, end)), ['## **第 ２ 章：潮汐**\r\n'])
  assert.equal(nextChapterHeadings('### Chapter 12 — The crossing\n', 11).length, 1)
  assert.equal(nextChapterHeadings('## 第二章潮汐', 1).length, 1)
  assert.equal(nextChapterHeadings('## Chapter 2.1', 1).length, 0)
  assert.equal(nextChapterHeadings('第二〇二四章 灯塔', 2023).length, 1)
  assert.equal(nextChapterHeadings('第十一話　霧\n', 10).length, 1)
  assert.equal(nextChapterHeadings('第十二章 重逢', 10).length, 0)
  assert.equal(appendChapterProse('敲门声响了。', '第二章 潮汐\n她走了。', 1), '敲门声响了。\n\n第二章 潮汐\n她走了。')
  assert.equal(appendChapterProse('她说', '：“开门。”', 1), '她说：“开门。”')
})

test('splitting at a heading preserves both bodies and projects author instructions onto each chapter', () => {
  const first = '她推开灯塔的大门，沿着石阶向下。'
  const next = '雾笼罩了港口，守夜人举起了灯。'
  const prefix = first + '\r\n\r\n'
  const heading = '第二章 潮汐\r\n\r\n'
  const content = prefix + heading + next
  const firstRequest = randomUUID()
  const crossing = randomUUID()
  const moved = randomUUID()
  const from = randomUUID()
  const unlocated = randomUUID()
  const requestIds = [firstRequest, crossing, moved, unlocated]
  const ranges = {
    [crossing]: { start: 5, end: content.length },
    [moved]: { start: prefix.length, end: content.length },
    [unlocated]: null,
  }
  const split = partitionChapter(content, 1, prefix.length, requestIds, { ranges, splitFromChapterId: from })
  assert.equal(split.first, first)
  assert.equal(split.next, next)
  assert.equal(split.removedHeading, true)
  assert.equal(split.nextStart, prefix.length + heading.length)
  assert.deepEqual(split.requestIds, [firstRequest, crossing, unlocated])
  assert.deepEqual(split.state, {
    splitFromChapterId: from, ranges: { [crossing]: { start: 5, end: first.length }, [unlocated]: null },
  })
  const carried = splitContinuationState([
    { key: crossing, kind: 'continuation', text: '写出灯光', range: ranges[crossing] },
    { key: moved, kind: 'continuation', text: '采用慢节奏', range: ranges[moved] },
    { key: unlocated, kind: 'continuation', text: '原来的要求', range: null },
    { key: 'chapter', kind: 'chapter', text: '第 1 章要求', range: 'chapter' },
  ], split.nextStart, content.length)
  assert.deepEqual(carried.revisions, [
    { id: crossing, text: '写出灯光', range: { start: 0, end: next.length } },
    { id: moved, text: '采用慢节奏', range: { start: 0, end: next.length } },
    { id: unlocated, text: '原来的要求', range: null },
  ])

  const manual = partitionChapter(prefix + next, 1, prefix.length, [], {})
  assert.equal(manual.first, first)
  assert.equal(manual.next, next)
  assert.equal(manual.removedHeading, false)
  assert.equal(partitionChapter(prefix + next, 1, prefix.length + 2, [], {}), null)
  assert.equal(partitionChapter(prefix + heading, 1, prefix.length, [], {}), null)
})

test('a numbered continuation starts a separate paragraph after completed prose', () => {
  const existing = '1、来信\n\n2、启程\n\n3、抵达\n\n她推开了门。'
  const addition = '4、重逢\n\n屋里的人站了起来。'
  assert.equal(appendChapterProse(existing, addition, 1), existing + '\n\n' + addition)
  assert.equal(appendChapterProse(existing, '\n\n' + addition, 1), existing + '\n\n' + addition)
})
