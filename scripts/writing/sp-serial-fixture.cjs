const assert = require('node:assert/strict')
const loadTS = require('../../tests/load-ts.cjs')

const {
  SerialDeltaSchema,
  initialSerialState,
  parseJsonObject,
  normalizeSerialDeltaShape,
  canonicalizeSerialDelta,
  discardUnsupportedDelta,
  applySerialDelta,
  mergeSerialState,
  generateVolumeRollingPlans,
  getCurrentVolume,
  shouldPromptNextVolume,
} = loadTS('src/lib/serial-continuity.ts')
const { writingMemory, formatWritingMemory } = loadTS('src/lib/memory-context.ts')
const { selectNextDisciplineStructure } = loadTS('src/lib/prompts/discipline-structures.ts')
const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')
const { isSpEvaluationEnabled, inspectSpChapterQuality } = loadTS('src/lib/eval-judge.ts')

function countExactChars(text) {
  const withPunctuation = [...text].length
  const withoutPunctuationAndSpaces = [...text.replace(/[\s\p{P}\p{S}]/gu, '')].length
  return { withPunctuation, withoutPunctuationAndSpaces }
}

const ev = (chapter, quote) => ({ chapter, quote })

const CHAPTER_FIXTURES = [
  {
    chapter: 1,
    content: '沈知秋合上项目台账，把一条红线拍在林晚面前：“入组第一条家规：所有异动凭证必须当日签收上报，漏报一次按三十藤条记过。”林晚指尖一紧，垂首应下规矩。当晚值班室灯光惨白，她盯着抽屉里被锁住的旧单据，意识到这场试炼才刚拉开序幕。',
    delta: {
      houseRules: [{
        id: 'rule-late-report',
        rule: '所有异动凭证必须当日签收上报，漏报一次记三十藤条',
        setBy: '沈知秋',
        violations: [],
        escalation: '累犯加倍并公开在例会后留堂执行',
        evidence: ev(1, '所有异动凭证必须当日签收上报，漏报一次按三十藤条记过'),
      }],
      relationships: [{
        id: 'rel-shen-lin',
        pair: ['沈知秋', '林晚'],
        stage: '立规试探期',
        trust: 5,
        lastShift: ev(1, '林晚指尖一紧，垂首应下规矩'),
      }],
    },
  },
  {
    chapter: 2,
    content: '清晨起雾，林晚独自核对三号库房的出库单，发现副主管王岚昨晚私自改过一栏数字。她犹豫着要不要立刻上报，想起王岚曾替自己垫过医药费，终究把单据压进了文件夹夹层。',
    delta: {
      facts: [{ key: 'ch2-withheld', value: '林晚压下了王岚篡改出库单的凭证', evidence: ev(2, '终究把单据压进了文件夹夹层') }],
    },
  },
  {
    chapter: 3,
    content: '午后审计抽查直接捅破了夹层里的单据，沈知秋一声不响把门反锁。木尺先落在她左掌心十记，打得皮肉迅速红肿发烫；随后勒令她自己脱了裤子光着屁股趴到紫檀桌沿上，藤条才落下八下，门外忽然传来急促敲门声。沈知秋收住手冷声道：“剩下十二下先记账，等复盘会结束再清算。”',
    delta: {
      disciplineLog: [{
        id: 'disc-ch3',
        chapter: 3,
        reason: '隐瞒篡改单据，违背当日上报家规',
        by: '沈知秋',
        to: '林晚',
        implement: '藤条',
        position: '趴在紫檀桌沿',
        location: '主办公室',
        severity: 'medium',
        witnesses: [],
        lectureAngle: '包庇私情与制度底线',
        structure: 'interrupted',
        interrupted: true,
        evidence: ev(3, '脱了裤子光着屁股趴到紫檀桌沿上，藤条才落下八下'),
      }],
      injuries: [{
        id: 'inj-ch3-palm',
        who: '林晚',
        area: '左掌心',
        severity: '红肿发烫',
        sinceChapter: 3,
        expectedHealChapter: 5,
        evidence: ev(3, '木尺先落在她左掌心十记，打得皮肉迅速红肿发烫'),
      }],
      houseRules: [{
        id: 'rule-late-report',
        rule: '所有异动凭证必须当日签收上报，漏报一次记三十藤条',
        violations: [{ chapter: 3, evidence: ev(3, '午后审计抽查直接捅破了夹层里的单据') }],
        evidence: ev(1, '所有异动凭证必须当日签收上报，漏报一次按三十藤条记过'),
      }],
      pendingPunishments: [{
        id: 'debt-ch3-twelve',
        who: '林晚',
        owedTo: '沈知秋',
        description: '第三章被打断后暂记的十二下藤条',
        amount: '12下藤条',
        dueTrigger: '复盘会结束后',
        evidence: ev(3, '剩下十二下先记账，等复盘会结束再清算'),
      }],
    },
  },
  {
    chapter: 4,
    content: '晚间林晚握着冰袋敷着红肿的左掌心坐在走廊长椅上整理笔记。沈知秋经过时丢下一管药膏，只说了一句“明天先把王岚的口供补齐”，转身进了档案室。',
    delta: {
      relationships: [{
        id: 'rel-shen-lin',
        pair: ['沈知秋', '林晚'],
        stage: '严厉监管与微弱回温',
        trust: 4,
        lastShift: ev(4, '沈知秋经过时丢下一管药膏'),
      }],
    },
  },
  {
    chapter: 5,
    content: '林晚左掌心的红肿已经彻底消退。复盘会散场后，她按约定独自留在偏厅脱了裤子伏在椅背上，光着屁股把欠下的十二下藤条一记不差地领完。每记落下都逼出冷汗，她咬牙忍泪听完沈知秋针对权责边界的长谈，总算结清第一笔旧账。',
    delta: {
      disciplineLog: [{
        id: 'disc-ch5',
        chapter: 5,
        reason: '复盘会后清偿第三章余账',
        by: '沈知秋',
        to: '林晚',
        implement: '藤条',
        position: '伏在椅背上',
        location: '偏厅',
        severity: 'medium',
        witnesses: [],
        lectureAngle: '权责边界与担当',
        structure: 'deferred-settlement',
        aftercare: '温水递手',
        evidence: ev(5, '光着屁股把欠下的十二下藤条一记不差地领完'),
      }],
      injuries: [{
        id: 'inj-ch3-palm',
        who: '林晚',
        area: '左掌心',
        severity: '已痊愈',
        sinceChapter: 3,
        healedBy: ev(5, '林晚左掌心的红肿已经彻底消退'),
        evidence: ev(3, '木尺先落在她左掌心十记，打得皮肉迅速红肿发烫'),
      }],
      pendingPunishments: [{
        id: 'debt-ch3-twelve',
        who: '林晚',
        description: '第三章被打断后暂记的十二下藤条',
        resolvedBy: ev(5, '光着屁股把欠下的十二下藤条一记不差地领完'),
        evidence: ev(3, '剩下十二下先记账，等复盘会结束再清算'),
      }],
      relationships: [{
        id: 'rel-shen-lin',
        pair: ['沈知秋', '林晚'],
        stage: '契约信任重建期',
        trust: 6,
        lastShift: ev(5, '总算结清第一笔旧账'),
      }],
    },
  },
  {
    chapter: 6,
    content: '第二卷开启，沈知秋一整天对林晚公事公办、冷漠疏离。直到傍晚例会散去，发现林晚擅自签了外包免检条，压了一天的冷暴力骤然翻脸，在档案室直接抽出皮带，勒令她脱了裤子光屁股挨了十五下重抽，皮带抽得她双腿发软。',
    delta: {
      disciplineLog: [{
        id: 'disc-ch6',
        chapter: 6,
        reason: '擅自签发免检条越权',
        by: '沈知秋',
        to: '林晚',
        implement: '皮带',
        position: '抵住铁柜站立',
        location: '档案室',
        severity: 'heavy',
        witnesses: [],
        lectureAngle: '越权签字的代价',
        structure: 'cold-burst',
        evidence: ev(6, '勒令她脱了裤子光屁股挨了十五下重抽'),
      }],
    },
  },
  {
    chapter: 7,
    content: '次日一早林晚主动敲开书房门，自己把裤子脱到膝弯伏在铺着绒垫的长凳上自请受罚，交代了昨天漏看外包商资质附件的原委。沈知秋指尖按在她发颤的脊背上，十记戒尺又沉又稳，专门敲打她侥幸蒙混的心理。',
    delta: {
      disciplineLog: [{
        id: 'disc-ch7',
        chapter: 7,
        reason: '自请交代漏审资质附件',
        by: '沈知秋',
        to: '林晚',
        implement: '戒尺',
        position: '伏在长凳上',
        location: '书房',
        severity: 'medium',
        witnesses: [],
        lectureAngle: '主动坦白与侥幸心理',
        structure: 'self-requested',
        evidence: ev(7, '自己把裤子脱到膝弯伏在铺着绒垫的长凳上自请受罚'),
      }],
    },
  },
  {
    chapter: 8,
    content: '因为外包合同的保密条款出现疑点，沈知秋当夜把木板放在茶几正中，让林晚脱了裤子光着屁股面壁站了整整四十分钟，却一板未落，仅靠冷冽追问逼她理清疑点。结束时记下一笔待查欠账：若三天内查不出内鬼，补领二十记木板。',
    delta: {
      disciplineLog: [{
        id: 'disc-ch8',
        chapter: 8,
        reason: '保密条款疑点盘查',
        by: '沈知秋',
        to: '林晚',
        implement: '木板',
        position: '面壁罚站',
        location: '客厅',
        severity: 'light',
        witnesses: [],
        lectureAngle: '保密与警觉',
        structure: 'lecture-only',
        evidence: ev(8, '让林晚脱了裤子光着屁股面壁站了整整四十分钟，却一板未落'),
      }],
      pendingPunishments: [{
        id: 'debt-ch8-pending',
        who: '林晚',
        owedTo: '沈知秋',
        description: '第八章立下的追查外包内鬼对赌二十记木板',
        amount: '20下木板',
        dueTrigger: '三天排查期满未果时清算',
        evidence: ev(8, '若三天内查不出内鬼，补领二十记木板'),
      }],
    },
  },
  {
    chapter: 9,
    content: '林晚带着查到的半截通话录音赶回公司，却撞见主管周明在走廊。周明反咬她私自拷走密档，沈知秋听信片面汇报，未及追问便让她在值班室脱了裤子按在桌上，戒尺重重打完十二下才看见她口袋里滚出的真实证据。真相反转后，沈知秋盯着她通红的皮肉罕见地沉默良久。',
    delta: {
      disciplineLog: [{
        id: 'disc-ch9',
        chapter: 9,
        reason: '误信周明诬告私拷密档',
        by: '沈知秋',
        to: '林晚',
        implement: '戒尺',
        position: '按在值班室桌面',
        location: '值班室',
        severity: 'heavy',
        witnesses: [],
        lectureAngle: '误判后的静默致歉与补偿博弈',
        structure: 'misjudgment-reversal',
        aftercare: '亲自冰敷并撤换周明权限',
        evidence: ev(9, '真相反转后，沈知秋盯着她通红的皮肉罕见地沉默良久'),
      }],
      relationships: [{
        id: 'rel-shen-lin',
        pair: ['沈知秋', '林晚'],
        stage: '误判反转后的深度拉锯',
        trust: 5,
        lastShift: ev(9, '沈知秋盯着她通红的皮肉罕见地沉默良久'),
      }],
    },
  },
  {
    chapter: 10,
    content: '周明被停职移交审计，林晚却在交接当晚再次违反第一条家规——没有当日上报发现的一份备用密钥，导致外围警报误响。沈知秋彻底动怒，不再多说一句话，直接勒令她在会议室当着两位契约见证人的面脱了裤子趴在沙发扶手上，光屁股结结实实挨了二十五下藤条，臀部肿起深紫棱痕、行走困难，事后才逐句严厉问责。',
    delta: {
      disciplineLog: [{
        id: 'disc-ch10',
        chapter: 10,
        reason: '再次漏报备用密钥，累犯第一条家规',
        by: '沈知秋',
        to: '林晚',
        implement: '藤条',
        position: '趴在沙发扶手',
        location: '会议室',
        severity: 'severe',
        witnesses: ['顾衡', '许清'],
        lectureAngle: '累犯加重与当众立威',
        structure: 'public-execution',
        evidence: ev(10, '光屁股结结实实挨了二十五下藤条，臀部肿起深紫棱痕'),
      }],
      injuries: [{
        id: 'inj-ch10-butt',
        who: '林晚',
        area: '屁股与大腿后侧',
        severity: '深紫肿胀，行走坐卧均受牵扯',
        sinceChapter: 10,
        expectedHealChapter: 14,
        evidence: ev(10, '臀部肿起深紫棱痕、行走困难'),
      }],
      houseRules: [{
        id: 'rule-late-report',
        rule: '所有异动凭证必须当日签收上报，漏报一次记三十藤条',
        violations: [{ chapter: 10, evidence: ev(10, '再次违反第一条家规——没有当日上报发现的一份备用密钥') }],
        evidence: ev(1, '所有异动凭证必须当日签收上报，漏报一次按三十藤条记过'),
      }],
    },
  },
  {
    chapter: 11,
    content: '第11章白天全是带伤收尾与证据核对的文戏：林晚因为屁股上的深紫肿痕还没消，在办公室全程只能扶着高脚桌站立汇报，两人没有动手责罚，只是就三天对赌期限和后续审计方案达成暂缓协议。',
    delta: {
      facts: [{ key: 'ch11-stand-briefing', value: '林晚因第10章重伤未愈全程站立汇报', evidence: ev(11, '在办公室全程只能扶着高脚桌站立汇报') }],
    },
  },
  {
    chapter: 12,
    content: '第12章决战前夜，林晚忍着屁股上还没消退的伤痛站在窗边核对最后一份账单，手里还攥着三天期满的赌约凭证，一边戒备门外脚步一边等待最终清算。',
    delta: {
      facts: [{ key: 'ch12-eve', value: '林晚带伤持赌约凭证等待最终清算', evidence: ev(12, '忍着屁股上还没消退的伤痛站在窗边核对最后一份账单') }],
    },
  },
]

