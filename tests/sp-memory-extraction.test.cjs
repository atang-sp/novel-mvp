const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const {
  SerialDeltaSchema,
  initialSerialState,
  serialPromptState,
  serialExtractionPrompt,
  parseJsonObject,
  normalizeSerialDeltaShape,
  canonicalizeSerialDelta,
  discardUnsupportedDelta,
  applySerialDelta,
  mergeSerialState,
} = loadTS('src/lib/serial-continuity.ts')

const plans = Array.from({ length: 5 }, (_, index) => ({
  chapter: index + 1,
  objective: `目标${index + 1}`,
  beats: [`事件${index + 1}`],
  requiredPayoffs: [],
}))

const runExtractionPipeline = (priorState, chapter, content, rawModelJson) => {
  const parsed = SerialDeltaSchema.parse(normalizeSerialDeltaShape(parseJsonObject(rawModelJson), chapter))
  const canonical = canonicalizeSerialDelta(parsed, chapter, content)
  const cleaned = discardUnsupportedDelta(canonical, priorState, chapter, content)
  const proposed = applySerialDelta(priorState, cleaned)
  return mergeSerialState(priorState, proposed, chapter, content)
}

test('serialExtractionPrompt exposes punishment ledger schema and preserves prompt budget', () => {
  const state = initialSerialState('third', '林晚', '建立规矩并度过考核', plans)
  const prompt = serialExtractionPrompt(state, 1, '沈知秋合上账本，指着墙角的藤条。', false)
  assert.match(prompt, /disciplineLog/)
  assert.match(prompt, /injuries/)
  assert.match(prompt, /houseRules/)
  assert.match(prompt, /pendingPunishments/)
  assert.match(prompt, /relationships/)
  assert.match(prompt, /严禁编造|严禁猜测/)
  assert.ok(JSON.stringify(serialPromptState(state, 1)).length <= 12000)
})

