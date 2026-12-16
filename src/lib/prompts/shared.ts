import type { Locale, PromptVariant } from './types'
import type { DisciplineLogEntry, DisciplineSpec } from '../serial-continuity-schema'
import { sanitizeDisciplineSpec } from '../serial-continuity-delta'
import { selectNextDisciplineStructure } from './discipline-structures'
import { punishmentBriefLines } from './discipline-brief'
import { getLocaleRules, renderCoreRules } from './rules/index'

export function normalizePromptLocale(locale?: string): Locale {
  if (locale === 'zh-TW' || locale === 'en' || locale === 'ja') return locale
  return 'zh'
}

const OUTPUT_LANGUAGE_NAMES: Record<Locale, Record<Locale, string>> = {
  zh: { zh: '简体中文', 'zh-TW': '繁体中文', en: '英文', ja: '日文' },
  'zh-TW': { zh: '簡體中文', 'zh-TW': '繁體中文', en: '英文', ja: '日文' },
  en: { zh: 'Simplified Chinese', 'zh-TW': 'Traditional Chinese', en: 'English', ja: 'Japanese' },
  ja: { zh: '簡体字中国語', 'zh-TW': '繁体字中国語', en: '英語', ja: '日本語' },
}

export function getGlobalWritingBaseline(
  localeInput?: string,
  options?: { mode?: 'standard' | 'advanced'; outputLanguage?: string },
): string {
  const locale = normalizePromptLocale(localeInput)
  const mode = options?.mode ?? 'standard'
  const outLang = normalizePromptLocale(options?.outputLanguage ?? locale)
  const langName = OUTPUT_LANGUAGE_NAMES[locale][outLang]
  return renderCoreRules(locale, mode, langName)
}

export function getDisciplineCraftGuidance(
  localeInput?: string,
  options?: {
    recentDisciplineLog?: Pick<DisciplineLogEntry, 'structure' | 'chapter'>[]
    sequence?: number
    requireExecution?: boolean
  },
): string {
  const locale = normalizePromptLocale(localeInput)
  const requireExecution = Boolean(options?.requireExecution)
  const suggested = selectNextDisciplineStructure(options?.recentDisciplineLog, options?.sequence ?? 1, undefined, {
    requireExecution,
  })
  const rules = getLocaleRules(locale)
  const heading = requireExecution ? rules.craft.headingExecute : rules.craft.headingOptional
  const lines = [
    heading,
    rules.craft.structure(suggested.labels[locale], suggested.outlines[locale], !requireExecution),
    `- ${rules.craft.sceneGoals}`,
    !requireExecution ? `- ${rules.craft.optionalNote}` : '',
  ].filter(Boolean)
  return lines.join('\n')
}

export function getEditorialDisciplineRule(localeInput?: string): string {
  return getLocaleRules(normalizePromptLocale(localeInput)).editorial
}

