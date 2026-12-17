const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const loadTS = require('./load-ts.cjs')

const {
  detectCrossChapterProseOverlap,
  detectDisciplineCliches,
  detectExemplarCopy,
} = loadTS('src/lib/prose-dedup.ts')
const { DISCIPLINE_EXEMPLARS } = loadTS('src/lib/prompts/discipline-exemplars.ts')
const { inspectSpChapterQuality } = loadTS('src/lib/eval-judge.ts')
const {
  inspectSpPolishDefects,
  polishSpChapterDraft,
} = loadTS('src/lib/sp-chapter-polish.ts')
const {
  ChapterPlanSchema,
  sanitizeDisciplineSpec,
} = loadTS('src/lib/serial-continuity.ts')

test('detectCrossChapterProseOverlap catches exact and near-duplicate sentences within last 5 chapters', () => {
  const recent = [
    {
      chapter: 2,
      content: '书房里灯光暗得压抑，林晚站在紫檀书桌前一直不敢抬头，指尖把衣角捏出了死褶。\n\n她盯着地面上的阴影，听见墙上挂钟一秒一秒走得沉闷。',
    },
    {
      chapter: 3,
      content: '走廊尽头的窗纱被晚风吹起，沈知秋把一份审计底稿甩在茶几上。',
    },
  ]
  const draft = [
    '偏厅的顶灯亮得刺眼，沈知秋端起凉茶抿了一口，目光始终没有离开桌角。',
    '书房里灯光暗得压抑，林晚站在紫檀书桌前一直不敢抬头，指尖把衣角捏得发白。',
  ].join('\n\n')

  const report = detectCrossChapterProseOverlap(draft, recent)
  assert.equal(report.exceeded, true)
  assert.ok(report.overlappingSentences.length >= 1)
  assert.equal(report.overlappingSentences[0].priorChapter, 2)
  assert.equal(report.overlappingSentences[0].paragraph, 2)
  assert.ok(report.overlappingSentences[0].similarity >= 0.65)
})

test('detectCrossChapterProseOverlap ignores chapters older than the 5-chapter window', () => {
  const oldSentence = '档案室铁柜里的旧账本散落了一地，林晚蹲在冷地板上逐页拾起来。'
  const recent = [
    { chapter: 1, content: oldSentence },
    { chapter: 2, content: '清晨值班室飘着浓茶味，值班员把钥匙交给了轮值组长。' },
    { chapter: 3, content: '午后仓库门口停了两辆货车，搬运工正在核对装箱清单。' },
    { chapter: 4, content: '会议室白板上写满了下季度排期，财务主管提出三项疑问。' },
    { chapter: 5, content: '夜班保安沿着西侧围墙巡逻了一圈，确认门锁已经落栓。' },
    { chapter: 6, content: '码头风浪突然变大，调度室通知所有驳船提前进港避风。' },
  ]
  const draft = `${oldSentence}\n\n随后她把新签发的收据夹进封套，独自走向楼梯间。`
  const report = detectCrossChapterProseOverlap(draft, recent, { windowSize: 5 })
  assert.equal(report.overlappingSentences.length, 0)
  assert.equal(report.overlappingParagraphs.length, 0)
  assert.equal(report.exceeded, false)
})

test('detectCrossChapterProseOverlap catches paragraph-level 5-gram overlap without false positives on fresh prose', () => {
  const sharedPara = '她把外裤和内裤一起拉到膝弯，光着屁股趴在冰凉的紫檀桌沿上，冷风贴在腿根处，手指死死扣住桌边不敢松手，连呼吸都卡在嗓子眼。'
  const recent = [{ chapter: 4, content: sharedPara }]
  const freshDraft = '厨房窗台边摆着一盆刚浇过水的绿萝，沈知秋把两份对照表摊在餐桌上，指着最后一行让林晚自己算出差额。'

  const cleanReport = detectCrossChapterProseOverlap(freshDraft, recent)
  assert.equal(cleanReport.exceeded, false)

  const dupParaDraft = '她把外裤和内裤一起拉到膝弯，光着屁股趴在冰凉的紫檀桌沿上，冷风贴在腿根，手指扣住桌边不敢松开，连呼吸都堵在嗓子眼。'
  const dupReport = detectCrossChapterProseOverlap(dupParaDraft, recent)
  assert.equal(dupReport.exceeded, true)
  assert.ok(dupReport.overlappingParagraphs.length >= 1)
  assert.ok(dupReport.overlappingParagraphs[0].overlapRatio >= 0.28)
})

