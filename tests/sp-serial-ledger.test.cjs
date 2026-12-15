const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const {
  SerialStateSchema,
  SerialDeltaSchema,
  initialSerialState,
  applySerialDelta,
  canonicalizeSerialDelta,
  discardUnsupportedDelta,
  mergeSerialState,
  normalizeSerialDeltaShape,
} = loadTS('src/lib/serial-continuity.ts')
const { redactLogDetails } = loadTS('src/lib/error-classify.ts')

const plans = Array.from({ length: 5 }, (_, index) => ({
  chapter: index + 1,
  objective: `目标${index + 1}`,
  beats: [`事件${index + 1}`],
  requiredPayoffs: [],
}))

const baseState = () => initialSerialState('third', '林晚', '建立管教秩序并完成阶段考核', plans)
const ev = (chapter, quote) => ({ chapter, quote })

test('legacy serial_state without punishment ledger fields parses cleanly with defaults', () => {
  const legacyRaw = {
    version: 1,
    pov: 'first',
    protagonist: '林晚',
    characters: [],
    facts: [{ key: 'k1', value: 'v1', evidence: { chapter: 1, quote: '原文引证' } }],
    timeline: [],
    promises: [],
    unresolved: [],
    chapterPlans: plans,
    localArc: { goal: '完成考核', dueChapter: 5 },
    lastReviewedChapter: 1,
  }
  const parsed = SerialStateSchema.parse(legacyRaw)
  assert.deepEqual(parsed.disciplineLog, [])
  assert.deepEqual(parsed.injuries, [])
  assert.deepEqual(parsed.houseRules, [])
  assert.deepEqual(parsed.pendingPunishments, [])
  assert.deepEqual(parsed.relationships, [])

  const deltaParsed = SerialDeltaSchema.parse({})
  assert.deepEqual(deltaParsed.disciplineLog, [])
  assert.deepEqual(deltaParsed.injuries, [])
  assert.deepEqual(deltaParsed.houseRules, [])
  assert.deepEqual(deltaParsed.pendingPunishments, [])
  assert.deepEqual(deltaParsed.relationships, [])
})