export function getVariantDirective(variant?: PromptVariant, localeInput?: string): string {
  if (!variant) return ''
  const locale = normalizePromptLocale(localeInput)
  if (locale === 'zh-TW') {
    if (variant === 'psychology') return '側重羞恥與情緒崩潰：細膩刻畫受罰者在對峙、等候或暴露下的心理羞恥、掙扎防線動搖與破防瞬間，同時自然推進情節。'
    if (variant === 'action') return '側重規矩與痛感：強調規矩執行的壓迫調度、具體動作細節與真實痛覺／生理反應（涉及懲戒或暴露時直白寫實、不概括略過），同時自然推進情節。'
    return '側重溫存與安撫：側重衝突或懲戒後的低聲安撫、細緻照料、情緒餘波與信任修復，借具體的肢體關切與克制對話推進情節（若無明確體罰要求則不硬塞懲戒）。'
  }
  if (locale === 'en') {
    if (variant === 'psychology') return 'Focus on shame and emotional breakdown: explore internal dread, humiliation, pride straining under pressure, and the breaking point of emotional defenses while moving the scene forward.'
    if (variant === 'action') return 'Focus on rules and physical sensation: emphasize authoritative rule enforcement, concrete physical staging, tactile sting, and visceral bodily reactions in plain vernacular without skipping the process.'
    return 'Focus on warmth and reassurance: emphasize post-conflict or interlude care, steady reassurance, physical tending, and quiet trust repair through concrete actions and restrained dialogue without forcing extra punishment.'
  }
  if (locale === 'ja') {
    if (variant === 'psychology') return '羞恥と心が折れる瞬間を重視：対峙や待ち時間、露出に伴う羞恥心と葛藤、必死に保っていたプライドや心の防壁が揺らぎ崩れる心理の機微を丁寧に描きつつ展開を進めてください。'
    if (variant === 'action') return 'お仕置きと痛みを重視：規律の執行に伴う具体的な動作配置、道具の感触、痛覚とリアルな生理反応を直接的な口語で省略せず描写しつつ展開を進めてください。'
    return '温もりと癒やしを重視：衝突や緊張の後の穏やかな気遣い、手当て、感情の余韻と信頼関係の修復を、具体的な所作と抑制された対話で描きつつ物語を進めてください（指示がなければ無理に体罰を入れないこと）。'
  }
  if (variant === 'psychology') return '侧重羞耻与破防：细腻刻画受罚者在高压对峙、等候或暴露下的心理羞耻、难堪挣扎与情绪防线崩溃的层次变化，同时自然推进情节。'
  if (variant === 'action') return '侧重规矩与痛感：突出规矩尺度的压迫执行、具体动作调度与具象感官痛感（涉及惩戒或暴露时用自然白话写实写透触感与生理反应，绝不概括略过），同时自然推进情节。'
  return '侧重温存与安抚：着重冲突间隙或事后的低声安抚、细致照料、情绪余波与关系修复，通过克制具体的动作和对话传递关切并推进情节（若无明确惩罚指令则不硬塞体罚）。'
}

const PRESET_BOILERPLATE_LINES = [
  /^\s*【纯训诫声明】[^\n]*$/gm,
  /^\s*【純訓誡聲明】[^\n]*$/gm,
  /^\s*\[Strictly Non-Sexual Discipline\][^\n]*$/gm,
  /^\s*\[Non-Sexual Discipline\][^\n]*$/gm,
  /^\s*【純粋なお仕置き宣言】[^\n]*$/gm,
  /^\s*全书连载期间均应保持以上核心设定与文风基调；具体每章情节走向以当前章作者指令与剧情发展为准。\s*$/gm,
  /^\s*全書連載期間均應保持以上核心設定與文風基調；具體每章情節走向以當前章作者指令與劇情發展為準。\s*$/gm,
  /^\s*Maintain this premise and tone across the series,[^\n]*$/gm,
  /^\s*連載全体を通じて上記の設定と作風を維持しつつ[^\n]*$/gm,
]

export function stripPresetBoilerplate(text?: string): string {
  if (!text) return ''
  let cleaned = text
  for (const pattern of PRESET_BOILERPLATE_LINES) {
    cleaned = cleaned.replace(pattern, '')
  }
  return cleaned.trim()
}

export const PUNISHMENT_INTENT_PATTERN = /训诫|管教|体罚|惩戒|惩罚|责罚|家法|门规|校规|打屁股|光屁股|光着屁股|挨打|脱裤|露臀|晾臀|晾晒|戒尺|藤条|木尺|皮带|板子|鞭打|罚站|罚跪|訓誡|懲罰|懲戒|體罰|責罰|脫褲|藤條|皮帶|punish|spank|discipline|corporal|paddle|cane|bare bottom|strip|expose|お仕置き|罰|体罰|折檻|尻叩き|懲戒/i

const PUNISHMENT_TARGET_ZH = '(?:惩罚|懲罰|训诫|訓誡|体罚|體罰|惩戒|懲戒|责罚|責罰|打屁股|光屁股|挨打|打手心|打板子|拍打|责打|責打|板打|鞭打|殴打|毆打|脱裤|脫褲|露臀|裸露|晾晒|晾曬|戒尺|藤条|藤條|皮带|皮帶|家法|打(?=[她他我人了啦吧啊。！？!?，,；;\\s]|$))'