test('detectDisciplineCliches enforces hard template (1 hit) and soft cliche (2+ hits) thresholds in zh and zh-TW', () => {
  const hardZh = detectDisciplineCliches('沈知秋冷笑一声：“知不知道自己错哪里了？”', 'zh')
  assert.equal(hardZh.hardCount, 1)
  assert.equal(hardZh.exceeded, true)

  const hardTw = detectDisciplineCliches('沈知秋沉下臉：「家規是什麼，自己背一遍。」', 'zh-TW')
  assert.equal(hardTw.hardCount, 1)
  assert.equal(hardTw.exceeded, true)

  const singleSoft = detectDisciplineCliches('第一下木尺落下来，疼痛像潮水一般涌来，她咬着牙撑住桌沿。', 'zh')
  assert.equal(singleSoft.softCount, 1)
  assert.equal(singleSoft.exceeded, false)

  const doubleSoft = detectDisciplineCliches('疼痛像潮水一般涌来，她觉得尊严碎了一地，屋里死一般的寂静。', 'zh')
  assert.ok(doubleSoft.softCount >= 2)
  assert.equal(doubleSoft.exceeded, true)
})

test('cross-chapter overlap and cliches integrate into inspectSpChapterQuality and polishSpChapterDraft local rewrite', async () => {
  const recentChapters = [
    {
      chapter: 3,
      content: '沈知秋反手锁上书房门，把藤条放在文件柜边，冷冷盯着她不敢辩解的背影。',
    },
  ]
  const draft = [
    '沈知秋反手锁上书房门，把藤条放在文件柜边，冷冷盯着她不敢辩解的背影。',
    '她开口问：“知不知道自己错哪里了？”林晚低着头不作声，只觉得疼痛像潮水一般涌来，尊严碎了一地。',
    '随后她脱了裤子光着屁股伏在椅背上，藤条落下时疼得浑身颤抖、冷汗直冒，抽泣着承认了错误。',
  ].join('\n\n')

  const findings = inspectSpChapterQuality(draft, null, 4, {
    expectExecution: true,
    recentChapters,
    locale: 'zh',
  })
  assert.ok(findings.some(f => f.dimension === 'crossChapterRepetition' && f.issue.includes('第3章')))
  assert.ok(findings.some(f => f.dimension === 'lectureFit' && f.issue.includes('套话')))

  const report = inspectSpPolishDefects(draft, null, 4, 'zh', '', true, recentChapters)
  assert.ok(report.semanticDefects.length >= 2)

  let llmCalls = 0
  const polished = await polishSpChapterDraft({
    draftText: draft,
    mode: 'hybrid',
    locale: 'zh',
    sequence: 4,
    recentChapters,
    expectExecution: true,
    getPolishModel: async () => ({ model: {}, provider: 'mock', modelName: 'mock' }),
    generateTextFn: async () => {
      llmCalls++
      return {
        finishReason: 'stop',
        usage: { inputTokens: 100, outputTokens: 80 },
        text: JSON.stringify({
          patches: [
            {
              paragraph: 1,
              old: '沈知秋反手锁上书房门，把藤条放在文件柜边，冷冷盯着她不敢辩解的背影。',
              replacement: '沈知秋关上档案室铁门，直接把涂改过的入库单推到她手边。',
            },
            {
              paragraph: 2,
              old: '她开口问：“知不知道自己错哪里了？”林晚低着头不作声，只觉得疼痛像潮水一般涌来，尊严碎了一地。',
              replacement: '她冷声点出日期对不上的那一栏：“昨天交接时你亲口担保没动过底账。”林晚喉咙发干，视线死死钉在鞋尖上。',
            },
          ],
        }),
      }
    },
  })

  assert.equal(llmCalls, 1)
  assert.equal(polished.changed, true)
  assert.equal(polished.strategy, 'hybrid_patch')
  assert.ok(polished.defectsAfter.defectScore < polished.defectsBefore.defectScore)
  assert.doesNotMatch(polished.text, /知不知道自己错哪里了/)
})

