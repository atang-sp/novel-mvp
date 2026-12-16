import { z } from 'zod'
import { inspectProseDates } from './prose-dates'
export {
  ChapterPlanSchema,
  GeneratedChapterPlanSchema,
  SerialStateSchema,
  SerialDeltaSchema,
  disciplineLogEntry,
  injuryEntry,
  houseRuleViolation,
  houseRuleEntry,
  pendingPunishmentEntry,
  relationshipEntry,
  disciplineBeat,
  disciplineSpecSchema,
  bookArcSchema,
  volumePlanSchema,
} from './serial-continuity-schema'
export type {
  ThemeDirective,
  WorldRule,
  SerialState,
  Evidence,
  ContinuityIssue,
  SerialDelta,
  DisciplineLogEntry,
  InjuryEntry,
  HouseRuleViolation,
  HouseRuleEntry,
  PendingPunishmentEntry,
  RelationshipEntry,
  DisciplineBeat,
  DisciplineSpec,
  BookArc,
  VolumePlan,
} from './serial-continuity-schema'
export {
  exactSourceQuote,
  canonicalizeSerialDelta,
  discardUnsupportedDelta,
  applySerialDelta,
  parseJsonObject,
  tryRepairJson,
  normalizeSerialDeltaShape,
  sanitizeDisciplineSpec,
  mergeWorldRules,
  mergeDisciplineLog,
  mergeInjuries,
  mergeHouseRules,
  mergePendingPunishments,
  mergeRelationships,
} from './serial-continuity-delta'
import { SerialStateSchema, promise } from './serial-continuity-schema'
import type { SerialState, ContinuityIssue, Evidence, ThemeDirective, WorldRule, BookArc, VolumePlan, DisciplineBeat } from './serial-continuity-schema'
import {
  mergeDisciplineLog,
  mergeHouseRules,
  mergeInjuries,
  mergePendingPunishments,
  mergeRelationships,
  mergeWorldRules,
  sanitizeDisciplineSpec,
} from './serial-continuity-delta'

// Keep model input bounded while retaining the complete state for deterministic checks.
export function serialPromptState(state: SerialState, chapter: number, maxChars = 12000) {
  const context = {
    pov: state.pov,
    protagonist: state.protagonist.slice(0, 200),
    // User-authorized skips advance the cursor, but are not extracted facts.
    memorySkippedChapters: state.memorySkippedChapters || [],
    localArc: hasRequiredLocalArc(state) ? { ...state.localArc, goal: state.localArc.goal.slice(0, 500) } : undefined,
    chapterPlan: state.chapterPlans.find(item => item.chapter === chapter),
    themeDirectives: state.themeDirectives.map(d => ({ id: d.id, description: d.description, frequency: d.frequency })),
    worldRules: state.worldRules.map(r => ({ id: r.id, rule: r.rule, source: r.source })),
    characters: [] as { id: string; name: string; aliases: string[]; role: string; physicalState?: string; mentalState?: string }[],
    facts: [] as { key: string; value: string }[],
    timeline: [] as { key: string; value: string }[],
    promises: [] as SerialState['promises'],
    unresolved: [] as { key: string; value: string }[],
    injuries: [] as SerialState['injuries'],
    houseRules: [] as { id: string; rule: string; violationCount: number; escalation?: string; evidence: Evidence }[],
    pendingPunishments: [] as SerialState['pendingPunishments'],
    relationships: [] as { id: string; pair: [string, string]; stage: string; trust?: number }[],
    recentDiscipline: [] as { id: string; chapter: number; implement?: string; structure?: string }[],
  }
  let contextChars = JSON.stringify(context).length
  type ListKey = 'characters' | 'facts' | 'timeline' | 'promises' | 'unresolved' | 'injuries' | 'houseRules' | 'pendingPunishments' | 'relationships' | 'recentDiscipline'
  const add = <K extends ListKey>(key: K, item: typeof context[K][number]) => {
    // Account for one serialized item and its comma instead of serializing the
    // whole growing context for every historical fact, including rejected ones.
    const addedChars = JSON.stringify(item).length + Number(context[key].length > 0)
    if (contextChars + addedChars > maxChars) return
    context[key] = [...context[key], item] as typeof context[K]
    contextChars += addedChars
  }
  const recent = <T extends { evidence: Evidence }>(items: T[]) =>
    [...items].sort((left, right) => right.evidence.chapter - left.evidence.chapter)
  // Unresolved obligations are the most important facts for the next chapter.
  for (const item of [...state.promises.filter(item => !item.resolvedBy)].sort((left, right) => left.dueChapter - right.dueChapter)) add('promises', item)
  for (const item of (state.injuries ?? []).filter(item => !item.healedBy)) add('injuries', item)
  for (const item of (state.pendingPunishments ?? []).filter(item => !item.resolvedBy)) add('pendingPunishments', item)
  for (const item of (state.houseRules ?? [])) add('houseRules', {
    id: item.id,
    rule: item.rule.slice(0, 200),
    violationCount: item.violations.length,
    escalation: item.escalation?.slice(0, 120),
    evidence: item.evidence,
  })
  for (const item of (state.relationships ?? [])) add('relationships', {
    id: item.id,
    pair: item.pair,
    stage: item.stage.slice(0, 120),
    trust: item.trust,
  })
  for (const item of [...(state.disciplineLog ?? [])].slice(-5).reverse()) add('recentDiscipline', {
    id: item.id,
    chapter: item.chapter,
    implement: item.implement,
    structure: item.structure,
  })
  for (const item of recent(state.unresolved)) add('unresolved', { key: item.key, value: item.value.slice(0, 500) })
  for (const item of recent(state.characters)) add('characters', {
    id: item.id, name: item.name.slice(0, 100), aliases: item.aliases.slice(0, 10).map(alias => alias.slice(0, 100)),
    role: item.role.slice(0, 500), physicalState: item.physicalState?.slice(0, 300), mentalState: item.mentalState?.slice(0, 300),
  })
  for (const item of recent(state.facts)) add('facts', { key: item.key, value: item.value.slice(0, 500) })
  for (const item of recent(state.timeline)) add('timeline', { key: item.key, value: item.value.slice(0, 500) })
  return context
}

export function isReviewedShareReady(rawState: unknown, lastMemorySequence: number, lastChapter: number, advanced = false): boolean {
  if (rawState == null) return !advanced // Existing public stories predate serial state.
  const parsed = SerialStateSchema.safeParse(rawState)
  return parsed.success && lastChapter > 0 && lastMemorySequence === lastChapter && parsed.data.lastReviewedChapter === lastChapter &&
    (advanced || !hasRequiredLocalArc(parsed.data) || lastChapter < parsed.data.localArc.dueChapter || !!parsed.data.localArc.resolvedBy)
}


