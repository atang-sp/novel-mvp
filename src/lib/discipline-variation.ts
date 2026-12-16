import type { DisciplineLogEntry, DisciplineSpec } from './serial-continuity-schema'

/**
 * Multi-dimension hard exclusion for discipline scenes.
 *
 * `selectNextDisciplineStructure` only rotates the *shape* of a scene. Readers notice repetition in the
 * content layers too (the same implement, posture, room, the punisher's mood, the reason for punishment,
 * how the chapter ends). This module lets code - not the model - decide what is off-limits this chapter:
 *
 * 1. `collectDisciplineHistory` merges the discipline ledger with earlier chapter-plan specs.
 * 2. `planDisciplineVariation` computes, per dimension, a hard exclusion list plus a preferred target.
 * 3. `findSpecCollisions` checks a freshly planned `disciplineSpec` against that plan (and against
 *    near-duplicate wording of earlier scenes) so the planner can be asked to redo only what collides.
 *
 * Author instructions always win: if the author's text names options in a dimension, rotation happens inside
 * that set and a single named option is never treated as a collision.
 */

export type VariationDimension = 'implement' | 'position' | 'location' | 'tone' | 'trigger' | 'aftermath'

export interface VariationOption {
  id: string
  /** Simplified-Chinese label, used in the (Chinese) planning prompt. */
  label: string
  /** Case-insensitive substrings recognising this option in free text of any supported language. */
  keywords: readonly string[]
}