function runSpSerialFixture({ printTable = false } = {}) {
  const volumes = [
    {
      index: 1,
      title: '第一卷：立规与首次清算',
      chapterRange: [1, 5],
      goal: '确立门规并完成第一笔旧账清算',
      relationshipStage: '立规试探到契约重建',
      climax: '第5章领完余账确立边界',
      punishmentIntensity: 'medium',
    },
    {
      index: 2,
      title: '第二卷：内鬼追查与累犯重压',
      chapterRange: [6, 12],
      goal: '揪出外包内鬼并在重伤与赌约中达成最终清算',
      relationshipStage: '高压拉锯走向平等坦诚',
      climax: '第12章清算赌约与累犯账本',
      punishmentIntensity: 'high',
    },
  ]

  const vol1Plans = generateVolumeRollingPlans(volumes[0], 1, 5, [])
  const vol2Plans = generateVolumeRollingPlans(volumes[1], 6, 7, vol1Plans)
  let state = initialSerialState('third', '林晚', '查清账目漏洞并守住契约边界', [...vol1Plans, ...vol2Plans], {
    dueChapter: 12,
    bookArc: { endState: '真相落定，双方从单向管教走入互相托底', coreConflict: '瞒报与严格规训之间的信任裂缝' },
    volumes,
  })

  const recommendedStructures = []
  const reportRows = []
  let ch12PromptContext = ''
  let ch12SystemPrompt = ''

  let prevSuggestedId
  for (const fixture of CHAPTER_FIXTURES) {
    const ch = fixture.chapter
    const suggested = selectNextDisciplineStructure(state.disciplineLog, ch, prevSuggestedId)
    prevSuggestedId = suggested.id
    recommendedStructures.push(suggested.id)
    if (recommendedStructures.length >= 2) {
      const prev = recommendedStructures[recommendedStructures.length - 2]
      assert.notEqual(suggested.id, prev, `Consecutive chapter ${ch} repeated structure ${prev}`)
    }
    const lastActualStructure = [...state.disciplineLog].sort((a, b) => a.chapter - b.chapter).at(-1)?.structure
    if (lastActualStructure) {
      assert.notEqual(suggested.id, lastActualStructure, `Chapter ${ch} suggested last actual structure ${lastActualStructure}`)
    }

    if (ch === 12) {
      const memory = writingMemory(state, 12, '林晚 沈知秋 家规 欠账 伤势')
      ch12PromptContext = formatWritingMemory(memory, 'zh', { sequence: 12 })
      ch12SystemPrompt = getPromptProvider('zh').getSystemPrompt({
        suppressDefaultTrope: false,
        recentDisciplineLog: state.disciplineLog,
        sequence: 12,
      })
    }

    const rawDelta = JSON.stringify(fixture.delta)
    const parsedDelta = SerialDeltaSchema.parse(normalizeSerialDeltaShape(parseJsonObject(rawDelta), ch))
    const canonical = canonicalizeSerialDelta(parsedDelta, ch, fixture.content)
    const cleaned = discardUnsupportedDelta(canonical, state, ch, fixture.content)
    const merged = mergeSerialState(state, applySerialDelta(state, cleaned), ch, fixture.content)
    state = merged.state

    const counts = countExactChars(fixture.content)
    const activeInjuries = state.injuries.filter(i => !i.healedBy).length
    const activeDebts = state.pendingPunishments.filter(p => !p.resolvedBy).length
    const activeRules = state.houseRules.length
    reportRows.push({
      chapter: ch,
      volume: getCurrentVolume(state, ch)?.index ?? '-',
      suggestedStructure: suggested.id,
      actualStructure: fixture.delta.disciplineLog?.[0]?.structure ?? 'none',
      withPunctuation: counts.withPunctuation,
      withoutPunctuationAndSpaces: counts.withoutPunctuationAndSpaces,
      activeRules,
      activeInjuries,
      activeDebts,
    })
  }

  // Assert Chapter 12 prompt contains Ch 1-3 house rule (repeat offense!), unsettled debt, and unhealed Ch 10 injury
  assert.match(ch12PromptContext, /所有异动凭证必须当日签收上报/)
  assert.match(ch12PromptContext, /已违规 2 次；累犯，应体现加重/)
  assert.match(ch12PromptContext, /第八章立下的追查外包内鬼对赌二十记木板/)
  assert.match(ch12PromptContext, /屁股与大腿后侧/)
  assert.doesNotMatch(ch12PromptContext, /左掌心/, 'Healed Ch 3 palm injury must no longer appear as active unhealed')
  assert.match(ch12PromptContext, /\[近期惩罚摘要与本章避重建议/)
  assert.match(ch12SystemPrompt, /本章建议惩戒结构/)

  // Verify volume completion detection at Ch 12 & SP eval gate
  assert.equal(shouldPromptNextVolume(state, 12), true)
  assert.equal(isSpEvaluationEnabled({ disciplineLog: state.disciplineLog }), true)
  assert.deepEqual(inspectSpChapterQuality(CHAPTER_FIXTURES[11].content, state, 12), [])

  if (printTable) {
    console.log('| 章 | 卷 | 建议结构 | 本章实际结构 | 含标点字数 | 不含标点空格字数 | 生效家规 | 未愈伤势 | 未结欠账 |')
    console.log('|---:|---:|---|---|---:|---:|---:|---:|---:|')
    for (const r of reportRows) {
      console.log(`| ${r.chapter} | ${r.volume} | ${r.suggestedStructure} | ${r.actualStructure} | ${r.withPunctuation} | ${r.withoutPunctuationAndSpaces} | ${r.activeRules} | ${r.activeInjuries} | ${r.activeDebts} |`)
    }
  }

  return { state, reportRows, ch12PromptContext, ch12SystemPrompt, recommendedStructures }
}

if (require.main === module) {
  runSpSerialFixture({ printTable: true })
}

module.exports = { runSpSerialFixture, countExactChars }
