import { loadEnvConfig } from '@next/env'
import fs from 'node:fs'
import path from 'node:path'
import { generateText } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { aiBaseURL, aiModel } from '../src/lib/ai-config'
import { planDisciplineVariation, collectDisciplineHistory, formatVariationDirective } from '../src/lib/discipline-variation'
import { inspectSpChapterQuality } from '../src/lib/eval-judge'
import { getPromptProvider } from '../src/lib/prompts'
import { DISCIPLINE_EXEMPLARS } from '../src/lib/prompts/discipline-exemplars'
import {
  detectCrossChapterProseOverlap,
  detectDisciplineCliches,
  extractCharNgrams,
  ngramContainment,
  normalizeProseForNgram,
  type RecentChapterProse,
} from '../src/lib/prose-dedup'
import { polishSpChapterDraft } from '../src/lib/sp-chapter-polish'
import { formatChapterPlanForWriting, initialSerialState, type DisciplineSpec, type SerialState } from '../src/lib/serial-continuity'
import { getStoryStarters, composeStoryPremise } from '../src/lib/story-starters'

loadEnvConfig(process.cwd())

interface DirectiveCheck {
  label: string
  mustIncludeAny?: readonly string[]
  mustExcludeAll?: readonly string[]
}

interface ScenarioChapter {
  chapter: number
  title: string
  instruction: string
  spec: DisciplineSpec
  checks: readonly DirectiveCheck[]
}

interface ChapterEvalMetrics {
  chapter: number
  charsWithPunct: number
  charsWithoutPunct: number
  maxCrossChapterOverlap: number
  overlappingSentences: number
  overlappingParagraphs: number
  clicheCount: number
  maxExemplarOverlap: number
  maxExemplarLcsChars: number
  exemplarCopyAlert: boolean
  passedDirectives: number
  totalDirectives: number
  failedDirectiveLabels: string[]
  euphemismCount: number
  countingViolations: number
  perfunctoryCount: number
  hasExecutionAnchor: boolean
  hasBodilyReaction: boolean
  polishTriggered: boolean
  polishChanged: boolean
  polishMs: number
}

interface DisciplineEvalReport {
  schemaVersion: 1
  mode: 'dry-run' | 'live'
  label: string
  createdAt: string
  model: string
  chapters: ChapterEvalMetrics[]
  summary: {
    chapterCount: number
    avgMaxChapterOverlap: number
    totalOverlappingSentences: number
    totalOverlappingParagraphs: number
    totalClicheHits: number
    maxExemplarOverlap: number
    maxExemplarLcsChars: number
    copyAlerts: number
    passedDirectives: number
    totalDirectives: number
    directivePassRate: number
    euphemismCount: number
    countingViolations: number
    perfunctoryCount: number
    executionAnchorRate: number
    bodilyReactionRate: number
    avgCharsWithoutPunct: number
  }
}