export const NEGATES_PUNISHMENT_PATTERN = new RegExp(
  `(?:不要|不得|禁止|别|別|不写|不寫|不用|无需|無需|不必|不安排|不进行|不進行|暂不|暫不|先不|暂缓|暫緩|免去|免除|取消|跳过|跳過|省去|避免|勿|不再|没有|沒有|无|無)(?:\\s*(?:任何|一切|所有|全部|后续|後續|这些|這些|写|寫|安排|出现|出現|进行|進行|涉及)){0,3}\\s*${PUNISHMENT_TARGET_ZH}` +
  `|(?:只写|只寫|先写|先寫|先铺垫|先鋪墊|铺垫|鋪墊|侧重|側重|纯|純)\\s*(?:日常|相处|相處|对话|對話|谈心|談心|铺垫|鋪墊|生活|调查|調查|悬疑|懸念|推理|修复|修復|安抚|安撫|过渡|過渡)(?:[，,、\\s]|和|与|與|或)*(?:暂不|暫不|先不|不|不要|不安排|无|無|没有|沒有|避免|跳过|跳過)(?:\\s*(?:任何|一切|所有|全部|写|寫|安排|涉及|进行|進行)){0,3}\\s*${PUNISHMENT_TARGET_ZH}` +
  `|\\b(?:no|without|skip|defer|postpone|avoid|cancel|suspend|stop)\\s+(?:any\\s+|all\\s+)?(?:punishment|discipline|spanking|corporal\\s+punishment|stripping|exposure)\\b` +
  `|(?:お仕置き|罰|体罰|懲戒).{0,6}(?:なし|無し|不要|しない|控える|先送り|避ける)`,
  'i',
)

const FIRST_CHAPTER_ONLY_DEFERRAL = /(?:首章|第[一1]章|chapter\s*1|第1話).{0,24}(?:暂不|暫不|先不|不要|不得|禁止|免去|免除|不安排|不写|不寫|没有|沒有|无|無|defer|skip|without|しない|なし)/i

const NON_PUNISHMENT_TURN_PATTERN = /(?:只写|只寫|纯|純|改[为為成]|转[向入而]|轉[向入而]|仅|僅|侧重|側重)[^\n。！？；]{0,20}(?:日常|谈心|談心|聊天|吃晚饭|吃飯|喝茶|和解|温柔修复|溫柔修復|安抚|安撫|悬疑|懸念|推理|调查|調查|案件|生活琐事|工作交接|对话交锋|對話交鋒)|(?:\b(?:daily\s+life|slice\s+of\s+life|truce|reconciliation|mystery\s+only|dialogue\s+only|non-punishment)\b)|(?:日常のみ|対話のみ|和解|休戦)/i

const NON_DISCIPLINE_QUICK_STYLES = new Set(['dialogue', 'mystery', 'healing'])
const EXPLICIT_SP_ELEMENTS = new Set(['mirror', 'balcony', 'expose', 'bystander', 'public'])
const EXPLICIT_SP_TAGS = new Set(['naked', 'waiting', 'expose', 'verbal_shame', 'forced_apology', 'group_witness'])

function hasNegationInScope(text: string, sequence: number): boolean {
  if (!text.trim()) return false
  if (sequence > 1 && FIRST_CHAPTER_ONLY_DEFERRAL.test(text)) {
    const stripped = text.replace(new RegExp(FIRST_CHAPTER_ONLY_DEFERRAL.source, 'gi'), '')
    return NEGATES_PUNISHMENT_PATTERN.test(stripped)
  }
  return NEGATES_PUNISHMENT_PATTERN.test(text)
}

function hasNonPunishmentGenreSignal(text: string): boolean {
  if (!text.trim()) return false
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (PUNISHMENT_INTENT_PATTERN.test(line) && !NEGATES_PUNISHMENT_PATTERN.test(line)) return false
    if (NON_PUNISHMENT_TURN_PATTERN.test(line)) return true
  }
  return false
}