test('delta merge is idempotent, updates same id in place, and appends houseRule violations', () => {
  const s0 = baseState()
  const c1 = '沈见微立下家规：晚归超过十点半必须挨藤条二十下。林晚违约晚归，被按在书桌前脱了裤子光屁股挨打，藤条抽在红肿的皮肉上，她咬牙忍泪，事后沈见微为她涂药。两人的师徒关系进入高压试探期。'

  const d1 = SerialDeltaSchema.parse({
    disciplineLog: [{
      id: 'disc-1',
      chapter: 1,
      reason: '违约晚归',
      by: '沈见微',
      to: '林晚',
      implement: '藤条',
      position: '趴书桌',
      location: '书房',
      severity: 'medium',
      witnesses: [],
      lectureAngle: '守约底线',
      structure: 'cold-burst',
      aftercare: '涂药',
      evidence: ev(1, '脱了裤子光屁股挨打，藤条抽在红肿的皮肉上'),
    }],
    injuries: [{
      id: 'inj-1',
      who: '林晚',
      area: '屁股',
      severity: '红肿发烫',
      sinceChapter: 1,
      expectedHealChapter: 3,
      evidence: ev(1, '藤条抽在红肿的皮肉上'),
    }],
    houseRules: [{
      id: 'rule-curfew',
      rule: '晚归超过十点半挨藤条二十下',
      setBy: '沈见微',
      violations: [{ chapter: 1, evidence: ev(1, '林晚违约晚归') }],
      escalation: '再犯加倍并罚站',
      evidence: ev(1, '晚归超过十点半必须挨藤条二十下'),
    }],
    pendingPunishments: [{
      id: 'debt-1',
      who: '林晚',
      owedTo: '沈见微',
      description: '抄写家规五十遍',
      amount: '50遍',
      dueTrigger: '本周五前',
      evidence: ev(1, '林晚违约晚归'),
    }],
    relationships: [{
      id: 'rel-shen-lin',
      pair: ['沈见微', '林晚'],
      stage: '高压试探期',
      trust: 4,
      lastShift: ev(1, '两人的师徒关系进入高压试探期'),
    }],
  })

  const s1 = mergeSerialState(s0, applySerialDelta(s0, d1), 1, c1).state
  assert.equal(s1.disciplineLog.length, 1)
  assert.equal(s1.injuries.length, 1)
  assert.equal(s1.houseRules[0].violations.length, 1)

  // Re-applying identical delta on same chapter is idempotent (no duplicate violations/entries).
  const s1Repeat = mergeSerialState(s1, applySerialDelta(s1, d1), 1, c1).state
  assert.equal(s1Repeat.disciplineLog.length, 1)
  assert.equal(s1Repeat.houseRules[0].violations.length, 1)

  // Chapter 2: repeat violation appends to same rule, and relationship updates in place by same id.
  const c2 = '林晚再次晚归，触犯门禁家规。沈见微暂记下这笔账，两人的关系转入紧绷对抗。'
  const d2 = SerialDeltaSchema.parse({
    houseRules: [{
      id: 'rule-curfew',
      rule: '晚归超过十点半挨藤条二十下',
      violations: [{ chapter: 2, evidence: ev(2, '林晚再次晚归，触犯门禁家规') }],
      evidence: ev(1, '晚归超过十点半必须挨藤条二十下'),
    }],
    relationships: [{
      id: 'rel-shen-lin',
      pair: ['沈见微', '林晚'],
      stage: '紧绷对抗',
      trust: 3,
      lastShift: ev(2, '两人的关系转入紧绷对抗'),
    }],
  })
  const cleanD2 = discardUnsupportedDelta(d2, s1, 2, c2)
  const s2 = mergeSerialState(s1, applySerialDelta(s1, cleanD2), 2, c2).state
  assert.equal(s2.houseRules.length, 1)
  assert.equal(s2.houseRules[0].violations.length, 2)
  assert.equal(s2.relationships.length, 1)
  assert.equal(s2.relationships[0].stage, '紧绷对抗')
})