test('SP chapter fixtures extract deferred punishment, repeat houseRule violation, injury healing, and drop ungrounded quotes', () => {
  const s0 = initialSerialState('third', '林晚', '处理违约风波并重塑信任', plans)

  // Chapter 1: establish house rule + first violation + deferred punishment + physical injury
  const ch1 = [
    '沈知秋把戒尺搁在紫檀书案上，声音冷得像冰：“从今天起立下规矩，项目数据必须当日复核，错漏一次记二十下，绝不姑息。”',
    '林晚低着头承认昨晚漏核了两张凭证。沈知秋脸色沉下来，勒令她脱了裤子伏在书案沿上，光着屁股挨了十下木尺，打完左臀已经肿起一道深红的棱子。',
    '剩下十下因为门外突然响起敲门声被迫中止，沈知秋低声交代：“剩下的十下先记在账上，周末复盘时一并清算。”',
  ].join('\n')

  const modelOut1 = JSON.stringify({
    disciplineLog: [{
      id: 'disc-ch1',
      chapter: 1,
      reason: '漏核项目凭证',
      by: '沈知秋',
      to: '林晚',
      implement: '木尺',
      position: '伏在书案沿',
      location: '书房',
      severity: 'medium',
      witnesses: [],
      lectureAngle: '数据零容错',
      structure: 'interrupted',
      evidence: { chapter: 1, quote: '光着屁股挨了十下木尺，打完左臀已经肿起一道深红的棱子' },
    }],
    injuries: [{
      id: 'inj-ch1-butt',
      who: '林晚',
      area: '左臀',
      severity: '肿起深红棱子',
      sinceChapter: 1,
      expectedHealChapter: 3,
      evidence: { chapter: 1, quote: '打完左臀已经肿起一道深红的棱子' },
    }],
    houseRules: [{
      id: 'rule-daily-audit',
      rule: '项目数据必须当日复核，错漏一次记二十下',
      setBy: '沈知秋',
      violations: [{ chapter: 1, evidence: { chapter: 1, quote: '林晚低着头承认昨晚漏核了两张凭证' } }],
      escalation: '累犯加倍',
      evidence: { chapter: 1, quote: '项目数据必须当日复核，错漏一次记二十下，绝不姑息。' },
    }],
    pendingPunishments: [{
      id: 'debt-ch1-ten',
      who: '林晚',
      owedTo: '沈知秋',
      description: '漏核凭证未打完的十下木尺',
      amount: '10下木尺',
      dueTrigger: '周末复盘',
      evidence: { chapter: 1, quote: '剩下的十下先记在账上，周末复盘时一并清算。' },
    }],
    relationships: [{
      id: 'rel-shen-lin',
      pair: ['沈知秋', '林晚'],
      stage: '冷峻问责与暂留余地',
      trust: 4,
      lastShift: { chapter: 1, quote: '剩下的十下先记在账上，周末复盘时一并清算。' },
    }],
  })

  const r1 = runExtractionPipeline(s0, 1, ch1, modelOut1)
  assert.equal(r1.state.disciplineLog.length, 1)
  assert.equal(r1.state.injuries.length, 1)
  assert.equal(r1.state.houseRules.length, 1)
  assert.equal(r1.state.houseRules[0].violations.length, 1)
  assert.equal(r1.state.pendingPunishments.length, 1)

  // Prompt state for ch2 now exposes the active injury, house rule, debt, and recent discipline
  const prompt2 = serialExtractionPrompt(r1.state, 2, '测试正文')
  assert.match(prompt2, /inj-ch1-butt/)
  assert.match(prompt2, /rule-daily-audit/)
  assert.match(prompt2, /debt-ch1-ten/)

  // Chapter 2: repeat offense + injury heals + fabricated entry that must be dropped
  const ch2 = [
    '两天后林晚左臀的红肿终于完全退去，坐下时已不再刺痛。',
    '可下午抽查时，她竟然又一次漏核了附表，犯了同一条家规。沈知秋冷笑一声，先把周末该清的十下旧账按在椅子上补完，藤条破空抽下，随后改写信任边界：两人进入严厉监管期。',
  ].join('\n')

  const modelOut2 = JSON.stringify({
    disciplineLog: [
      {
        id: 'disc-ch2',
        chapter: 2,
        reason: '清偿旧账并记录再犯',
        by: '沈知秋',
        to: '林晚',
        implement: '藤条',
        position: '按在椅子上',
        location: '办公室',
        severity: 'heavy',
        structure: 'deferred-settlement',
        evidence: { chapter: 2, quote: '先把周末该清的十下旧账按在椅子上补完，藤条破空抽下' },
      },
      {
        id: 'disc-fabricated',
        chapter: 2,
        reason: '凭空捏造的场景',
        by: '沈知秋',
        to: '林晚',
        severity: 'severe',
        evidence: { chapter: 2, quote: '这段引号内容在正文里根本不存在' },
      },
    ],
    injuries: [{
      id: 'inj-ch1-butt',
      who: '林晚',
      area: '左臀',
      severity: '已消退',
      sinceChapter: 1,
      healedBy: '林晚左臀的红肿终于完全退去',
      evidence: { chapter: 1, quote: '打完左臀已经肿起一道深红的棱子' },
    }],
    houseRules: [{
      id: 'rule-daily-audit',
      rule: '项目数据必须当日复核，错漏一次记二十下',
      violations: [{ chapter: 2, evidence: { chapter: 2, quote: '她竟然又一次漏核了附表，犯了同一条家规' } }],
      evidence: { chapter: 1, quote: '项目数据必须当日复核，错漏一次记二十下，绝不姑息。' },
    }],
    pendingPunishments: [{
      id: 'debt-ch1-ten',
      who: '林晚',
      description: '漏核凭证未打完的十下木尺',
      resolvedBy: '先把周末该清的十下旧账按在椅子上补完',
      evidence: { chapter: 1, quote: '剩下的十下先记在账上，周末复盘时一并清算。' },
    }],
    relationships: [{
      id: 'rel-shen-lin',
      pair: ['沈知秋', '林晚'],
      stage: '严厉监管期',
      trust: 2,
      lastShift: { chapter: 2, quote: '两人进入严厉监管期' },
    }],
  })

  const r2 = runExtractionPipeline(r1.state, 2, ch2, modelOut2)
  assert.equal(r2.state.disciplineLog.length, 2, 'fabricated discipline entry must be discarded')
  assert.ok(!r2.state.disciplineLog.some(d => d.id === 'disc-fabricated'))
  assert.equal(r2.state.injuries[0].healedBy.chapter, 2)
  assert.equal(r2.state.houseRules[0].violations.length, 2, 'repeat violation appended to existing rule')
  assert.equal(r2.state.pendingPunishments[0].resolvedBy.chapter, 2)
  assert.equal(r2.state.relationships[0].stage, '严厉监管期')
})

test('non-SP chapter fixture yields empty punishment ledger arrays', () => {
  const s0 = initialSerialState('first', '林晚', '核对水文站历史记录', plans)
  const nonSpContent = '清晨六点，我沿着滩涂边的水泥堤坝走过去，把水文仪器的读数抄进牛皮纸本里。潮水退去后，远处的渔船缓缓靠岸。'
  const nonSpJson = JSON.stringify({
    facts: [{ key: 'reading-logged', value: '清晨记录了水文仪器读数', evidence: { chapter: 1, quote: '把水文仪器的读数抄进牛皮纸本里' } }],
    disciplineLog: [],
    injuries: [],
    houseRules: [],
    pendingPunishments: [],
    relationships: [],
  })
  const res = runExtractionPipeline(s0, 1, nonSpContent, nonSpJson)
  assert.equal(res.state.facts.length, 1)
  assert.deepEqual(res.state.disciplineLog, [])
  assert.deepEqual(res.state.injuries, [])
  assert.deepEqual(res.state.houseRules, [])
  assert.deepEqual(res.state.pendingPunishments, [])
  assert.deepEqual(res.state.relationships, [])
})