export function analyzeDisciplineContext(params: {
  creationMode?: string
  styleId?: string
  tagIds?: string[]
  elementIds?: string[]
  background?: string
  notes?: string
  reviewPreferences?: string
  chapterGoal?: string
  activeDirections?: string
  latestDirection?: string
  authorInstruction?: string
  sequence?: number
}): {
  negatesPunishment: boolean
  hasExplicitPunishmentIntent: boolean
  suppressDisciplineGuidance: boolean
} {
  const sequence = params.sequence ?? 1
  const cleanBackground = stripPresetBoilerplate(params.background)
  const latest = params.latestDirection?.trim() || ''
  const active = params.activeDirections?.trim() || ''
  const goal = params.chapterGoal?.trim() || ''
  const notes = params.notes?.trim() || ''
  const prefs = params.reviewPreferences?.trim() || ''
  const brief = params.authorInstruction?.trim() || ''
  const isAdvanced = params.creationMode === 'advanced' || Boolean(brief)

  // Check if the latest turn explicitly negates punishment or switches to a non-punishment scene
  const latestNegates = hasNegationInScope(latest, sequence) || hasNonPunishmentGenreSignal(latest)
  if (latestNegates) {
    return {
      negatesPunishment: true,
      hasExplicitPunishmentIntent: false,
      suppressDisciplineGuidance: true,
    }
  }

  // Check if the latest turn explicitly commands punishment (overrides earlier deferrals like "先铺垫日常")
  const latestRequestsPunishment = Boolean(latest && PUNISHMENT_INTENT_PATTERN.test(latest))
  if (latestRequestsPunishment) {
    return {
      negatesPunishment: false,
      hasExplicitPunishmentIntent: true,
      suppressDisciplineGuidance: false,
    }
  }

  // Check active chapter constraints, chapter goal, review preferences, notes, and clean background for negation
  const negatingScopeTexts = [active, goal, prefs, notes, cleanBackground].filter(Boolean)
  const scopedNegation = negatingScopeTexts.some(text => hasNegationInScope(text, sequence))
  if (scopedNegation) {
    return {
      negatesPunishment: true,
      hasExplicitPunishmentIntent: false,
      suppressDisciplineGuidance: true,
    }
  }

  // Check if current turn / preferences / goal / notes explicitly steer into a non-punishment genre without SP intent
  const nonPunishmentRedirect = [active, goal, prefs, notes].some(text => hasNonPunishmentGenreSignal(text))
  if (nonPunishmentRedirect) {
    return {
      negatesPunishment: true,
      hasExplicitPunishmentIntent: false,
      suppressDisciplineGuidance: true,
    }
  }

  const tagIds = params.tagIds ?? []
  const elementIds = params.elementIds ?? []
  const isNonDisciplineQuickStyle = Boolean(
    params.creationMode === 'quick' && params.styleId && NON_DISCIPLINE_QUICK_STYLES.has(params.styleId),
  )
  // For non-discipline quick styles (dialogue/mystery/healing), preset pairing/style descriptions
  // inside `background` must not force SP mode unless the user/turn explicitly requests it.
  const textSignalPool = isNonDisciplineQuickStyle
    ? [brief, notes, prefs, goal, active, latest].filter(Boolean).join('\n')
    : [brief, cleanBackground, notes, prefs, goal, active, latest].filter(Boolean).join('\n')
  const explicitTextIntent = PUNISHMENT_INTENT_PATTERN.test(textSignalPool)
  const explicitPunishment = Boolean(
    tagIds.some(id => EXPLICIT_SP_TAGS.has(id)) ||
    elementIds.some(id => EXPLICIT_SP_ELEMENTS.has(id)) ||
    explicitTextIntent,
  )

  if (isAdvanced || isNonDisciplineQuickStyle) {
    return {
      negatesPunishment: false,
      hasExplicitPunishmentIntent: explicitPunishment,
      suppressDisciplineGuidance: !explicitPunishment,
    }
  }

  // Standard tag/quick modes default to SP craft guidance (regardless of world tags like ancient/xianxia
  // or ordinary continuation directions), unless explicitly negated or redirected above.
  return {
    negatesPunishment: false,
    hasExplicitPunishmentIntent: explicitPunishment,
    suppressDisciplineGuidance: false,
  }
}

