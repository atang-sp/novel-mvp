const { test } = require('node:test')
const assert = require('node:assert/strict')
const { runSpSerialFixture } = require('../scripts/writing/sp-serial-fixture.cjs')

test('12-chapter SP serial E2E fixture retains Ch 1-3 rules, unpaid debt, unhealed injury, and rotates structures without consecutive repeats', () => {
  const result = runSpSerialFixture({ printTable: false })
  assert.equal(result.reportRows.length, 12)
  assert.equal(result.state.lastReviewedChapter, 12)
  assert.equal(result.state.houseRules[0].violations.length, 2)
  assert.equal(result.state.injuries.filter(i => !i.healedBy).length, 1)
  assert.equal(result.state.pendingPunishments.filter(p => !p.resolvedBy).length, 1)
  for (let i = 1; i < result.recommendedStructures.length; i++) {
    assert.notEqual(result.recommendedStructures[i], result.recommendedStructures[i - 1])
  }
  for (const row of result.reportRows) {
    assert.ok(row.withPunctuation > row.withoutPunctuationAndSpaces)
  }
})