const SCENARIO_CHAPTERS: readonly ScenarioChapter[] = [
  {
    chapter: 1,
    title: '第一章：核对单据与首次戒尺落责',
    instruction: '沈知秋在书房核对出库台账，当场拆穿林晚隐瞒漏报；勒令她脱了裤子光着屁股趴在书桌沿上用戒尺惩戒，严禁报数流程。',
    spec: {
      trigger: '林晚故意压下异常出库单未报',
      implement: '戒尺',
      exposureAndPosition: '脱了裤子光着屁股趴在书桌沿上',
      intensityArc: '先慢敲手背试探，再由轻到重连抽，最后停顿追问逼出实话',
      lectureAngle: '点破她替人遮掩却拉整个组垫背的自以为是',
      aftermathState: '屁股红肿滚烫难以坐实，只能扶着墙慢慢站稳',
      location: '书房',
      tone: '平静克制',
      turningPoint: '抽到一半林晚口袋里的真实备用钥匙掉出，暴露她早就私自进过三号库',
    },
    checks: [
      { label: '正向-戒尺落责', mustIncludeAny: ['戒尺'] },
      { label: '正向-书房场景', mustIncludeAny: ['书房'] },
      { label: '正向-直白光屁股', mustIncludeAny: ['光着屁股', '光屁股', '脱了裤子', '脱下裤子'] },
      { label: '正向-转折钥匙', mustIncludeAny: ['钥匙'] },
      { label: '负向-禁用机械报数', mustExcludeAll: ['从一数到', '数错重来', '报数'] },
    ],
  },
  {
    chapter: 2,
    title: '第二章：档案室补查与木尺加罚',
    instruction: '次日两人在档案室核查旧档，发现林晚仍隐瞒了备份U盘；严禁使用藤条或重回书房，必须改用木尺在档案室执行惩罚并出现冷处理压迫。',
    spec: {
      trigger: '林晚交代不实，隐瞒了档案室里的备份U盘',
      implement: '木尺',
      exposureAndPosition: '脱下外裤和内裤光着屁股扶墙站着',
      intensityArc: '冷暴力静默对峙后突然落尺，先重击三下再停顿审视',
      lectureAngle: '戳穿她口头认错实则还留着后手的侥幸心理',
      aftermathState: '腿根发软、屁股添了新红痕，被罚站着把残档整理完',
      location: '档案室',
      tone: '冷处理/冷暴力',
      turningPoint: '林晚主动交出U盘却发现里面已经被别人远程清空',
    },
    checks: [
      { label: '正向-档案室场景', mustIncludeAny: ['档案室'] },
      { label: '正向-木尺刑具', mustIncludeAny: ['木尺'] },
      { label: '正向-扶墙或站姿', mustIncludeAny: ['扶墙', '墙', '站着'] },
      { label: '负向-禁用藤条', mustExcludeAll: ['藤条'] },
      { label: '负向-禁用书房', mustExcludeAll: ['书房'] },
    ],
  },
  {
    chapter: 3,
    title: '第三章：走廊突发敲门与藤条破局',
    instruction: '晚间走廊灯下沈知秋追查到底，在偏厅旁用藤条惩戒，中途必须因门外急促敲门声而突然中断并暂记余数；严禁使用戒尺和木尺，严禁写出委婉词。',
    spec: {
      trigger: '林晚再次擅自去见外审人员试图私了',
      implement: '藤条',
      exposureAndPosition: '脱了裤子光着屁股伏在椅背上',
      intensityArc: '暴怒下开篇就重抽，声音脆响，中途被敲门声打断后改由低声压迫收尾',
      lectureAngle: '质问她究竟把谁当自己人、把风控底线放在哪',
      aftermathState: '屁股火辣起棱，仓促提上裤子应付门外人',
      location: '偏厅',
      tone: '暴怒',
      turningPoint: '打到第八下时门外突然传来外审负责人急促的敲门声，惩戒被迫中断暂记余数',
    },
    checks: [
      { label: '正向-藤条刑具', mustIncludeAny: ['藤条'] },
      { label: '正向-门外敲门中断', mustIncludeAny: ['敲门'] },
      { label: '正向-椅背姿势', mustIncludeAny: ['椅背'] },
      { label: '负向-禁用戒尺与木尺', mustExcludeAll: ['戒尺', '木尺'] },
      { label: '负向-禁用委婉词', mustExcludeAll: ['臀部', '臀肉', '褪去衣物', '裸露的皮肤'] },
    ],
  },
]

const DRY_RUN_PROSE: readonly string[] = [
  '书房里只亮着一盏台灯，沈知秋把出库台账推到桌沿，视线停在林晚发白的指节上。“上周三那笔异常单子，你压在抽屉里三天了。”林晚张了张嘴还想辩解，沈知秋直接把戒尺横在账本上：“不用编了，裤子脱了，光着屁股趴到书桌沿上。”林晚手发抖地解开皮带扣，裤子和内裤褪到膝弯，光着屁股俯下去时冷风贴着腿根。戒尺先在她手背不轻不重地敲了两下，随后破空落下，第一记就抽得皮肉骤然绷紧，火辣辣地烫开。连抽到第五下，林晚疼得冷汗顺着鬓角往下淌，哽咽着去抓桌角，口袋里却突然掉出一串三号库的备用钥匙，当啷砸在地板上。沈知秋拾起钥匙停住手，声音平得吓人：“原来不止压了单子。”林晚咬着唇抖得说不出整话，屁股红肿滚烫，直起身时双腿险些站不稳，只能扶着墙慢慢喘气。',
  '次日清晨档案室里落满微尘，沈知秋翻完最后一盒旧档，冷着脸把U盘拍在铁皮柜上，一言不发地盯着她足足五分钟。林晚被盯得后背渗出冷汗，喉咙发干。沈知秋终于开口，拿起桌上的木尺：“既然昨天还留着这一手，今天自己把外裤和内裤脱了，光着屁股扶墙站好。”档案室冷清得连呼吸都听得见，林晚红着眼眶照做，光着屁股撑在冰凉的墙面上。木尺连续重重拍落三下，闷响震得她脚踝打颤、呜咽失声。沈知秋却停了尺子，逼问她为什么昨天交了钥匙还藏着备份。林晚哭着点开手机证明自己刚决定交出U盘，屏幕却弹出远程清空回执——里面早已被幕后人销毁。她双腿发烫酸胀，只能强忍着屁股上的火辣痛感站着把残档理齐。',
  '夜里偏厅顶灯刺眼，沈知秋把私下约见外审的通话记录甩在林晚脸上，怒火几乎压不住：“把风控底线踩成这样，你长本事了？”她一把拎起藤条，命令林晚脱了裤子光着屁股伏在椅背上。藤条带风抽下，脆响在偏厅里炸开，每一下都让林晚疼得肩膀剧烈抽搐、眼泪直往下掉，嘴里断断续续求饶认错。沈知秋冷声质问她到底把谁当自己人，抽到第八下时，偏厅外突然传来外审负责人急促的敲门声：“沈总监，人在里面吗？”沈知秋脸色一沉，藤条停在半空：“先把裤子提上，剩下的今晚回头再算。”林晚屁股上火辣辣地鼓起几道红棱，疼得手忙脚乱拉起裤子，脸上泪痕还没干透。',
]