const HARD_CLAUSE_SPLIT = /[。！？!?；;\n]+/u
const EXCLUSION_OR_HARD_CONSTRAINT = /(?:不要|不得|禁止|别|別|避免|不能|严禁|嚴禁|暂不|暫不|先不|取消|跳过|跳過|免去|最后一句|最後一句|末句|第一句|首句|只写|只寫|专写|專寫|改为|改為|改成|转向|轉向|改向|务必|務必|必须|必須|保留原句|do not|don't|never|must not|forbid|avoid|skip|cancel|end with|start with|only write|instead|must\b|verbatim|決して|禁止|しない|書かない|入れない|使わない|出さない|触れない|必ず|絶対|のみ)/i

export function extractHardConstraintsAndExclusions(texts: (string | undefined)[]): string[] {
  const seen = new Set<string>()
  const collected: string[] = []
  for (const raw of texts) {
    if (!raw?.trim()) continue
    const cleaned = raw
      .replace(/^\[作者有效创作指令[^\]]*\]\s*/gm, '')
      .replace(/^\[作者有效創作指令[^\]]*\]\s*/gm, '')
      .replace(/^\[Active Author Writing Directions[^\]]*\]\s*/gm, '')
      .replace(/^\[有効な執筆指示[^\]]*\]\s*/gm, '')
    for (const part of cleaned.split(HARD_CLAUSE_SPLIT)) {
      const clause = part.trim().replace(/^(?:-\s*)?(?:【[^】]+】|\[[^\]]+\])\s*/u, '').replace(/^-\s*/, '').trim()
      if (!clause || clause.length < 2) continue
      if (EXCLUSION_OR_HARD_CONSTRAINT.test(clause) && !seen.has(clause)) {
        seen.add(clause)
        collected.push(clause.slice(0, 220))
        if (collected.length >= 8) return collected
      }
    }
  }
  return collected
}

function stripDirectionsHeader(activeDirections?: string): string[] {
  if (!activeDirections?.trim()) return []
  return activeDirections
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !/^\[(?:作者有效创作指令|作者有效創作指令|Active Author Writing Directions|有効な執筆指示)/.test(line))
    .map(line => line.replace(/^-\s*/, '').trim())
    .filter(Boolean)
}