test('Scene card optional fields (location, tone, turningPoint) have i18n parity and backward-compatible schema', () => {
  const allFields = [
    'trigger',
    'implement',
    'exposureAndPosition',
    'intensityArc',
    'lectureAngle',
    'aftermathState',
    'location',
    'tone',
    'turningPoint',
  ]
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const catalog = JSON.parse(fs.readFileSync(`messages/${locale}.json`, 'utf8'))
    for (const key of allFields) {
      assert.equal(typeof catalog.Reader.disciplineSpecFields?.[key], 'string', `${locale}.Reader.disciplineSpecFields.${key} missing`)
      assert.ok(catalog.Reader.disciplineSpecFields[key].trim().length > 0)
    }
    assert.equal(typeof catalog.Reader.disciplineSpecOptionalHint, 'string', `${locale}.Reader.disciplineSpecOptionalHint missing`)
  }

  // Legacy spec without optional fields still parses cleanly
  const legacyPlan = ChapterPlanSchema.parse({
    chapter: 2,
    objective: '对峙与惩戒',
    beats: ['拆穿隐瞒', '戒尺落责'],
    disciplineBeat: 'scene',
    disciplineSpec: {
      trigger: '漏报异常',
      implement: '戒尺',
      exposureAndPosition: '脱了裤子光着屁股趴在桌沿',
      intensityArc: '由轻到重连抽',
      lectureAngle: '点破侥幸',
      aftermathState: '红肿难坐',
    },
  })
  assert.equal(legacyPlan.disciplineSpec.location, undefined)

  // With optional fields populated
  const withExtras = sanitizeDisciplineSpec({
    ...legacyPlan.disciplineSpec,
    location: '档案室',
    tone: '冷处理',
    turningPoint: 'U盘已被远程清空',
  })
  assert.equal(withExtras.location, '档案室')
  assert.equal(withExtras.tone, '冷处理')
  assert.equal(withExtras.turningPoint, 'U盘已被远程清空')

  // Empty string for optional field is rejected when not omitted
  const badResult = ChapterPlanSchema.safeParse({
    ...legacyPlan,
    disciplineSpec: { ...legacyPlan.disciplineSpec, turningPoint: '' },
  })
  assert.equal(badResult.success, false)
})

test('detectExemplarCopy catches >= 12 char verbatim copy from DISCIPLINE_EXEMPLARS.zh and triggers polish rewrite', async () => {
  const sampleExemplar = DISCIPLINE_EXEMPLARS.zh.find(e => e.id === 'zh-calm')
  assert.ok(sampleExemplar)

  const originalDraft = [
    '林晚把出库台账摊在书桌中央，沈知秋慢条斯理地翻过每一张签名页，屋里只剩翻纸声。',
    '确认完漏报的笔数后，她勒令林晚脱了裤子光着屁股趴在书桌沿上，戒尺第一下先轻敲在手背试探，随后才陡然加重。',
  ].join('\n\n')
  const cleanReport = detectExemplarCopy(originalDraft, 'zh')
  assert.equal(cleanReport.exceeded, false)

  const copiedSentence = '我不吼你，也不赶时间，我们慢慢来。'
  const copiedDraft = [
    '沈知秋站在书桌前盯着林晚的眼底，缓缓放下手里的红蓝铅笔。',
    `“裤子脱了，趴过来。${copiedSentence}”林晚听得浑身发冷，只能照做光着屁股趴上桌沿，戒尺落肉时疼得她冷汗直冒、浑身发抖。`,
  ].join('\n\n')
  const copyReport = detectExemplarCopy(copiedDraft, 'zh')
  assert.equal(copyReport.exceeded, true)
  assert.ok(copyReport.maxLcsChars >= 12)
  assert.equal(copyReport.matches[0].exemplarId, 'zh-calm')

  const findings = inspectSpChapterQuality(copiedDraft, null, 2, {
    expectExecution: true,
    locale: 'zh',
  })
  assert.ok(findings.some(f => f.dimension === 'crossChapterRepetition' && f.issue.includes('范文锚点')))

  let llmCalls = 0
  const polished = await polishSpChapterDraft({
    draftText: copiedDraft,
    mode: 'hybrid',
    locale: 'zh',
    sequence: 2,
    expectExecution: true,
    getPolishModel: async () => ({ model: {}, provider: 'mock', modelName: 'mock' }),
    generateTextFn: async () => {
      llmCalls++
      return {
        finishReason: 'stop',
        usage: { inputTokens: 80, outputTokens: 60 },
        text: JSON.stringify({
          patches: [
            {
              paragraph: 2,
              old: `“裤子脱了，趴过来。${copiedSentence}”`,
              replacement: '“自己把裤子解了，扶住书桌边站好。账本上这三页什么时候对清楚，今天这顿什么时候停。”',
            },
          ],
        }),
      }
    },
  })
  assert.equal(llmCalls, 1)
  assert.equal(polished.changed, true)
  assert.equal(polished.strategy, 'hybrid_patch')
  assert.ok(polished.defectsAfter.defectScore < polished.defectsBefore.defectScore)
  assert.doesNotMatch(polished.text, /我不吼你，也不赶时间/)
})