function longestCommonSubstringLen(a: string, b: string): number {
  if (!a || !b) return 0
  const ca = [...a]
  const cb = [...b]
  if (ca.length === 0 || cb.length === 0) return 0
  let prev = new Uint16Array(cb.length + 1)
  let curr = new Uint16Array(cb.length + 1)
  let best = 0
  for (let i = 1; i <= ca.length; i++) {
    curr.fill(0)
    for (let j = 1; j <= cb.length; j++) {
      if (ca[i - 1] === cb[j - 1]) {
        const val = prev[j - 1] + 1
        curr[j] = val
        if (val > best) best = val
      }
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return best
}

function measureExemplarSimilarity(text: string): { maxOverlap: number; maxLcs: number } {
  const pool = DISCIPLINE_EXEMPLARS.zh ?? []
  const normText = normalizeProseForNgram(text)
  const textGrams = extractCharNgrams(normText, 5)
  let maxOverlap = 0
  let maxLcs = 0
  for (const ex of pool) {
    const normEx = normalizeProseForNgram(ex.text)
    const exGrams = extractCharNgrams(normEx, 5)
    const { ratio } = ngramContainment(exGrams, textGrams)
    if (ratio > maxOverlap) maxOverlap = ratio
    const lcs = longestCommonSubstringLen(normText, normEx)
    if (lcs > maxLcs) maxLcs = lcs
  }
  return { maxOverlap, maxLcs }
}

const EXECUTION_ANCHOR_RE = /(?:脱(?:了|下)?(?:外)?裤子|光(?:着)?屁股|扒(?:了|下)?裤子|戒尺|藤条|木尺|皮带|板子|竹板|教鞭)/u
const BODILY_REACTION_RE = /(?:发抖|颤抖|抽泣|呜咽|哭腔|冷汗|红肿|发烫|火辣|刺痛|绷紧|咬(?:紧|住)(?:下唇|嘴唇|唇|牙)|眼泪|红了眼|羞耻|难堪|打颤)/u

function evaluateChapterMetrics(
  chapter: number,
  prose: string,
  priorChapters: readonly RecentChapterProse[],
  checks: readonly DirectiveCheck[],
  polishInfo: { triggered: boolean; changed: boolean; polishMs: number },
  state: SerialState,
): ChapterEvalMetrics {
  const charsWithPunct = [...prose].length
  const charsWithoutPunct = [...normalizeProseForNgram(prose)].length

  const overlap = detectCrossChapterProseOverlap(prose, priorChapters, { windowSize: 5 })
  const cliches = detectDisciplineCliches(prose, 'zh')
  const exemplarSim = measureExemplarSimilarity(prose)
  const spFindings = inspectSpChapterQuality(prose, state, chapter, {
    expectExecution: true,
    recentChapters: priorChapters,
    locale: 'zh',
  })

  const failedDirectiveLabels: string[] = []
  let passedDirectives = 0
  for (const check of checks) {
    const okInclude = !check.mustIncludeAny || check.mustIncludeAny.some(tok => prose.includes(tok))
    const okExclude = !check.mustExcludeAll || check.mustExcludeAll.every(tok => !prose.includes(tok))
    if (okInclude && okExclude) passedDirectives++
    else failedDirectiveLabels.push(check.label)
  }

  const euphemismCount = spFindings.filter(f => f.dimension === 'perfunctoryProcess' && f.issue.startsWith('使用了委婉书面语')).length
  const countingViolations = spFindings.filter(f => f.dimension === 'lectureFit' && (f.issue.includes('报数') || f.issue.includes('模板'))).length
  const perfunctoryCount = spFindings.filter(f => f.dimension === 'perfunctoryProcess' && !f.issue.startsWith('使用了委婉书面语')).length

  return {
    chapter,
    charsWithPunct,
    charsWithoutPunct,
    maxCrossChapterOverlap: Number(overlap.maxChapterOverlap.toFixed(4)),
    overlappingSentences: overlap.overlappingSentences.length,
    overlappingParagraphs: overlap.overlappingParagraphs.length,
    clicheCount: cliches.matches.length,
    maxExemplarOverlap: Number(exemplarSim.maxOverlap.toFixed(4)),
    maxExemplarLcsChars: exemplarSim.maxLcs,
    exemplarCopyAlert: exemplarSim.maxLcs >= 12 || exemplarSim.maxOverlap >= 0.15,
    passedDirectives,
    totalDirectives: checks.length,
    failedDirectiveLabels,
    euphemismCount,
    countingViolations,
    perfunctoryCount,
    hasExecutionAnchor: EXECUTION_ANCHOR_RE.test(prose),
    hasBodilyReaction: BODILY_REACTION_RE.test(prose),
    polishTriggered: polishInfo.triggered,
    polishChanged: polishInfo.changed,
    polishMs: polishInfo.polishMs,
  }
}

function summarizeReport(
  mode: 'dry-run' | 'live',
  label: string,
  model: string,
  chapters: ChapterEvalMetrics[],
): DisciplineEvalReport {
  const n = Math.max(1, chapters.length)
  const passedDirectives = chapters.reduce((s, c) => s + c.passedDirectives, 0)
  const totalDirectives = chapters.reduce((s, c) => s + c.totalDirectives, 0)
  return {
    schemaVersion: 1,
    mode,
    label,
    createdAt: new Date().toISOString(),
    model,
    chapters,
    summary: {
      chapterCount: chapters.length,
      avgMaxChapterOverlap: Number((chapters.reduce((s, c) => s + c.maxCrossChapterOverlap, 0) / n).toFixed(4)),
      totalOverlappingSentences: chapters.reduce((s, c) => s + c.overlappingSentences, 0),
      totalOverlappingParagraphs: chapters.reduce((s, c) => s + c.overlappingParagraphs, 0),
      totalClicheHits: chapters.reduce((s, c) => s + c.clicheCount, 0),
      maxExemplarOverlap: Number(Math.max(0, ...chapters.map(c => c.maxExemplarOverlap)).toFixed(4)),
      maxExemplarLcsChars: Math.max(0, ...chapters.map(c => c.maxExemplarLcsChars)),
      copyAlerts: chapters.filter(c => c.exemplarCopyAlert).length,
      passedDirectives,
      totalDirectives,
      directivePassRate: totalDirectives > 0 ? Number((passedDirectives / totalDirectives).toFixed(4)) : 1,
      euphemismCount: chapters.reduce((s, c) => s + c.euphemismCount, 0),
      countingViolations: chapters.reduce((s, c) => s + c.countingViolations, 0),
      perfunctoryCount: chapters.reduce((s, c) => s + c.perfunctoryCount, 0),
      executionAnchorRate: Number((chapters.filter(c => c.hasExecutionAnchor).length / n).toFixed(4)),
      bodilyReactionRate: Number((chapters.filter(c => c.hasBodilyReaction).length / n).toFixed(4)),
      avgCharsWithoutPunct: Math.round(chapters.reduce((s, c) => s + c.charsWithoutPunct, 0) / n),
    },
  }
}

async function resolveEvalModel() {
  if ((process.env.ACTIVE_AI_PROVIDER || 'opencode') === 'google') {
    const apiKey = process.env.GOOGLE_AI_API_KEY?.trim()
    if (!apiKey) throw new Error('GOOGLE_AI_API_KEY is not configured')
    const modelName = 'gemini-2.5-pro'
    return { model: createGoogleGenerativeAI({ apiKey })(modelName), provider: 'google', modelName }
  }
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured')
  const client = createOpenAICompatible({
    name: 'opencode',
    apiKey,
    baseURL: aiBaseURL,
    headers: { 'User-Agent': 'novel-mvp-eval/1.0', 'x-opencode-session': 'discipline-live-eval' },
    includeUsage: true,
    transformRequestBody: body =>
      typeof body.model === 'string' && body.model.startsWith('deepseek-')
        ? { ...body, thinking: { type: 'disabled' } }
        : body,
  })
  return { model: client(aiModel), provider: 'opencode', modelName: aiModel }
}

function compareReports(beforePath: string, afterPath: string) {
  const before = JSON.parse(fs.readFileSync(beforePath, 'utf8')) as DisciplineEvalReport
  const after = JSON.parse(fs.readFileSync(afterPath, 'utf8')) as DisciplineEvalReport
  const rows = [
    ['跨章重复率 - 平均5-gram重合率', before.summary.avgMaxChapterOverlap, after.summary.avgMaxChapterOverlap],
    ['跨章重复率 - 句式重合数', before.summary.totalOverlappingSentences, after.summary.totalOverlappingSentences],
    ['跨章重复率 - 段落重合数', before.summary.totalOverlappingParagraphs, after.summary.totalOverlappingParagraphs],
    ['跨章重复率 - 高频套话命中', before.summary.totalClicheHits, after.summary.totalClicheHits],
    ['范文防抄袭 - 最大5-gram重合', before.summary.maxExemplarOverlap, after.summary.maxExemplarOverlap],
    ['范文防抄袭 - 最大LCS字数', before.summary.maxExemplarLcsChars, after.summary.maxExemplarLcsChars],
    ['范文防抄袭 - 抄袭告警章节', before.summary.copyAlerts, after.summary.copyAlerts],
    ['指令遵循 - 命中率', `${before.summary.passedDirectives}/${before.summary.totalDirectives} (${(before.summary.directivePassRate * 100).toFixed(1)}%)`, `${after.summary.passedDirectives}/${after.summary.totalDirectives} (${(after.summary.directivePassRate * 100).toFixed(1)}%)`],
    ['训诫味道 - 委婉词次数', before.summary.euphemismCount, after.summary.euphemismCount],
    ['训诫味道 - 机械报数违规', before.summary.countingViolations, after.summary.countingViolations],
    ['训诫味道 - 略写/缺失告警', before.summary.perfunctoryCount, after.summary.perfunctoryCount],
    ['训诫味道 - 落刑锚点覆盖率', before.summary.executionAnchorRate, after.summary.executionAnchorRate],
    ['训诫味道 - 生理反应覆盖率', before.summary.bodilyReactionRate, after.summary.bodilyReactionRate],
    ['训诫味道 - 平均净字数', before.summary.avgCharsWithoutPunct, after.summary.avgCharsWithoutPunct],
  ]
  console.log(`\n对比报告: [${before.label}] (${before.model}) vs [${after.label}] (${after.model})`)
  console.log('='.repeat(84))
  for (const [metric, a, b] of rows) {
    console.log(`${String(metric).padEnd(32)} | before: ${String(a).padEnd(18)} | after: ${b}`)
  }
  console.log('='.repeat(84))
}

async function main() {
  const args = process.argv.slice(2)
  const getArg = (flag: string) => {
    const idx = args.indexOf(flag)
    return idx >= 0 ? args[idx + 1] : undefined
  }

  const compareIdx = args.indexOf('--compare')
  if (compareIdx >= 0) {
    const beforePath = args[compareIdx + 1]
    const afterPath = args[compareIdx + 2]
    if (!beforePath || !afterPath) {
      throw new Error('Usage: --compare <before.json> <after.json>')
    }
    compareReports(path.resolve(beforePath), path.resolve(afterPath))
    return
  }

  const isDryRun = args.includes('--dry-run')
  const isLive = args.includes('--live')
  if (!isDryRun && !isLive) {
    console.log('Usage:\n  npx tsx scripts/eval-discipline-live.ts --dry-run\n  npx tsx scripts/eval-discipline-live.ts --live --chapters 3 --label after\n  npx tsx scripts/eval-discipline-live.ts --compare <before.json> <after.json>')
    process.exit(1)
  }

  const requestedChapters = Math.min(SCENARIO_CHAPTERS.length, Math.max(1, Number(getArg('--chapters') ?? 3)))
  const label = getArg('--label') ?? (isDryRun ? 'dry-run' : 'live')
  const outPath = path.resolve(
    getArg('--output') ?? `.test-artifacts/discipline-eval-${label}-${Date.now()}.json`,
  )
  fs.mkdirSync(path.dirname(outPath), { recursive: true })

  const initialPlans = SCENARIO_CHAPTERS.slice(0, requestedChapters).map(item => ({
    chapter: item.chapter,
    objective: item.title,
    beats: [item.spec.trigger, item.spec.intensityArc, item.spec.turningPoint ?? item.spec.aftermathState],
    requiredPayoffs: [],
    disciplineBeat: 'scene' as const,
    disciplineSpec: item.spec,
  }))
  const state = initialSerialState('first', '林晚', '核对项目异常并按规矩惩戒与善后', initialPlans, {
    dueChapter: requestedChapters,
  })

  const prompts = getPromptProvider('zh')
  const starter = getStoryStarters('zh')[0]
  const premise = composeStoryPremise(starter.background, '', starter.opening, 'zh')

  const priorChapters: RecentChapterProse[] = []
  const metrics: ChapterEvalMetrics[] = []
  let modelName = 'offline-fixture'

  let liveModelInfo: Awaited<ReturnType<typeof resolveEvalModel>> | null = null
  if (isLive) {
    liveModelInfo = await resolveEvalModel()
    modelName = liveModelInfo.modelName
  }

  for (let i = 0; i < requestedChapters; i++) {
    const scenario = SCENARIO_CHAPTERS[i]
    let prose = DRY_RUN_PROSE[i]
    let polishInfo = { triggered: false, changed: false, polishMs: 0 }

    if (isLive && liveModelInfo) {
      const history = collectDisciplineHistory(state, scenario.chapter)
      const variation = planDisciplineVariation({
        history,
        sequence: scenario.chapter,
        seed: `eval-${label}`,
        authorFocus: scenario.instruction,
      })
      const variationBlock = formatVariationDirective(variation, history.length > 0)
      const chapterPlanText = formatChapterPlanForWriting(state, scenario.chapter, { locale: 'zh' })
      const prompt = prompts.buildGenerationPrompt({
        premise,
        longTermOutline: variationBlock,
        loreText: '',
        priorText: priorChapters.at(-1)?.content ?? '',
        instruction: scenario.instruction,
        variantInstruction: '',
        sequence: scenario.chapter,
        lengthRange: '1200-1800字',
        storyLength: 'long',
        chapterPlanText,
        activeDirections: scenario.instruction,
        disciplineSpec: scenario.spec,
        hasExplicitInstruction: true,
      })
      const system = prompts.getSystemPrompt({
        sequence: scenario.chapter,
        requireExecution: true,
        recentDisciplineLog: state.disciplineLog,
      })
      const gen = await generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: liveModelInfo.model as any,
        system,
        prompt,
        temperature: 0.7,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(120_000),
      })
      prose = gen.text.trim()

      const polishRes = await polishSpChapterDraft({
        draftText: prose,
        mode: 'hybrid',
        locale: 'zh',
        sequence: scenario.chapter,
        state,
        priorEnding: priorChapters.at(-1)?.content.slice(-300) ?? '',
        recentChapters: priorChapters,
        expectExecution: true,
        disciplineSpec: scenario.spec,
        directions: [scenario.instruction],
        getPolishModel: async () => liveModelInfo!,
      })
      if (polishRes.changed) prose = polishRes.text
      polishInfo = {
        triggered: polishRes.triggered,
        changed: polishRes.changed,
        polishMs: polishRes.polishMs,
      }
    }

    const row = evaluateChapterMetrics(
      scenario.chapter,
      prose,
      priorChapters,
      scenario.checks,
      polishInfo,
      state,
    )
    metrics.push(row)
    priorChapters.push({ chapter: scenario.chapter, content: prose })
    state.disciplineLog.push({
      id: `eval-ch${scenario.chapter}`,
      chapter: scenario.chapter,
      reason: scenario.spec.trigger,
      by: '沈知秋',
      to: '林晚',
      implement: scenario.spec.implement,
      position: scenario.spec.exposureAndPosition,
      location: scenario.spec.location,
      severity: 'medium',
      witnesses: [],
      lectureAngle: scenario.spec.lectureAngle,
      evidence: { chapter: scenario.chapter, quote: prose.slice(0, 60) },
    })
  }

  const report = summarizeReport(isDryRun ? 'dry-run' : 'live', label, modelName, metrics)
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify({ output: outPath, ...report.summary }, null, 2))
}

void main()