export const VARIATION_POOLS: Record<VariationDimension, readonly VariationOption[]> = {
  implement: [
    { id: 'ruler', label: '戒尺/木尺', keywords: ['戒尺', '木尺', '竹尺', '直尺', '尺子', '教鞭', 'ruler', '定規'] },
    { id: 'cane', label: '藤条/竹条', keywords: ['藤条', '藤條', '竹条', '竹條', '藤杖', '荆条', '荊條', 'cane', 'rattan', '籐'] },
    { id: 'belt', label: '皮带', keywords: ['皮带', '皮帶', 'belt', 'ベルト'] },
    { id: 'paddle', label: '木板/板子', keywords: ['板子', '木拍', '木板', '拍子', '家法板', 'paddle', 'パドル'] },
    { id: 'hand', label: '巴掌/徒手', keywords: ['手掌', '巴掌', '徒手', '亲手', '親手', '用手', 'bare hand', 'open hand', '素手', '平手'] },
    { id: 'slipper', label: '拖鞋/鞋底', keywords: ['拖鞋', '鞋底', '鞋拔', 'slipper', 'スリッパ'] },
    { id: 'brush', label: '木勺/发刷', keywords: ['木勺', '发刷', '髮刷', '梳子', '刷子', '锅铲', '鍋鏟', 'hairbrush', 'wooden spoon', 'しゃもじ'] },
    { id: 'household', label: '衣架/掸子', keywords: ['衣架', '鸡毛掸', '雞毛撢', '掸子', '撢子', '擀面杖', '晾衣', 'hanger', 'duster'] },
  ],
  position: [
    { id: 'desk', label: '趴在桌沿', keywords: ['桌沿', '书桌', '書桌', '办公桌', '辦公桌', '趴桌', '趴在桌', '趴伏在桌', 'desk', 'over the table', 'tabletop'] },
    { id: 'lap', label: '横趴膝上', keywords: ['膝上', '腿上', '横趴', '橫趴', '按在腿', 'over the knee', 'over his lap', 'over her lap', 'over your lap', '膝の上'] },
    { id: 'wall', label: '扶墙站着', keywords: ['扶墙', '扶牆', '面壁', '靠墙', '靠牆', '撑墙', '撐牆', 'against the wall', '壁に'] },
    { id: 'bed', label: '趴在床沿', keywords: ['床沿', '床边', '床邊', '趴床', '趴在床', 'edge of the bed', 'ベッドの縁'] },
    { id: 'furniture', label: '伏在椅背/沙发', keywords: ['椅背', '沙发', '沙發', '扶手', '椅子', 'chair', 'couch', 'sofa'] },
    { id: 'bent', label: '弯腰扶膝', keywords: ['弯腰', '彎腰', '扶膝', '撑膝', '撐膝', 'bent at the waist', 'touch your toes', '前屈'] },
    { id: 'kneel*', label: '跪趴', keywords: ['跪', 'kneel*', '正座'] },
  ],
  location: [
    { id: 'study', label: '书房', keywords: ['书房', '書房', 'the study', '書斎'] },
    { id: 'living', label: '客厅', keywords: ['客厅', '客廳', 'living room', 'リビング'] },
    { id: 'bedroom', label: '卧室', keywords: ['卧室', '臥室', 'bedroom', '寝室'] },
    { id: 'office', label: '办公室/会议室', keywords: ['办公室', '辦公室', '会议室', '會議室', 'office', 'オフィス', '事务所'] },
    { id: 'passage', label: '走廊/阳台/楼梯间', keywords: ['走廊', '阳台', '陽台', '楼梯', '樓梯', '玄关', '玄關', 'hallway', 'balcony', '廊下'] },
    { id: 'kitchen', label: '厨房/餐厅', keywords: ['厨房', '廚房', '餐厅', '餐廳', 'kitchen', 'dining', '台所'] },
    { id: 'outside', label: '车库/院子/教室/宿舍', keywords: ['车库', '車庫', '车内', '車內', '院子', '庭院', '教室', '宿舍', '祠堂', 'garage', 'classroom', 'dorm', 'courtyard'] },
  ],
  tone: [
    { id: 'rage', label: '暴怒', keywords: ['暴怒', '盛怒', '怒不可遏', '怒火', '厉声', '厲聲', '咆哮', '怒斥', 'furious', 'rage', '激怒'] },
    { id: 'cold', label: '冷处理/冷暴力', keywords: ['冷暴力', '冷处理', '冷處理', '冷淡', '冰冷', '冷脸', '冷臉', '不动声色', '不動聲色', 'icy', 'cold silence', '冷遇'] },
    { id: 'disappointed', label: '失望痛心', keywords: ['失望', '痛心', '心寒', '寒心', '心痛', '惋惜', 'disappoint*', 'heartbroken'] },
    { id: 'sarcastic', label: '讥讽挖苦', keywords: ['讥讽', '譏諷', '嘲讽', '嘲諷', '挖苦', '冷嘲', 'sarcas*', 'mock*'] },
    { id: 'calm', label: '平静克制', keywords: ['平静', '平靜', '克制', '平和', '不疾不徐', '不紧不慢', '不緊不慢', 'calm', 'composed', 'steady'] },
    { id: 'weary', label: '无奈疲惫', keywords: ['无奈', '無奈', '疲惫', '疲憊', '叹气', '嘆氣', '叹息', '心软', '心軟', 'weary', 'resigned', 'sigh'] },
  ],
  trigger: [
    { id: 'lie', label: '说谎隐瞒', keywords: ['说谎', '說謊', '撒谎', '撒謊', '隐瞒', '隱瞞', '欺骗', '欺騙', '瞒着', '瞞著', 'lie', 'lied', 'conceal*', '嘘'] },
    { id: 'defiance', label: '违规抗命顶撞', keywords: ['违规', '違規', '抗命', '违抗', '違抗', '顶嘴', '頂嘴', '顶撞', '頂撞', '逾越', '违逆', '違逆', 'defy', 'disobey', 'talk back', '逆ら'] },
    { id: 'late', label: '迟到拖延失约', keywords: ['迟到', '遲到', '拖延', '失约', '失約', '误期', '誤期', '逾期', 'late', 'missed', 'deadline', '遅刻'] },
    { id: 'negligence', label: '疏忽失误出错', keywords: ['疏忽', '失职', '失職', '失误', '失誤', '出错', '出錯', '漏洞', '搞砸', 'negligen*', 'careless', 'ミス'] },
    { id: 'danger', label: '冒险逞强不顾安全', keywords: ['危险', '危險', '冒险', '冒險', '逞强', '逞強', '不顾安全', '不顧安全', 'dangerous', 'reckless', '無茶'] },
    { id: 'lashout', label: '迁怒/失礼/欺负他人', keywords: ['迁怒', '遷怒', '失礼', '失禮', '欺负', '欺負', '出言不逊', '出言不遜', 'rude', 'bully', 'lashed out', '無礼'] },
    { id: 'repeat', label: '屡教不改', keywords: ['屡教不改', '屢教不改', '再犯', '又犯', '累犯', 'repeat offender'] },
  ],
  aftermath: [
    { id: 'sore', label: '红肿难坐', keywords: ['坐不下', '坐不了', '坐立难安', '坐立難安', '不能坐', '红肿', '紅腫', '淤青', 'sore', 'swollen', 'bruis*'] },
    { id: 'silent', label: '冷战沉默', keywords: ['冷战', '冷戰', '不说话', '不說話', '无言', '無言', 'silent treatment', 'silence'] },
    { id: 'care', label: '上药照料', keywords: ['上药', '上藥', '药膏', '藥膏', '冰敷', '照料', '照顾', '照顧', 'ointment', 'aftercare', 'salve', '薬を塗', '手当'] },
    { id: 'penance', label: '罚写/罚站/检讨', keywords: ['检讨', '檢討', '罚写', '罰寫', '罚站', '罰站', '抄写', '抄寫', '反省', '写保证', '寫保證', 'lines', '反省文'] },
    { id: 'bond', label: '关系转折/新约定', keywords: ['承诺', '承諾', '信任', '约定', '約定', '和解', '拥抱', '擁抱', 'promise', 'trust', 'reconcil*'] },
  ],
}