export function serialExtractionPrompt(previous: SerialState, chapter: number, content: string, advanced = false, rebuilding = false): string {
  const context = advanced ? advancedSerialPromptState(previous, chapter) : serialPromptState(previous, chapter)
  return `仅输出 JSON，不要 Markdown。提取本章新增/兑现事实，旧条目由程序保留不重复。忽略路人；value/description≤80字；quote 摘最短完整原句（≤300字）；同事件不跨数组重复。章末最后状态（空间位置、身体姿态、衣物穿脱或暴露状态、物件持有人、动作悬停点、最新伤情与心境）记入 characters.physicalState/mentalState 或 facts。
字段：characters[≤6]{id,name,aliases:[],role,physicalState?,mentalState?,evidence:{chapter,quote}}；facts[≤8]/timeline[≤6]/unresolved[≤6]{key,value,evidence}；promises[≤6]{id,dueChapter(正整数),description,evidence,resolvedBy?}；resolvedThreads{key,resolvedBy}；worldRules[≤6]{id,rule,source:"chapter",evidence}（id=rule:英文，不重复既有）；disciplineLog[≤3]{id,chapter,reason,by,to,implement?,position?,location?,severity:"light"|"medium"|"heavy"|"severe",witnesses:[],lectureAngle?,structure?,interrupted?,aftercare?,evidence}；injuries[≤4]{id,who,area,severity,sinceChapter,expectedHealChapter?,healedBy?,evidence}；houseRules[≤4]{id,rule,setBy?,violations:[{chapter,evidence}],escalation?,evidence}；pendingPunishments[≤4]{id,who,owedTo?,description,amount?,dueTrigger?,evidence,resolvedBy?}；relationships[≤3]{id,pair:[A,B],stage,trust?,lastShift:{chapter,quote}}${advanced ? '。不预测后续。' : `；localArcResolvedBy:evidence|null${rebuilding ? '。不预测后续。' : '；futurePlans[]{chapter,objective,beats,requiredPayoffs}。'}`}
规则：evidence.chapter=${chapter}，quote 原样摘自本章。凡正文确立、签署或宣读的管教条款、惩戒契约、家规/门规/细则（即使本章尚未违犯，violations 可为 []）均须记入 houseRules；其余无惩罚/伤情/欠账/关系变化的章节对应账本数组必须为 []，严禁编造。resolvedThreads 仅含 {key, resolvedBy:{chapter,quote}}；interrupted 须为布尔值；trust 须为 0-10 数字；injuries.area 与 disciplineLog.position 用直白部位词（如“屁股”“大腿”）。旧伤痊愈/旧账结清/旧承诺兑现保留原 id/evidence 仅加 healedBy/resolvedBy；累犯沿用原家规 id/evidence 并在 violations 追加本章证据。旧 facts/timeline 不改 value；无法定期限放 unresolved；resolvedThreads.key 必须原样来自[既有全书档案].unresolved（空则[]）。worldRules.source="chapter"。
[既有全书档案]\n${JSON.stringify(context)}\n[第${chapter}章正文]\n${content}`
}