export function buildFinalChecklist(
  localeInput: string | undefined,
  params: {
    latestDirective?: string
    chapterGoal?: string
    activeDirections?: string
    variantInstruction?: string
    isContinuation?: boolean
    disciplineSpec?: DisciplineSpec
  },
): string {
  const locale = normalizePromptLocale(localeInput)
  const latest = params.latestDirective?.trim()
  const goal = params.chapterGoal?.trim()
  const activeLines = stripDirectionsHeader(params.activeDirections)
  const target = latest || goal || ''
  const hardItems = extractHardConstraintsAndExclusions([
    latest || goal,
    ...activeLines,
  ])
  const spec = params.disciplineSpec && (locale === 'zh' || locale === 'zh-TW')
    ? sanitizeDisciplineSpec(params.disciplineSpec)
    : params.disciplineSpec

  const hasSpecificChecks = Boolean(target || activeLines.length || hardItems.length || params.variantInstruction?.trim() || spec)
  if (!hasSpecificChecks && !params.isContinuation) return ''
  const rules = getLocaleRules(locale)

  if (locale === 'zh-TW') {
    const lines = [
      target
        ? `- 本次推進目標：${latest ? target : params.isContinuation ? `繼續完成本章目標（不重複已寫部分）：${target}` : `嚴格落實本章核心要求：${target}`}`
        : '- 本次推進目標：從當前斷點末尾自然承接，推進情節並保持物理、衣物、姿態與人物心理連貫。',
      activeLines.length ? `- 仍生效的章內約束：${activeLines.join('；')}` : '',
      hardItems.length ? `- 關鍵限制與否定排除項：${hardItems.join('；')}` : '',
      spec ? `- 懲罰執行錨點：明確寫出「${spec.implement}｜${spec.exposureAndPosition}｜${spec.intensityArc}」，訓話緊扣「${spec.lectureAngle}」，懲後落實「${spec.aftermathState}」，全程以直白白話按節奏寫完。` : '',
      ...punishmentBriefLines(spec, 'zh-TW'),
      params.variantInstruction?.trim() ? `- 本次側重方向：${params.variantInstruction.trim()}` : '',
      `- ${rules.echoLine}`,
      params.isContinuation
        ? '- 銜接與收束要求：緊貼上文最後一句接續，絕不重複已有段落或輸出章節標題，以完整段落收束。'
        : '- 收束要求：直接輸出正文，不輸出章節標題或大綱，以完整段落自然收束。',
    ].filter(Boolean)
    return `【動筆前必須落實的指令複核】\n${lines.join('\n')}`
  }

  if (locale === 'en') {
    const lines = [
      target
        ? `- Immediate Objective: ${latest ? target : params.isContinuation ? `Continue fulfilling the chapter goal without repeating completed prose: ${target}` : `Fulfill this chapter's core direction: ${target}`}`
        : '- Immediate Objective: Continue naturally from the breakpoint while preserving physical, clothing, spatial, and psychological continuity.',
      activeLines.length ? `- Active Chapter Constraints: ${activeLines.join('; ')}` : '',
      hardItems.length ? `- Key Limits & Negative Exclusions: ${hardItems.join('; ')}` : '',
      spec ? `- Discipline Execution Anchor: Depict "${spec.implement} | ${spec.exposureAndPosition} | ${spec.intensityArc}" in plain vernacular at the planned pace, tie the talk to "${spec.lectureAngle}", and land the aftermath "${spec.aftermathState}".` : '',
      ...punishmentBriefLines(spec, 'en'),
      params.variantInstruction?.trim() ? `- Requested Emphasis: ${params.variantInstruction.trim()}` : '',
      `- ${rules.echoLine}`,
      params.isContinuation
        ? '- Continuity & Closing Check: Connect seamlessly from the final sentence above, never repeat prior text or output chapter headings, and end on a complete paragraph.'
        : '- Closing Check: Output body prose only without chapter headings or meta commentary, ending cleanly on a complete paragraph.',
    ].filter(Boolean)
    return `[Final Checklist Before Writing]\n${lines.join('\n')}`
  }

  if (locale === 'ja') {
    const lines = [
      target
        ? `- 今回の執筆目標：${latest ? target : params.isContinuation ? `既出部分を繰り返さず本章の目標を継続達成：${target}` : `本章の核心指示を確実に実行する：${target}`}`
        : '- 今回の執筆目標：直前の末尾から自然に繋ぎ、物理・衣服・姿勢・心理の連続性を保って展開を進める。',
      activeLines.length ? `- 有効な章全体の制約：${activeLines.join('；')}` : '',
      hardItems.length ? `- 重要制限と否定・除外事項：${hardItems.join('；')}` : '',
      spec ? `- 処罰実行アンカー：「${spec.implement}｜${spec.exposureAndPosition}｜${spec.intensityArc}」を直截な口語で計画どおり描き切り、説諭は「${spec.lectureAngle}」に即し、事後は「${spec.aftermathState}」まで着地させること。` : '',
      ...punishmentBriefLines(spec, 'ja'),
      params.variantInstruction?.trim() ? `- 今回の重点：${params.variantInstruction.trim()}` : '',
      `- ${rules.echoLine}`,
      params.isContinuation
        ? '- 接続と収束の確認：直前の最終文から違和感なく接続し、既出本文の反復や章番号の出力を禁じ、完結した段落で終えること。'
        : '- 収束確認：章タイトルや前置きを省いて本文のみを出力し、完結した段落で自然に締めくくること。',
    ].filter(Boolean)
    return `【執筆前に必ず実行・確認すべき指示チェックリスト】\n${lines.join('\n')}`
  }

  const lines = [
    target
      ? `- 本次推进目标：${latest ? target : params.isContinuation ? `继续完成本章推进目标（不重复已写完部分）：${target}` : `严格落实本章核心要求：${target}`}`
      : '- 本次推进目标：从当前断点末尾自然承接，推进情节并保持物理、衣物、姿态与人物心理连贯。',
    activeLines.length ? `- 仍生效的章内约束：${activeLines.join('；')}` : '',
    hardItems.length ? `- 关键限制与否定排除项：${hardItems.join('；')}` : '',
    spec ? `- 惩罚执行锚点：明确写出「${spec.implement}｜${spec.exposureAndPosition}｜${spec.intensityArc}」，训话紧扣「${spec.lectureAngle}」，惩后落实「${spec.aftermathState}」，全程以直白白话按节奏写完。` : '',
    ...punishmentBriefLines(spec, 'zh'),
    params.variantInstruction?.trim() ? `- 本次侧重方向：${params.variantInstruction.trim()}` : '',
    `- ${rules.echoLine}`,
    params.isContinuation
      ? '- 衔接与收束要求：紧贴上文最后一句接续，绝不重复已有段落或输出章节标题，以完整段落收束。'
      : '- 收束要求：直接输出正文，不输出章节标题或大纲，以完整段落自然收束。',
  ].filter(Boolean)
  return `【动笔前必须落实的指令复核】\n${lines.join('\n')}`
}