export const VARIATION_DIMENSIONS = Object.keys(VARIATION_POOLS) as VariationDimension[]

/** Dimensions where code proposes a concrete preferred target (the rest only get an exclusion list). */
const PRESCRIPTIVE: ReadonlySet<VariationDimension> = new Set(['implement', 'position', 'location', 'tone'])

/** How many recent discipline scenes count as "recent" per dimension. */
export const VARIATION_WINDOWS: Record<VariationDimension, number> = {
  implement: 4,
  position: 3,
  location: 3,
  tone: 3,
  trigger: 4,
  aftermath: 3,
}

const DIMENSION_LABELS: Record<VariationDimension, string> = {
  implement: '刑具',
  position: '受罚姿势',
  location: '场景地点',
  tone: '施罚者情绪基调',
  trigger: '诱因类型',
  aftermath: '惩后留痕',
}

const keywordMatchers = new Map<string, (haystack: string) => boolean>()

/**
 * CJK keywords match as plain substrings. ASCII keywords match on word boundaries so that "late" does not
 * fire inside "translate" or "rage" inside "garage"; a trailing `*` marks a stem ("sarcas*" -> sarcasm, sarcastic).
 */
function keywordMatcher(keyword: string): (haystack: string) => boolean {
  let matcher = keywordMatchers.get(keyword)
  if (matcher) return matcher
  const lower = keyword.toLowerCase()
  if (/^[\x20-\x7e]+$/.test(lower)) {
    const stem = lower.endsWith('*')
    const body = (stem ? lower.slice(0, -1) : lower).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`\\b${body}${stem ? '\\w*' : '\\b'}`, 'i')
    matcher = haystack => pattern.test(haystack)
  } else {
    matcher = haystack => haystack.includes(lower)
  }
  keywordMatchers.set(keyword, matcher)
  return matcher
}

export function classifyVariationOptions(dimension: VariationDimension, text?: string): string[] {
  if (!text) return []
  const haystack = text.toLowerCase()
  return VARIATION_POOLS[dimension]
    .filter(option => option.keywords.some(keyword => keywordMatcher(keyword)(haystack)))
    .map(option => option.id)
}

function optionLabel(dimension: VariationDimension, id: string): string {
  return VARIATION_POOLS[dimension].find(option => option.id === id)?.label ?? id
}

export interface DisciplineHistoryItem {
  chapter: number
  implement?: string
  position?: string
  location?: string
  tone?: string
  trigger?: string
  aftermath?: string
  lectureAngle?: string
  intensityArc?: string
}

type HistorySource = {
  disciplineLog?: readonly DisciplineLogEntry[]
  chapterPlans?: readonly { chapter: number; disciplineSpec?: DisciplineSpec }[]
}

/** Per-dimension text carried by a plan spec, in the same shape history items use. */
function specToHistory(chapter: number, spec: DisciplineSpec): DisciplineHistoryItem {
  return {
    chapter,
    implement: spec.implement,
    position: spec.exposureAndPosition,
    location: spec.location,
    tone: [spec.tone, spec.lectureAngle].filter(Boolean).join(' '),
    trigger: spec.trigger,
    aftermath: spec.aftermathState,
    lectureAngle: spec.lectureAngle,
    intensityArc: spec.intensityArc,
  }
}

/**
 * Recent discipline scenes before `beforeChapter`, oldest first. Ledger entries (what was actually written)
 * take precedence; chapters the ledger missed fall back to the plan's disciplineSpec so a failed memory
 * extraction cannot silently disable the exclusion.
 */
