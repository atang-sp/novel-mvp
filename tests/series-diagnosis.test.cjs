const { test } = require('node:test')
const assert = require('node:assert/strict')
const { diagnoseSeries } = require('./load-ts.cjs')('src/lib/series-diagnosis.ts')
test('diagnosis identifies exact cross-chapter repetition and evidenced overdue threads without inventing evidence', () => {
  const paragraph = '他仔细核对了这份长长的账本，并一页一页检查了全部的凭据，最后发现账目中存在一个明显的错误。'
  const chapters = [{sequence:1, content:paragraph}, {sequence:2, content:paragraph}]
  const promises = [{description:'查明账目',dueChapter:2,evidence:{chapter:1,quote:'核对了这份长长的账本'}}, {description:'无来源',dueChapter:2,evidence:{chapter:1,quote:'不存在的引文'}}]
  const findings = diagnoseSeries(chapters,promises)
  assert.deepEqual(findings.map(f => f.kind), ['repetition','overdue'])
  assert.deepEqual(findings[0].chapters,[1,2])
  assert.equal(findings[1].evidence,promises[0].evidence.quote)
})