test('healedBy and resolvedBy close entries permanently and unsupported evidence is discarded', () => {
  const s0 = baseState()
  const c1 = '林晚被木尺打伤了左掌心，并欠下二十戒尺。'
  const d1 = SerialDeltaSchema.parse({
    injuries: [{
      id: 'inj-palm',
      who: '林晚',
      area: '左掌心',
      severity: '青紫肿胀',
      sinceChapter: 1,
      evidence: ev(1, '林晚被木尺打伤了左掌心'),
    }],
    pendingPunishments: [{
      id: 'debt-ruler',
      who: '林晚',
      description: '欠下二十戒尺',
      evidence: ev(1, '欠下二十戒尺'),
    }],
  })
  const s1 = mergeSerialState(s0, applySerialDelta(s0, d1), 1, c1).state

  // Chapter 2: fabricated quote must be dropped by discardUnsupportedDelta
  const c2 = '林晚今日安静练字，什么事都没有发生。'
  const fakeDelta = SerialDeltaSchema.parse({
    disciplineLog: [{
      id: 'disc-fake',
      chapter: 2,
      reason: '编造的原因',
      by: '沈见微',
      to: '林晚',
      severity: 'heavy',
      evidence: ev(2, '这段文字根本不在正文里'),
    }],
    injuries: [{
      id: 'inj-palm',
      who: '林晚',
      area: '左掌心',
      severity: '已痊愈',
      sinceChapter: 1,
      healedBy: ev(2, '假装痊愈的伪造引文'),
      evidence: ev(1, '林晚被木尺打伤了左掌心'),
    }],
  })
  const cleanedFake = discardUnsupportedDelta(canonicalizeSerialDelta(fakeDelta, 2, c2), s1, 2, c2)
  assert.equal(cleanedFake.disciplineLog.length, 0)
  assert.equal(cleanedFake.injuries.length, 0)

  // Chapter 3: verified healing and debt settlement close both entries permanently
  const c3 = '一周后林晚左掌心的淤青彻底散尽，她领完二十戒尺结清旧账。'
  const d3Raw = normalizeSerialDeltaShape({
    injuries: [{
      id: 'inj-palm',
      who: '林晚',
      area: '左掌心',
      severity: '痊愈',
      sinceChapter: 1,
      healedBy: '左掌心的淤青彻底散尽',
      evidence: ev(1, '林晚被木尺打伤了左掌心'),
    }],
    pendingPunishments: [{
      id: 'debt-ruler',
      who: '林晚',
      description: '欠下二十戒尺',
      resolvedBy: '她领完二十戒尺结清旧账',
      evidence: ev(1, '欠下二十戒尺'),
    }],
  }, 3)
  const d3 = discardUnsupportedDelta(SerialDeltaSchema.parse(d3Raw), s1, 3, c3)
  const s3 = mergeSerialState(s1, applySerialDelta(s1, d3), 3, c3).state
  assert.equal(s3.injuries[0].healedBy.chapter, 3)
  assert.equal(s3.pendingPunishments[0].resolvedBy.chapter, 3)

  // Chapter 4: attempting to alter or reopen already-closed entries is blocked/ignored
  const c4 = '旧伤莫名其妙又疼了，旧账还要再算。'
  const reopenAttempt = SerialDeltaSchema.parse({
    injuries: [{
      id: 'inj-palm',
      who: '林晚',
      area: '左掌心',
      severity: '复发',
      sinceChapter: 1,
      healedBy: ev(4, '旧伤莫名其妙又疼了'),
      evidence: ev(1, '林晚被木尺打伤了左掌心'),
    }],
    pendingPunishments: [{
      id: 'debt-ruler',
      who: '林晚',
      description: '欠下二十戒尺',
      resolvedBy: ev(4, '旧账还要再算'),
      evidence: ev(1, '欠下二十戒尺'),
    }],
  })
  const appliedReopen = applySerialDelta(s3, reopenAttempt)
  assert.equal(appliedReopen.injuries[0].healedBy.chapter, 3)
  assert.equal(appliedReopen.pendingPunishments[0].resolvedBy.chapter, 3)

  const proposedReopen = structuredClone(s3)
  proposedReopen.injuries[0].healedBy = ev(4, '旧伤莫名其妙又疼了')
  proposedReopen.pendingPunishments[0].resolvedBy = ev(4, '旧账还要再算')
  const mergedReopen = mergeSerialState(s3, proposedReopen, 4, c4)
  assert.ok(mergedReopen.issues.some(i => i.code === 'INJURY_RESOLUTION_CONFLICT'))
  assert.ok(mergedReopen.issues.some(i => i.code === 'PENDING_PUNISHMENT_RESOLUTION_CONFLICT'))
  assert.equal(mergedReopen.state.injuries[0].healedBy.chapter, 3)
  assert.equal(mergedReopen.state.pendingPunishments[0].resolvedBy.chapter, 3)
})

test('privacy redaction scrubs new punishment ledger keys from error logs', () => {
  const redacted = redactLogDetails({
    disciplineLog: [{ id: 'd1', reason: '脱裤子挨打' }],
    injuries: [{ id: 'i1', area: '屁股' }],
    houseRules: [{ id: 'r1', rule: '家法' }],
    pendingPunishments: [{ id: 'p1', description: '欠账' }],
    relationships: [{ id: 'rel1', stage: '紧张' }],
    nested: { serialState: { version: 1 }, spContinuity: 'secret' },
    safeCode: 'OK',
  })
  assert.deepEqual(redacted, {
    disciplineLog: '[REDACTED]',
    injuries: '[REDACTED]',
    houseRules: '[REDACTED]',
    pendingPunishments: '[REDACTED]',
    relationships: '[REDACTED]',
    nested: { serialState: '[REDACTED]', spContinuity: '[REDACTED]' },
    safeCode: 'OK',
  })
})