export function collectDisciplineHistory(state: HistorySource, beforeChapter: number, maxItems = 8): DisciplineHistoryItem[] {
  const specByChapter = new Map<number, DisciplineSpec>()
  for (const plan of state.chapterPlans ?? []) {
    if (plan.chapter < beforeChapter && plan.disciplineSpec) specByChapter.set(plan.chapter, plan.disciplineSpec)
  }
  const items: DisciplineHistoryItem[] = []
  const covered = new Set<number>()
  for (const entry of state.disciplineLog ?? []) {
    if (entry.chapter >= beforeChapter) continue
    covered.add(entry.chapter)
    const spec = specByChapter.get(entry.chapter)
    const fromSpec = spec ? specToHistory(entry.chapter, spec) : undefined
    items.push({
      chapter: entry.chapter,
      implement: entry.implement ?? fromSpec?.implement,
      position: entry.position ?? fromSpec?.position,
      location: entry.location ?? fromSpec?.location,
      tone: entry.lectureAngle ?? fromSpec?.tone,
      trigger: entry.reason,
      aftermath: entry.aftercare ?? fromSpec?.aftermath,
      lectureAngle: entry.lectureAngle ?? fromSpec?.lectureAngle,
      intensityArc: fromSpec?.intensityArc,
    })
  }
  for (const [chapter, spec] of specByChapter) {
    if (!covered.has(chapter)) items.push(specToHistory(chapter, spec))
  }
  items.sort((a, b) => a.chapter - b.chapter)
  return items.slice(-maxItems)
}

export interface VariationPick {
  dimension: VariationDimension
  /** True when rotation is meaningful (the author did not pin this dimension to a single option). */
  enforced: boolean
  /** Option ids that must not be used this chapter. */
  excludedIds: string[]
  /** Preferred option for this chapter (prescriptive dimensions only). */
  targetId?: string
}
export type DisciplineVariationPlan = Record<VariationDimension, VariationPick>