function explicitCommitments(content: string, chapter: number): z.infer<typeof promise>[] {
  const items: z.infer<typeof promise>[] = []
  const seen = new Set<string>()
  const add = (quote: string, index: number) => {
    const clipped = quote.trim().slice(0, 300)
    if (!clipped || seen.has(clipped)) return
    seen.add(clipped)
    items.push({ id: `commitment:${chapter}:${index}`, dueChapter: chapter + 1, description: clipped, evidence: { chapter, quote: clipped } })
  }
  for (const match of content.matchAll(/[“「]([^”」]{0,240})[”」]/g)) {
    const quote = match[1]
    if (/明天/.test(quote) && /(?:交给|交到|提交|发送|送|放在|带上|来一趟|见面|赴约|开会|完成|核对|说明|处理|归还|偿还)/.test(quote)) {
      add(quote, match.index || 0)
    }
  }
  const sentencePattern = /[^.!?。！？;；\n]+[.!?。！？;；]?/g
  for (const match of content.matchAll(sentencePattern)) {
    const sentence = match[0].trim()
    if (!/\b(?:I|we)(?:\s+(?:will|shall|must|need to|have to|promise(?:d)?(?:\s+to|\s+that)?|guarantee(?:d)?(?:\s+that)?|swear(?:\s+that)?|agree(?:d)?(?:\s+to|\s+that)?|commit(?:ted)?\s+to|undertake)|['’]ll)\b/i.test(sentence)) continue
    if (!/\b(?:tomorrow|by\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|before\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|the\s+next\s+day)\b/i.test(sentence) && !/\b(?:I|we)\s+promise\b/i.test(sentence)) continue
    if (!/\b(?:send|submit|deliver|bring|return|finish|complete|check|verify|meet|call|pay|write|file|hand|put|leave|come|show|explain|fix|resolve|provide|make sure|take care)\b/i.test(sentence)) continue
    const index = (match.index || 0) + (match[0].length - match[0].trimStart().length)
    add(sentence, index)
  }
  return items
}

function commitmentAlreadyTracked(candidate: z.infer<typeof promise>, tracked: z.infer<typeof promise>[]): boolean {
  const quote = candidate.evidence.quote
  const target = /(人事部|桌上|小会议室|会议室|财务部|项目组)/.exec(quote)?.[1]
  return tracked.some(item => item.evidence.quote.includes(quote) || quote.includes(item.evidence.quote) ||
    (!!target && (item.description.includes(target) || item.evidence.quote.includes(target))))
}

export function reconcileExplicitCommitments(state: SerialState, chapter: number, content: string): SerialState {
  const result = structuredClone(state)
  for (const candidate of explicitCommitments(content, chapter)) if (!commitmentAlreadyTracked(candidate, result.promises)) result.promises.push(candidate)
  return result
}


function serialStateWithPlans(
  pov: SerialState['pov'],
  protagonist: string,
  localGoal: string,
  plans: SerialState['chapterPlans'],
  options?: { dueChapter?: number; bookArc?: BookArc; volumes?: VolumePlan[] },
): SerialState {
  const dueChapter = options?.dueChapter ?? options?.volumes?.[0]?.chapterRange[1] ?? 5
  return SerialStateSchema.parse({
    version: 1,
    pov,
    protagonist,
    characters: [],
    facts: [],
    timeline: [],
    promises: [],
    unresolved: [],
    chapterPlans: plans,
    localArc: { goal: localGoal, dueChapter },
    lastReviewedChapter: 0,
    ...(options?.bookArc ? { bookArc: options.bookArc } : {}),
    ...(options?.volumes ? { volumes: options.volumes } : {}),
  })
}

export function initialSerialState(
  pov: SerialState['pov'],
  protagonist: string,
  localGoal: string,
  plans: SerialState['chapterPlans'],
  options?: { dueChapter?: number; bookArc?: BookArc; volumes?: VolumePlan[] },
): SerialState {
  if (new Set(plans.map(p => p.chapter)).size !== plans.length) {
    throw new Error('Chapter plans must have distinct chapter numbers')
  }
  const hasVolumeOrCustomDue = Boolean(options?.dueChapter || options?.volumes?.length)
  if (!hasVolumeOrCustomDue && (plans.length < 5 || !plans.some(p => p.chapter === 5))) {
    throw new Error('Five distinct chapter plans are required')
  }
  return serialStateWithPlans(pov, protagonist, localGoal, plans, options)
}

// Do not infer chapter-wide obligations from isolated premise keywords.
export function extractThemeDirectives(premise: string): ThemeDirective[] {
  void premise
  return []
}

export function themeDirectiveContentKeywords(id: string): string[] {
  switch (id) {
    case 'discipline-scene':
      return ['惩', '罚', '打屁股', '光屁股', '挨打', '管教', '训诫',
              '体罚', '木尺', '戒尺', '藤条', '余痛', '红肿', '伤痕',
              '反思', 'discipline', 'punish', 'spank']
    case 'shame-tension':
      return ['羞', '难堪', '屈辱', '无地自容', '恐惧', '心虚', 'shame']
    case 'exposure-detail':
      return ['脱', '光着', '裸', '暴露', 'bare', 'strip']
    case 'resistance-arc':
      return ['挣扎', '抗拒', '不肯', '死死', '攥', 'resist']
    case 'contract-premise':
      return ['规矩', '契约', '约定', '违规', '事由', 'rule', 'contract']
    default:
      return []
  }
}

const defaultArcGoal = '解决开篇的主要冲突，给出可核查的阶段结果'
export function hasRequiredLocalArc(state: SerialState) {
  return state.localArc.goal !== defaultArcGoal && state.localArc.goal !== '未指定'
}
const defaultChapterPlans = [
  { chapter: 1, objective: '建立主要冲突与明确的短期目标', beats: ['说明人物和事件起因', '让主角作出第一项具体行动'], requiredPayoffs: [] },
  { chapter: 2, objective: '调查并核对关键事实', beats: ['追查第一章留下的证据', '发现阻碍目标的新事实'], requiredPayoffs: [] },
  { chapter: 3, objective: '让人物针对事实正面交锋', beats: ['处理第二章发现的阻碍', '确定可执行的解决方案'], requiredPayoffs: [] },
  { chapter: 4, objective: '执行方案并承担后果', beats: ['落实第三章的决定', '让行动改变外部局面'], requiredPayoffs: [] },
  { chapter: 5, objective: '兑现开篇的局部目标', beats: ['交代主要冲突的阶段结果', '留下新的后续悬念'], requiredPayoffs: [defaultArcGoal] },
]

export const defaultDisciplineChapterPlans: SerialState['chapterPlans'] = [
  { chapter: 1, objective: '立规：确立管教关系与家法底线', beats: ['明确双方地位、规则边界与约定代价', '埋下性格摩擦与试探伏笔'], requiredPayoffs: [], disciplineBeat: 'tension' },
  { chapter: 2, objective: '试探：主角隐瞒或试探底线', beats: ['主角因顾虑或侥幸作出越界举动', '施罚者察觉异常但暂未戳破'], requiredPayoffs: [], disciplineBeat: 'tension' },
  { chapter: 3, objective: '首次破规：正面问责与正式执行', beats: ['越界事实暴露并正面交锋', '完整经历羞耻与惩戒过程并留下伤势或规矩记录'], requiredPayoffs: [], disciplineBeat: 'scene' },
  { chapter: 4, objective: '记账：惩后余波、带伤相处与未清余账', beats: ['展现惩后身体余痛与双方试探沟通', '暂记未了结的责任或后续条件'], requiredPayoffs: [], disciplineBeat: 'aftermath' },
  { chapter: 5, objective: '清算与关系转折：兑现旧账并推进信任变化', beats: ['依据新变化清算旧账或调整规矩', '推动双方关系进入新阶段'], requiredPayoffs: [defaultArcGoal], disciplineBeat: 'scene' },
]

export function isPresetChapterPlan(plan: SerialState['chapterPlans'][number] | undefined) {
  if (!plan) return false
  const matches = (list: SerialState['chapterPlans']) => {
    const preset = list.find(item => item.chapter === plan.chapter)
    return !!preset && preset.objective === plan.objective &&
      JSON.stringify(preset.beats) === JSON.stringify(plan.beats) &&
      JSON.stringify(preset.requiredPayoffs) === JSON.stringify(plan.requiredPayoffs)
  }
  return matches(defaultChapterPlans) || matches(defaultDisciplineChapterPlans)
}

export function getCurrentVolume(state: Pick<SerialState, 'volumes'>, chapter: number): VolumePlan | undefined {
  return (state.volumes ?? []).find(v => chapter >= v.chapterRange[0] && chapter <= v.chapterRange[1])
}

export function shouldPromptNextVolume(state: Pick<SerialState, 'volumes'>, chapter: number): boolean {
  const volumes = state.volumes ?? []
  if (volumes.length === 0) return false
  const current = getCurrentVolume(state, chapter)
  if (!current) return false
  const isAtEnd = chapter >= current.chapterRange[1]
  const hasNext = volumes.some(v => v.chapterRange[0] > current.chapterRange[1])
  return isAtEnd && !hasNext
}

export function suggestNextDisciplineBeat(
  chapterPlans: SerialState['chapterPlans'],
  chapter: number,
  volume?: VolumePlan,
): DisciplineBeat {
  const prev1 = chapterPlans.find(p => p.chapter === chapter - 1)?.disciplineBeat
  const prev2 = chapterPlans.find(p => p.chapter === chapter - 2)?.disciplineBeat
  // Density rule: after two consecutive 'scene' chapters, advise cooling down with 'aftermath' or 'none'.
  if (prev1 === 'scene' && prev2 === 'scene') {
    return volume?.punishmentIntensity === 'low' ? 'none' : 'aftermath'
  }
  if (volume && chapter >= volume.chapterRange[1]) return 'scene'
  if (prev1 === 'scene') return 'aftermath'
  if (prev1 === 'aftermath') return 'tension'
  if (prev1 === 'tension') return volume?.punishmentIntensity === 'low' ? 'none' : 'scene'
  return 'tension'
}

export function generateVolumeRollingPlans(
  volume: VolumePlan,
  startChapter: number,
  count = 5,
  priorPlans: SerialState['chapterPlans'] = [],
): SerialState['chapterPlans'] {
  const endChapter = Math.min(volume.chapterRange[1], startChapter + count - 1)
  const workingPlans = [...priorPlans]
  const generated: SerialState['chapterPlans'] = []
  for (let ch = startChapter; ch <= endChapter; ch++) {
    const beat = suggestNextDisciplineBeat(workingPlans, ch, volume)
    const isClimax = ch === volume.chapterRange[1]
    const plan: SerialState['chapterPlans'][number] = isClimax
      ? {
          chapter: ch,
          objective: `第${volume.index}卷收束高潮：${volume.climax}`,
          beats: [`围绕「${volume.goal}」完成本卷关键节点`, `推动关系进入「${volume.relationshipStage}」`],
          requiredPayoffs: [volume.goal],
          disciplineBeat: beat,
        }
      : {
          chapter: ch,
          objective: `推进第${volume.index}卷「${volume.title}」：${volume.goal}`,
          beats: [
            beat === 'scene' ? '正面交锋并落实现场惩戒与情绪博弈' : beat === 'aftermath' ? '承接前情伤势余波、照料或记账拉锯' : '积累规则张力与试探冲突',
            `推动人物关系向「${volume.relationshipStage}」演变`,
          ],
          requiredPayoffs: [],
          disciplineBeat: beat,
        }
    workingPlans.push(plan)
    generated.push(plan)
  }
  return generated
}

export function advancedSerialPromptState(state: SerialState, chapter: number, maxChars?: number) {
  const context = serialPromptState(state, chapter, maxChars)
  return {
    ...context,
    pov: undefined,
    protagonist: undefined,
    chapterPlan: undefined,
    localArc: undefined,
    themeDirectives: undefined,
  }
}

function narrative(text: string): string {
  return text.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|\"[^\"]*\"|(?<!\w)'[^'\n]{2,}'(?!\w)/g, '')
}

export function detectExplicitPov(text: string): 'first' | 'third' | undefined {
  if (!text.trim()) return undefined
  const matches = [...text.matchAll(/(?:第一人[称稱]|一人称|\bfirst[- ]person\b|[“「"']?我[”」"']?视角|[「『]?私[」』]?視点)|(第三人[称稱]|三人称|\bthird[- ]person\b)/gi)]
  if (matches.length === 0) return undefined
  const last = matches[matches.length - 1]
  return last[1] ? 'third' : 'first'
}

function countNarrationPov(text: string, protagonist?: string) {
  const prose = narrative(text)
  const zhFirst = (prose.match(/(?:我(?:的|们|們|想|看|听|聽|知|说|說|站|走|手|心|把|抬|低|又|没|沒|不|在|是|被|能|要|只|还|還|忽|终|終|感|身|闭|閉|睁|睜|转|轉|坐|起|记|記|自己|们)|(?<![自忘敌敵你他她])我(?=[，,。；;：:\s\n]))/g) || []).length
  const jaFirst = (prose.match(/(?:私|僕|俺)(?=は|が|の|を|に|も|と|で|へ|[、。])/g) || []).length
  const enFirst = (prose.match(/\b(?:I|me|my|mine|we|us|our|ours)\b/gi) || []).length
  const protagonistMatches = protagonist && protagonist !== '主角' && protagonist !== '未指定'
    ? (prose.match(new RegExp(escapeRegExp(protagonist), 'g')) || []).length
    : 0
  const zhThird = (prose.match(/[她他](?:的|想|看|听|聽|知|说|說|站|走|手|心|把|抬|低|又|没|沒|不|在|是|被|能|要|只|还|還|忽|终|終|感|身|闭|閉|睁|睜|转|轉|坐|起|记|記|点头|點頭|转身|轉身|开口|開口|没有|沒有)/g) || []).length
  const jaThird = (prose.match(/(?:彼|彼女)(?=は|が|の|を|に|も|と|で|へ|[、。])/g) || []).length
  const enThird = (prose.match(/\b(?:he|she|him|his|her|they|them|their)\b/gi) || []).length
  return {
    prose,
    first: zhFirst + jaFirst + enFirst,
    third: protagonistMatches + zhThird + jaThird + enThird,
  }
}

/** Detect an unambiguous narrative perspective from prose narration outside quotes. */
export function detectNarrativePov(text: string, allowShortOpening = false): 'first' | 'third' | undefined {
  if (!text.trim()) return undefined
  const { prose, first, third } = countNarrationPov(text)
  const broadZhFirst = (prose.match(/(?<![自忘敵敌你])我(?![国國军軍方们們])/g) || []).length
  const broadZhThird = (prose.match(/(?:彼女|彼女が|[她]|(?<!其)他(?![人日乡国國年时時方边邊]))(?=[\u4e00-\u9fa5，,。；;])/g) || []).length
  const effectiveFirst = Math.max(first, broadZhFirst)
  const effectiveThird = Math.max(third, broadZhThird)
  if (allowShortOpening) {
    if (effectiveFirst >= 1 && effectiveThird === 0) return 'first'
    if (effectiveThird >= 2 && effectiveFirst === 0) return 'third'
  }
  if (effectiveFirst >= 2 && (effectiveThird < 6 || effectiveFirst * 5 >= effectiveThird)) return 'first'
  if (effectiveThird >= 4 && effectiveFirst === 0) return 'third'
  if (effectiveThird >= 8 && effectiveFirst <= 1) return 'third'
  return undefined
}

export function defaultSerialState(
  opening: string,
  premise: string,
  advanced = false,
  options?: { includeDefaultPlans?: boolean; worldRules?: WorldRule[]; spGenre?: boolean; bookArc?: BookArc; volumes?: VolumePlan[] },
): SerialState {
  if (advanced) {
    const combined = `${opening}\n${premise}`
    const inferredPov = detectExplicitPov(combined) ?? (opening.trim() ? detectNarrativePov(opening, true) : undefined)
    const protagonist = /(?:主角|主人公|姓名)[：:]\s*([^\s，,。；;\n]{2,16})/.exec(premise)?.[1] || '主角'
    const state = serialStateWithPlans(inferredPov ?? 'third', protagonist, '未指定', [], {
      bookArc: options?.bookArc,
      volumes: options?.volumes,
    })
    if (inferredPov) state.povConfirmed = true
    if (options?.worldRules?.length) state.worldRules = options.worldRules.slice(0, 20)
    return state
  }
  const narration = narrative(opening)
  const pov = /我|\b(?:I|me|my|mine|we|us|our|ours)\b|(?:私|僕|俺)(?=は|が|の|を)/i.test(narration) ? 'first' : 'third'
  const protagonist = /(?:主角|主人公|姓名)[：:]\s*([\u4e00-\u9fa5]{2,4})/.exec(premise)?.[1] || '主角'
  const fallbackPlans = options?.spGenre ? defaultDisciplineChapterPlans : defaultChapterPlans
  const state = options?.includeDefaultPlans
    ? initialSerialState(pov, protagonist, defaultArcGoal, fallbackPlans, {
        bookArc: options?.bookArc,
        volumes: options?.volumes,
      })
    : serialStateWithPlans(pov, protagonist, defaultArcGoal, [], {
        bookArc: options?.bookArc,
        volumes: options?.volumes,
      })
  state.themeDirectives = extractThemeDirectives(premise)
  if (options?.worldRules?.length) state.worldRules = options.worldRules.slice(0, 20)
  return state
}

/** Render the current plan as pacing guidance for prose generation. */
export function formatChapterPlanForWriting(
  state: SerialState,
  chapter: number,
  options?: {
    isWeakReference?: boolean
    overriddenByLatest?: boolean
    continuationPlan?: SerialState['chapterPlans'][number]
    locale?: string
    negatesPunishment?: boolean
  },
): string {
  const plan = options?.continuationPlan ?? state.chapterPlans.find(item => item.chapter === chapter)
  if (!plan) return ''

  const locale = options?.locale === 'zh-TW' || options?.locale === 'en' || options?.locale === 'ja' ? options.locale : 'zh'
  const heading = (() => {
    if (locale === 'zh-TW') {
      if (options?.continuationPlan) return '[本次續寫調整後的計劃（已寫出的節拍無需重寫）]'
      if (options?.overriddenByLatest) return '[原章節奏計劃（弱參考——作者已給出明確指令；已被最新續寫指示覆蓋，衝突處一律以最新續寫指示為準）]'
      if (options?.isWeakReference) return '[參考節奏計劃（弱參考——作者已給出明確指令）]'
      return `[第${chapter}章節奏計劃]`
    }
    if (locale === 'en') {
      if (options?.continuationPlan) return '[Adjusted continuation plan (do not rewrite already-covered beats)]'
      if (options?.overriddenByLatest) return '[Original chapter pacing plan (weak reference only — overridden by latest continuation instruction; latest instruction always wins)]'
      if (options?.isWeakReference) return '[Reference pacing plan (weak reference — author gave explicit directions)]'
      return `[Chapter ${chapter} Pacing Plan]`
    }
    if (locale === 'ja') {
      if (options?.continuationPlan) return '【今回の書き継ぎ用調整済み計画（既述のビートは書き直し不要）】'
      if (options?.overriddenByLatest) return '【元の章構成計画（弱参照——最新の書き継ぎ指示で上書き済み。競合時は最新指示を最優先）】'
      if (options?.isWeakReference) return '【参考構成計画（弱参照——作者の明確な指示を優先）】'
      return `【第${chapter}章 展開計画】`
    }
    if (options?.continuationPlan) return '[本次续写调整后的计划（已写出的节拍无需重写）]'
    if (options?.overriddenByLatest) return '[原章节奏计划（弱参考——作者已给出明确指令；已被最新续写指示覆盖，冲突处一律以最新续写指示为准）]'
    if (options?.isWeakReference) return '[参考节奏计划（弱参考——作者已给出明确指令）]'
    return `[第${chapter}章节奏计划]`
  })()

  const goalLabel = locale === 'zh-TW' ? '章節目標：' : locale === 'en' ? 'Chapter objective: ' : locale === 'ja' ? '章目標：' : '章节目标：'
  const beatsLabel = locale === 'zh-TW' ? '關鍵節拍：' : locale === 'en' ? 'Key beats:' : locale === 'ja' ? '主要ビート：' : '关键节拍：'
  const payoffLabel = locale === 'zh-TW' ? '計劃回收點：' : locale === 'en' ? 'Planned payoffs:' : locale === 'ja' ? '回収予定：' : '计划回收点：'

  const rawSpec = 'disciplineSpec' in plan ? plan.disciplineSpec : undefined
  const spec = rawSpec && (locale === 'zh' || locale === 'zh-TW') ? sanitizeDisciplineSpec(rawSpec) : rawSpec
  const specExtras = (labels: [string, string, string]) => [
    spec?.location && `\n- ${labels[0]}：${spec.location}`,
    spec?.tone && `\n- ${labels[1]}：${spec.tone}`,
    spec?.turningPoint && `\n- ${labels[2]}：${spec.turningPoint}`,
  ].filter(Boolean).join('')
  const specBlock = spec && !options?.overriddenByLatest && !options?.negatesPunishment
    ? locale === 'zh-TW'
      ? `[本章懲戒執行規格（明確落地，不可概括略過或降級）]\n- 誘因：${spec.trigger}\n- 刑具：${spec.implement}\n- 暴露與姿勢：${spec.exposureAndPosition}\n- 落刑節奏：${spec.intensityArc}\n- 訓話切入：${spec.lectureAngle}\n- 懲後留痕：${spec.aftermathState}${specExtras(['場景地點','施罰者情緒基調','本場轉折'])}`
      : locale === 'en'
        ? `[Chapter Discipline Execution Spec (Concrete Execution Required — Do Not Summarize or Downgrade)]\n- Trigger: ${spec.trigger}\n- Implement: ${spec.implement}\n- Exposure & Posture: ${spec.exposureAndPosition}\n- Intensity Arc: ${spec.intensityArc}\n- Lecture Angle: ${spec.lectureAngle}\n- Aftermath State: ${spec.aftermathState}${specExtras(['Location', 'Punisher Tone', 'Turning Point'])}`
        : locale === 'ja'
          ? `【本章の処罰実行スペック（省略・緩和禁止・具体的に描写すること）】\n- 契機：${spec.trigger}\n- 道具：${spec.implement}\n- 露出と体勢：${spec.exposureAndPosition}\n- 打撃の緩急：${spec.intensityArc}\n- 説諭の切り口：${spec.lectureAngle}\n- 事後の痕跡・変化：${spec.aftermathState}${specExtras(['場所', '罰する側の感情の基調', 'この場面の転機'])}`
          : `[本章惩戒执行规格（明确落地，不可概括略过或降级）]\n- 诱因：${spec.trigger}\n- 刑具：${spec.implement}\n- 暴露与姿势：${spec.exposureAndPosition}\n- 落刑节奏：${spec.intensityArc}\n- 训话切入：${spec.lectureAngle}\n- 惩后留痕：${spec.aftermathState}${specExtras(['场景地点', '施罚者情绪基调', '本场转折'])}`
    : ''

  return [
    heading,
    `${goalLabel}${plan.objective}`,
    `${beatsLabel}\n${plan.beats.map((beat, index) => `${index + 1}. ${beat}`).join('\n')}`,
    plan.requiredPayoffs.length ? `${payoffLabel}\n${plan.requiredPayoffs.map(payoff => `- ${payoff}`).join('\n')}` : '',
    specBlock,
  ].filter(Boolean).join('\n')
}

function evidenceInText(item: Evidence, chapter: number, text: string): boolean {
  return item.chapter === chapter && text.includes(item.quote)
}

// An extraction is a delta. Missing entries never erase established book facts.
export function mergeSerialState(previous: SerialState, proposed: SerialState, chapter: number, content: string): { state: SerialState; issues: ContinuityIssue[] } {
  const issues: ContinuityIssue[] = []
  const next = structuredClone(previous)
  if (proposed.pov !== previous.pov || proposed.protagonist !== previous.protagonist) issues.push({ code: 'BOOK_IDENTITY_CHANGED', detail: '叙述人称或主角被改动', blocking: false })
  if (chapter !== previous.lastReviewedChapter + 1) issues.push({ code: 'OUT_OF_ORDER', detail: '记忆章节不连续', blocking: false })
  for (const item of proposed.chapterPlans) {
    const old = next.chapterPlans.find(plan => plan.chapter === item.chapter)
    if (old && JSON.stringify(old) !== JSON.stringify(item)) issues.push({ code: 'PLAN_CHANGED', detail: `第${item.chapter}章计划被改写`, blocking: false })
    else if (!old && item.chapter > chapter) next.chapterPlans.push(item)
  }
  const mergeFacts = (field: 'facts' | 'timeline' | 'unresolved') => {
    const map = new Map(next[field].map(item => [item.key, item]))
    for (const item of proposed[field]) {
      // Resolved threads cannot be reopened by a duplicate extraction entry.
      if (field === 'unresolved' && next.resolvedThreads.some(thread => thread.key === item.key)) continue
      const old = map.get(item.key)
      if (old && old.value === item.value) continue
      if (!evidenceInText(item.evidence, chapter, content)) { issues.push({ code: 'UNSUPPORTED_FACT', detail: `${field}: ${item.key}`, evidence: item.evidence.quote, blocking: false }); continue }
      // Open questions evolve as the investigation progresses. Their current
      // status may change with chapter evidence; established facts stay immutable.
      if (field !== 'unresolved' && old && old.value !== item.value) { issues.push({ code: 'FACT_CONFLICT', detail: `${item.key}: ${old.value} → ${item.value}`, evidence: item.evidence.quote, blocking: true }); continue }
      map.set(item.key, item)
    }
    next[field] = [...map.values()]
  }
  mergeFacts('facts'); mergeFacts('timeline')
  for (const item of proposed.resolvedThreads) {
    if (next.resolvedThreads.some(old => old.key === item.key)) continue
    const open = next.unresolved.find(point => point.key === item.key)
    if (!open || open.value !== item.value || JSON.stringify(open.evidence) !== JSON.stringify(item.openedBy)) {
      issues.push({ code: 'UNKNOWN_THREAD_RESOLUTION', detail: item.key, blocking: false }); continue
    }
    if (!evidenceInText(item.resolvedBy, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_THREAD_RESOLUTION', detail: item.key, evidence: item.resolvedBy.quote, blocking: false }); continue
    }
    next.unresolved = next.unresolved.filter(point => point.key !== item.key)
    next.resolvedThreads.push(item)
  }
  // Resolve against the original open question before applying status updates,
  // so openedBy retains its original provenance when both occur in one delta.
  mergeFacts('unresolved')
  const names = new Map<string, string>()
  for (const item of next.characters) for (const name of [item.name, ...item.aliases]) names.set(name, item.id)
  for (const item of proposed.characters) {
    const old = next.characters.find(character => character.id === item.id)
    if (old && old.name !== item.name) { issues.push({ code: 'NAME_CONFLICT', detail: `${old.name}被改为${item.name}`, evidence: item.evidence.quote, blocking: false }); continue }
    if (old && old.role === item.role && item.aliases.every(alias => old.aliases.includes(alias)) && !item.physicalState && !item.mentalState) continue
    if (!evidenceInText(item.evidence, chapter, content)) { issues.push({ code: 'UNSUPPORTED_IDENTITY', detail: item.name, blocking: false }); continue }
    if (item.aliases.some(alias => !old?.aliases.includes(alias) && !content.includes(alias))) { issues.push({ code: 'UNSUPPORTED_ALIAS', detail: item.name, blocking: false }); continue }
    const collision = [item.name, ...item.aliases].find(name => names.has(name) && names.get(name) !== item.id)
    if (collision) { issues.push({ code: 'ALIAS_CONFLICT', detail: `${collision}指向不同角色`, blocking: false }); continue }
    if (old && old.role !== item.role) { issues.push({ code: 'ROLE_CONFLICT', detail: `${item.name}身份改变: ${old.role} → ${item.role}`, evidence: item.evidence.quote, blocking: false }); continue }
    if (!old) next.characters.push({ ...item, aliasEvidence: Object.fromEntries(item.aliases.map(alias => [alias, item.evidence])) })
    else {
      old.aliasEvidence ||= {}
      for (const alias of item.aliases) if (!old.aliases.includes(alias)) old.aliasEvidence[alias] = item.evidence
      old.aliases = [...new Set([...old.aliases, ...item.aliases])]
      if (item.physicalState) old.physicalState = item.physicalState
      if (item.mentalState) old.mentalState = item.mentalState
      if (item.physicalState || item.mentalState) old.stateEvidence = item.evidence
    }
    for (const name of [item.name, ...item.aliases]) names.set(name, item.id)
  }
  const promises = new Map(next.promises.map(item => [item.id, item]))
  for (const item of proposed.promises) {
    const old = promises.get(item.id)
    if (old && old.description === item.description && old.dueChapter === item.dueChapter &&
      (!item.resolvedBy || JSON.stringify(item.resolvedBy) === JSON.stringify(old.resolvedBy))) continue
    if (old?.resolvedBy && item.resolvedBy && JSON.stringify(old.resolvedBy) !== JSON.stringify(item.resolvedBy)) {
      issues.push({ code: 'PROMISE_RESOLUTION_CONFLICT', detail: item.id, evidence: item.resolvedBy.quote, blocking: false }); continue
    }
    if ((!old && !evidenceInText(item.evidence, chapter, content)) || (item.resolvedBy && !evidenceInText(item.resolvedBy, chapter, content))) { issues.push({ code: 'UNSUPPORTED_PROMISE', detail: item.description, blocking: false }); continue }
    if (old && (old.description !== item.description || old.dueChapter !== item.dueChapter)) { issues.push({ code: 'PROMISE_CONFLICT', detail: item.id, blocking: false }); continue }
    promises.set(item.id, old ? { ...old, resolvedBy: old.resolvedBy || item.resolvedBy } : item)
  }
  next.promises = [...promises.values()]
  next.promises = reconcileExplicitCommitments(next, chapter, content).promises
  if (proposed.localArc.resolvedBy && JSON.stringify(proposed.localArc.resolvedBy) !== JSON.stringify(previous.localArc.resolvedBy)) {
    if (evidenceInText(proposed.localArc.resolvedBy, chapter, content)) next.localArc.resolvedBy = proposed.localArc.resolvedBy
    else issues.push({ code: 'UNSUPPORTED_ARC_PAYOFF', detail: previous.localArc.goal, blocking: false })
  }
  for (const item of next.promises) if (!item.resolvedBy && item.dueChapter <= chapter) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, evidence: item.evidence.quote, blocking: false })
  if (hasRequiredLocalArc(next) && chapter >= next.localArc.dueChapter && !next.localArc.resolvedBy) issues.push({ code: 'LOCAL_ARC_OPEN', detail: next.localArc.goal, blocking: false })
  // Theme directives are author-defined and must never be lost during merge.
  if (next.themeDirectives.length === 0 && previous.themeDirectives.length > 0) {
    next.themeDirectives = previous.themeDirectives
  }
  // World rules: merge by id, premise-sourced rules are immutable.
  next.worldRules = mergeWorldRules(previous.worldRules, proposed.worldRules)

  // Discipline log: upsert by id, require verbatim chapter evidence for new/changed entries.
  const prevDiscipline = new Map((previous.disciplineLog ?? []).map(item => [item.id, item]))
  const validDiscipline = (proposed.disciplineLog ?? []).filter(item => {
    const old = prevDiscipline.get(item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) return true
    if (!evidenceInText(item.evidence, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_DISCIPLINE_LOG', detail: item.id, evidence: item.evidence.quote, blocking: false })
      return false
    }
    return true
  })
  next.disciplineLog = mergeDisciplineLog(previous.disciplineLog ?? [], validDiscipline)

  // Injuries: upsert by id, sticky healedBy closure.
  const prevInjuries = new Map((previous.injuries ?? []).map(item => [item.id, item]))
  const validInjuries = (proposed.injuries ?? []).filter(item => {
    const old = prevInjuries.get(item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) return true
    if (!old && !evidenceInText(item.evidence, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_INJURY', detail: item.id, evidence: item.evidence.quote, blocking: false })
      return false
    }
    if (old?.healedBy && item.healedBy && JSON.stringify(old.healedBy) !== JSON.stringify(item.healedBy)) {
      issues.push({ code: 'INJURY_RESOLUTION_CONFLICT', detail: item.id, evidence: item.healedBy.quote, blocking: false })
      return false
    }
    if (item.healedBy && !old?.healedBy && !evidenceInText(item.healedBy, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_INJURY_HEALING', detail: item.id, evidence: item.healedBy.quote, blocking: false })
      return false
    }
    return true
  })
  next.injuries = mergeInjuries(previous.injuries ?? [], validInjuries)

  // House rules: upsert by id, append-only verified violations.
  const prevHouseRules = new Map((previous.houseRules ?? []).map(item => [item.id, item]))
  const validHouseRules = (proposed.houseRules ?? []).flatMap(item => {
    const old = prevHouseRules.get(item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) return [item]
    if (!old && !evidenceInText(item.evidence, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_HOUSE_RULE', detail: item.id, evidence: item.evidence.quote, blocking: false })
      return []
    }
    const oldViolationKeys = new Set((old?.violations ?? []).map(v => `${v.chapter}::${v.evidence.quote}`))
    const validViolations = (item.violations ?? []).filter(v => {
      if (oldViolationKeys.has(`${v.chapter}::${v.evidence.quote}`)) return true
      if (!evidenceInText(v.evidence, chapter, content)) {
        issues.push({ code: 'UNSUPPORTED_RULE_VIOLATION', detail: item.id, evidence: v.evidence.quote, blocking: false })
        return false
      }
      return true
    })
    return [{ ...item, violations: validViolations }]
  })
  next.houseRules = mergeHouseRules(previous.houseRules ?? [], validHouseRules)

  // Pending punishments: upsert by id, sticky resolvedBy closure.
  const prevPending = new Map((previous.pendingPunishments ?? []).map(item => [item.id, item]))
  const validPending = (proposed.pendingPunishments ?? []).filter(item => {
    const old = prevPending.get(item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) return true
    if (!old && !evidenceInText(item.evidence, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_PENDING_PUNISHMENT', detail: item.id, evidence: item.evidence.quote, blocking: false })
      return false
    }
    if (old?.resolvedBy && item.resolvedBy && JSON.stringify(old.resolvedBy) !== JSON.stringify(item.resolvedBy)) {
      issues.push({ code: 'PENDING_PUNISHMENT_RESOLUTION_CONFLICT', detail: item.id, evidence: item.resolvedBy.quote, blocking: false })
      return false
    }
    if (item.resolvedBy && !old?.resolvedBy && !evidenceInText(item.resolvedBy, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_PENDING_RESOLUTION', detail: item.id, evidence: item.resolvedBy.quote, blocking: false })
      return false
    }
    return true
  })
  next.pendingPunishments = mergePendingPunishments(previous.pendingPunishments ?? [], validPending)

  // Relationships: upsert by id, require lastShift evidence in current chapter when updated.
  const prevRels = new Map((previous.relationships ?? []).map(item => [item.id, item]))
  const validRels = (proposed.relationships ?? []).filter(item => {
    const old = prevRels.get(item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) return true
    if (!evidenceInText(item.lastShift, chapter, content)) {
      issues.push({ code: 'UNSUPPORTED_RELATIONSHIP_SHIFT', detail: item.id, evidence: item.lastShift.quote, blocking: false })
      return false
    }
    return true
  })
  next.relationships = mergeRelationships(previous.relationships ?? [], validRels)

  if (!issues.some(item => item.blocking)) next.lastReviewedChapter = chapter
  return { state: next, issues }
}

export function inspectChapter(content: string, previous: SerialState, chapter: number, priorContents: string[] = [], advanced = false): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  const { prose, first, third } = countNarrationPov(content, previous.protagonist)
  // Pronoun counts can flag a perspective change, but cannot establish that it violates an author requirement.
  if (!advanced && previous.pov === 'first' && third >= 8 && third > first * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章可能改用了第三人称`, blocking: false })
  if (!advanced && previous.pov === 'third' && first >= 8 && first > third * 2) issues.push({ code: 'POV_SWITCH', detail: `第${chapter}章可能改用了第一人称`, blocking: false })
  for (const { code, detail, evidence } of inspectProseDates(content, priorContents.at(-1))) {
    issues.push({ code, detail, evidence, blocking: false })
  }
  const paragraphs = prose.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)
  const previousParagraphs = new Set(priorContents.flatMap(text => narrative(text).split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length >= 45)))
  for (const paragraph of paragraphs) if (previousParagraphs.has(paragraph)) { issues.push({ code: 'REPEATED_PARAGRAPH', detail: '整段正文与前章重复', evidence: paragraph.slice(0, 100), blocking: false }); break }
  if (!advanced && !previous.chapterPlans.some(plan => plan.chapter === chapter)) issues.push({ code: 'MISSING_CHAPTER_PLAN', detail: `第${chapter}章没有逐章计划`, blocking: false })
  for (const directive of (advanced ? [] : previous.themeDirectives).filter(d => d.frequency === 'every')) {
    const keywords = themeDirectiveContentKeywords(directive.id)
    if (keywords.length > 0 && !keywords.some(kw => content.includes(kw))) {
      issues.push({ code: 'MISSING_THEME_DIRECTIVE', detail: directive.description, blocking: false })
    }
  }
  return issues
}

function escapeRegExp(text: string): string { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

export function planContext(state: SerialState, chapter: number, maxChars?: number): string {
  const plan = state.chapterPlans.find(item => item.chapter === chapter)
  if (!plan) throw new Error(`Missing plan for chapter ${chapter}`)
  return JSON.stringify(serialPromptState(state, chapter, maxChars))
}

export function auditSerialBook(state: SerialState, chapters: string[]): ContinuityIssue[] {
  const issues: ContinuityIssue[] = []
  if (chapters.length !== state.lastReviewedChapter) issues.push({ code: 'CHAPTER_COUNT_MISMATCH', detail: '正文与记忆章节数不一致', blocking: false })
  chapters.forEach((content, index) => issues.push(...inspectChapter(content, state, index + 1, chapters.slice(0, index))))
  const check = (item: Evidence, label: string) => {
    if (!chapters[item.chapter - 1]?.includes(item.quote)) issues.push({ code: 'BROKEN_EVIDENCE', detail: label, evidence: item.quote, blocking: false })
  }
  for (const item of [...state.characters, ...state.facts, ...state.timeline, ...state.unresolved]) check(item.evidence, '全书事实证据不在正文中')
  for (const item of state.resolvedThreads) { check(item.openedBy, `线索提出：${item.key}`); check(item.resolvedBy, `线索解决：${item.key}`) }
  for (const item of state.characters) if (item.stateEvidence) check(item.stateEvidence, `角色状态：${item.name}`)
  for (const item of state.characters) for (const [alias, source] of Object.entries(item.aliasEvidence || {})) check(source, `角色别名：${alias}`)
  for (const item of state.promises) {
    check(item.evidence, `承诺：${item.description}`)
    if (item.resolvedBy) check(item.resolvedBy, `承诺兑现：${item.description}`)
    else if (item.dueChapter <= chapters.length) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: false })
  }
  chapters.forEach((content, index) => {
    for (const candidate of explicitCommitments(content, index + 1)) if (!commitmentAlreadyTracked(candidate, state.promises)) {
      issues.push({ code: 'UNTRACKED_COMMITMENT', detail: candidate.description, evidence: candidate.evidence.quote, blocking: false })
    }
  })
  if (state.localArc.resolvedBy) check(state.localArc.resolvedBy, `局部目标：${state.localArc.goal}`)
  else if (hasRequiredLocalArc(state) && state.localArc.dueChapter <= chapters.length) issues.push({ code: 'LOCAL_ARC_OPEN', detail: state.localArc.goal, blocking: false })
  for (const item of state.disciplineLog ?? []) check(item.evidence, `惩罚记录：${item.id}`)
  for (const item of state.injuries ?? []) {
    check(item.evidence, `伤势记录：${item.id}`)
    if (item.healedBy) check(item.healedBy, `伤势痊愈：${item.id}`)
  }
  for (const item of state.houseRules ?? []) {
    check(item.evidence, `家规：${item.rule}`)
    for (const v of item.violations) check(v.evidence, `违规记录：${item.rule}`)
  }
  for (const item of state.pendingPunishments ?? []) {
    check(item.evidence, `待执行惩罚：${item.description}`)
    if (item.resolvedBy) check(item.resolvedBy, `惩罚结清：${item.description}`)
  }
  for (const item of state.relationships ?? []) check(item.lastShift, `关系变化：${item.pair.join(' / ')}`)
  return issues
}

export function auditSerialChapter(state: SerialState, chapter: number, content: string, priorContent = '', advanced = false): ContinuityIssue[] {
  const issues = inspectChapter(content, state, chapter, priorContent ? [priorContent] : [], advanced)
  const check = (source: Evidence | undefined, label: string) => {
    if (source?.chapter === chapter && !content.includes(source.quote)) issues.push({ code: 'BROKEN_EVIDENCE', detail: label, evidence: source.quote, blocking: false })
  }
  for (const item of [...state.characters, ...state.facts, ...state.timeline, ...state.unresolved]) check(item.evidence, '全书事实证据不在正文中')
  for (const item of state.characters) {
    check(item.stateEvidence, `角色状态：${item.name}`)
    for (const source of Object.values(item.aliasEvidence || {})) check(source, `角色别名：${item.name}`)
  }
  for (const item of state.promises) {
    check(item.evidence, `承诺：${item.description}`)
    check(item.resolvedBy, `承诺兑现：${item.description}`)
    if (!item.resolvedBy && item.dueChapter <= chapter) issues.push({ code: 'OVERDUE_PROMISE', detail: item.description, blocking: false })
  }
  for (const item of state.resolvedThreads) { check(item.openedBy, item.key); check(item.resolvedBy, item.key) }
  check(state.localArc.resolvedBy, state.localArc.goal)
  for (const candidate of explicitCommitments(content, chapter)) if (!commitmentAlreadyTracked(candidate, state.promises)) {
    issues.push({ code: 'UNTRACKED_COMMITMENT', detail: candidate.description, evidence: candidate.evidence.quote, blocking: false })
  }
  for (const item of state.disciplineLog ?? []) check(item.evidence, `惩罚记录：${item.id}`)
  for (const item of state.injuries ?? []) {
    check(item.evidence, `伤势记录：${item.id}`)
    check(item.healedBy, `伤势痊愈：${item.id}`)
  }
  for (const item of state.houseRules ?? []) {
    check(item.evidence, `家规：${item.rule}`)
    for (const v of item.violations) check(v.evidence, `违规记录：${item.rule}`)
  }
  for (const item of state.pendingPunishments ?? []) {
    check(item.evidence, `待执行惩罚：${item.description}`)
    check(item.resolvedBy, `惩罚结清：${item.description}`)
  }
  for (const item of state.relationships ?? []) check(item.lastShift, `关系变化：${item.pair.join(' / ')}`)
  return issues
}