function hashSeed(value: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

export function planDisciplineVariation(params: {
  history: readonly DisciplineHistoryItem[]
  sequence: number
  seed: string
  /** Chapter-level author text (latest direction, active directions, chapter goal). Applies to every dimension. */
  authorFocus?: string
  /** Story-level text (premise, notes, preferences). Only pins the implement dimension. */
  settingText?: string
  windows?: Partial<Record<VariationDimension, number>>
}): DisciplineVariationPlan {
  const ordered = [...params.history].sort((a, b) => a.chapter - b.chapter)
  const plan = {} as DisciplineVariationPlan
  for (const dimension of VARIATION_DIMENSIONS) {
    const pool = VARIATION_POOLS[dimension].map(option => option.id)
    const pinned = classifyVariationOptions(dimension, [params.authorFocus, dimension === 'implement' ? params.settingText : '']
      .filter(Boolean).join('\n'))
    const allowed = pinned.length > 0 && pinned.length < pool.length ? pinned : pool
    const enforced = allowed.length > 1

    const window = params.windows?.[dimension] ?? VARIATION_WINDOWS[dimension]
    const recentItems = ordered.slice(-window)
    const recentUse = recentItems.map(item => classifyVariationOptions(dimension, item[dimension]))
    const recent = new Set(recentUse.flat())
    const last = new Set(recentUse.at(-1) ?? [])

    const strict = allowed.filter(id => !recent.has(id))
    let excluded: Set<string>
    let candidates: string[]
    if (strict.length > 0) {
      excluded = recent
      candidates = strict
    } else {
      // Every allowed option was used recently: relax to "anything but the most recent scene".
      excluded = last
      const relaxed = allowed.filter(id => !last.has(id))
      candidates = relaxed.length > 0 ? relaxed : allowed
    }

    let targetId: string | undefined
    if (enforced && PRESCRIPTIVE.has(dimension) && ordered.length > 0) {
      if (strict.length > 0) {
        targetId = candidates[hashSeed(`${params.seed}|${params.sequence}|${dimension}`) % candidates.length]
      } else {
        // Least recently used first.
        const lastSeen = (id: string) => recentUse.reduce((found, ids, index) => (ids.includes(id) ? index : found), -1)
        targetId = [...candidates].sort((a, b) => lastSeen(a) - lastSeen(b))[0]
      }
    }
    plan[dimension] = {
      dimension,
      enforced,
      excludedIds: enforced ? allowed.filter(id => excluded.has(id)) : [],
      ...(targetId ? { targetId } : {}),
    }
  }
  return plan
}

/** Chinese directive appended to the chapter-plan prompt. Empty exclusions are omitted. */
export function formatVariationDirective(plan: DisciplineVariationPlan, hasHistory: boolean): string {
  const lines: string[] = []
  if (hasHistory) {
    lines.push('[本章变化硬约束（系统按近期惩罚台账算出；作者本章指令另有明确指定时以作者为准，其余必须遵守）]')
    for (const dimension of VARIATION_DIMENSIONS) {
      const pick = plan[dimension]
      if (!pick.enforced) continue
      const label = DIMENSION_LABELS[dimension]
      const banned = pick.excludedIds.map(id => `「${optionLabel(dimension, id)}」`).join('')
      if (pick.targetId) {
        lines.push(`- ${label}：优先选用「${optionLabel(dimension, pick.targetId)}」${banned ? `；近期已用，本章禁止再选：${banned}` : ''}。若与故事世界观明显冲突，可就近替换，但不得选禁用项。`)
      } else if (banned) {
        lines.push(`- ${label}：近期已用，本章不得再是：${banned}。`)
      }
    }
  }
  lines.push('- disciplineSpec 另需返回三个可选字段：location（本场地点，1-80字）、tone（施罚者的情绪基调，1-80字' +
    (hasHistory ? '，与上方基调约束一致' : '') +
    '）、turningPoint（本场唯一的意外或转折，2-160字，例如被打断、发现新证据、受罚者一句话让施罚者停顿；不得是“叫进房间→质问→挨打”的直线流程）。')
  return lines.join('\n')
}

export interface DisciplineCollision {
  dimension: VariationDimension | 'similarity'
  field: string
  detail: string
}

const SPEC_FIELD_FOR_DIMENSION: Record<VariationDimension, (spec: DisciplineSpec) => string | undefined> = {
  implement: spec => spec.implement,
  position: spec => spec.exposureAndPosition,
  location: spec => spec.location,
  tone: spec => [spec.tone, spec.lectureAngle].filter(Boolean).join(' '),
  trigger: spec => spec.trigger,
  aftermath: spec => spec.aftermathState,
}

function bigrams(text: string): Set<string> {
  const compact = [...text.toLowerCase()].filter(char => /[\p{L}\p{N}]/u.test(char)).join('')
  const grams = new Set<string>()
  for (let index = 0; index < compact.length - 1; index++) grams.add(compact.slice(index, index + 2))
  return grams
}

/** Character-bigram Jaccard similarity in [0, 1]. */
export function textSimilarity(a?: string, b?: string): number {
  if (!a || !b) return 0
  const left = bigrams(a)
  const right = bigrams(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const gram of left) if (right.has(gram)) shared++
  return shared / (left.size + right.size - shared)
}

export const SPEC_SIMILARITY_THRESHOLD = 0.5

const SIMILARITY_FIELDS = [
  { key: 'trigger', label: '诱因' },
  { key: 'lectureAngle', label: '训话切入点' },
  { key: 'intensityArc', label: '落刑节奏' },
] as const

export function findSpecCollisions(
  spec: DisciplineSpec,
  plan: DisciplineVariationPlan,
  history: readonly DisciplineHistoryItem[],
): DisciplineCollision[] {
  const collisions: DisciplineCollision[] = []
  for (const dimension of VARIATION_DIMENSIONS) {
    const pick = plan[dimension]
    if (!pick.enforced || pick.excludedIds.length === 0) continue
    const ids = classifyVariationOptions(dimension, SPEC_FIELD_FOR_DIMENSION[dimension](spec))
    // Only a collision when everything we can recognise is on the banned list; a passing mention is fine.
    if (ids.length > 0 && ids.every(id => pick.excludedIds.includes(id))) {
      collisions.push({
        dimension,
        field: DIMENSION_LABELS[dimension],
        detail: `${DIMENSION_LABELS[dimension]}「${ids.map(id => optionLabel(dimension, id)).join('、')}」近期已用过，必须换成不同的选项`,
      })
    }
  }
  const recent = [...history].sort((a, b) => b.chapter - a.chapter).slice(0, 4)
  for (const { key, label } of SIMILARITY_FIELDS) {
    const hit = recent.find(item => textSimilarity(spec[key], item[key]) >= SPEC_SIMILARITY_THRESHOLD)
    if (hit) {
      collisions.push({ dimension: 'similarity', field: label, detail: `${label}与第${hit.chapter}章的写法高度相似，必须换一个不同的切入角度` })
    }
  }
  return collisions
}

export function formatCollisionRepairNote(collisions: readonly DisciplineCollision[]): string {
  return [
    '[变化冲突修复要求]',
    '上一次返回的 disciplineSpec 与近期惩罚场景重复：',
    ...collisions.map(collision => `- ${collision.detail}`),
    '请保持 objective、其余 beats 与 requiredPayoffs 的剧情走向不变，只重写冲突相关的 disciplineSpec 字段（以及 beats 中对应的描写），仍只返回完整的 JSON 对象。',
  ].join('\n')
}
