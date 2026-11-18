import { proseMarkdownParagraphs } from './prose-paragraphs'

export interface EvalItem {
  rule: string
  violated: boolean
  detail: string
  deduction: number
}

export interface ParagraphComment {
  paragraph: number
  quote: string
  issue: string
  suggestion: string
  severity: 'blocking' | 'major' | 'minor'
}

export function reviewParagraphs(content: string): string[] {
  return proseMarkdownParagraphs(content).map(item => item.trim())
}

export interface PlanEvidence {
  objectiveQuote: string
  beats: { beat: string; quote: string }[]
  requiredPayoffs: { payoff: string; quote: string }[]
}

export interface EvaluationChapterPlan {
  objective: string
  beats: string[]
  requiredPayoffs: string[]
}

export type EvaluationPurpose = 'save' | 'critique'

export interface EvalResult {
  base_score: number
  evaluations: EvalItem[]
  final_score: number
  feedback: string
  requestAdherence?: { followed: boolean; detail: string }
  paragraphComments?: ParagraphComment[]
  suggestionReview?: { canSave: boolean; detail: string }
  needsRevision?: boolean
  reviewStatus?: 'complete' | 'incomplete'
  retryable?: boolean
  errorCode?: string
  saveReviewReady?: boolean
  literaryScores?: { prose: number; continuity: number; plotProgress: number }
  continuityIssues?: { code: string; detail: string; evidence?: string; blocking: boolean }[]
  plotEvidence?: { quote: string; resolvedPromises: { id: string; quote: string }[]; localArcPayoffQuote?: string }
  planEvidence?: PlanEvidence
}

export const CRITICAL_RULES: string[] = []
export const EDITORIAL_RULES = [
  '指令与设定', '人物动机与关系', '章节作用与推进', '事实与连续性', '语言节奏与重复',
] as const

// Kept for callers using the previous API; word choice alone is not a violation.
export function applyDirectLanguageRule(result: EvalResult): EvalResult { return result }

export const EVAL_JUDGE_PROMPT = `你是小说编辑。依据作品设定、题材、风格与用户明确要求评审，不预设特定题材、措辞、情绪或桥段是通用缺陷。分别检查指令与设定、人物动机与关系、章节作用与推进、事实与连续性、语言节奏与重复。区分有证据的事实冲突、未满足的明确要求、主观建议和证据不足；主观偏好不得标为阻断问题。引用必须逐字来自正文，无法证明时明确说明，不得编造。不要要求机械增加细节或重复桥段。
返回纯 JSON：base_score、final_score（0-100），evaluations（恰好以下五项，每项包含 rule、violated、detail、deduction：指令与设定、人物动机与关系、章节作用与推进、事实与连续性、语言节奏与重复），literaryScores（prose、continuity、plotProgress，各0-100），plotEvidence（quote、resolvedPromises、localArcPayoffQuote），planEvidence（objectiveQuote、beats、requiredPayoffs），paragraphComments（paragraph、quote、issue、suggestion、severity），requestAdherence（followed、detail），feedback。段落从1开始编号；每条意见的 quote 必须逐字来自对应段落，severity 为 blocking、major 或 minor。仅明确事实冲突或违反明确要求可标 blocking。未能证明剧情推进时 plotEvidence.quote 为空字符串，未兑现承诺返回空数组。主观建议和证据不足在说明中标明。`

export const REVISION_PROMPT = `你是小说修订编辑。结合用户明确要求、作品设定和有证据的评审意见修改，保留无需修改的内容。主观建议由作者决定，不要机械增加细节。输出完整正文。`

export function checkNeedsRevision(evalData: Partial<EvalResult>): boolean {
  if (evalData.reviewStatus === 'incomplete' || evalData.final_score == null || !Number.isFinite(evalData.final_score)) return true
  if (evalData.requestAdherence?.followed === false) return true
  if (!evalData.plotEvidence?.quote) return true
  if (evalData.continuityIssues?.some(issue => issue.blocking)) return true
  if (evalData.paragraphComments?.some(comment => comment.severity === 'blocking')) return true
  const violations = evalData.evaluations || []
  for (const v of violations) {
    if (v.violated && CRITICAL_RULES.includes(v.rule)) {
      return true
    }
  }
  return false
}

export function missingPlanEvidenceIssues(plan: EvaluationChapterPlan, evidence: PlanEvidence, locale: 'zh' | 'zh-TW' | 'en' = 'zh'): NonNullable<EvalResult['continuityIssues']> {
  const missing = [
    ...(!evidence.objectiveQuote ? [plan.objective] : []),
    ...evidence.beats.filter(item => !item.quote).map(item => item.beat),
    ...evidence.requiredPayoffs.filter(item => !item.quote).map(item => item.payoff),
  ]
  const prefix = locale === 'en' ? 'No evidence for chapter plan item: ' : locale === 'zh-TW' ? '本章計畫缺少完成證據：' : '本章计划缺少完成证据：'
  return missing.map(detail => ({ code: 'PLAN_NOT_FULFILLED', detail: prefix + detail, blocking: true }))
}

export function validateEvalEvidence(value: unknown, content: string, chapterPlan?: EvaluationChapterPlan): EvalResult {
  if (!value || typeof value !== 'object') throw new Error('Evaluation is not an object')
  const result = value as EvalResult
  if (result.requestAdherence !== undefined && (typeof result.requestAdherence?.followed !== 'boolean' ||
    typeof result.requestAdherence.detail !== 'string' || !result.requestAdherence.detail.trim() ||
    result.requestAdherence.detail.length > 2000)) throw new Error('Invalid request adherence review')
  if (result.paragraphComments !== undefined) {
    const paragraphs = reviewParagraphs(content)
    if (!Array.isArray(result.paragraphComments) || result.paragraphComments.length > 200 || result.paragraphComments.some(item => {
      if (!item || typeof item.paragraph !== 'number' ||
          typeof item.quote !== 'string' || !item.quote.trim() || item.quote.length > 3000 ||
          typeof item.issue !== 'string' || !item.issue.trim() || item.issue.length > 2000 ||
          typeof item.suggestion !== 'string' || !item.suggestion.trim() || item.suggestion.length > 2000 ||
          !['blocking', 'major', 'minor'].includes(item.severity)) return true
      const p = paragraphs[item.paragraph - 1]
      if (!p) return true
      const exact = exactSourceQuote(p, item.quote)
      if (!exact) return true
      item.quote = exact
      return false
    })) throw new Error('Invalid paragraph review evidence')
  }
  if (result.plotEvidence) {
    const evidence = result.plotEvidence
    // An explicitly empty quote means the chapter did not advance the plot.
    // It is a negative review, not a failed review. Fabricated quotes still fail.
    if (typeof evidence.quote !== 'string') throw new Error('Incomplete evaluation evidence')
    if (evidence.quote !== '') {
      const quote = exactSourceQuote(content, evidence.quote)
      if (!quote?.trim()) throw new Error('Incomplete evaluation evidence')
      evidence.quote = quote
    }
    if (Array.isArray(evidence.resolvedPromises)) for (const item of evidence.resolvedPromises) {
      if (item?.quote) item.quote = exactSourceQuote(content, item.quote) || ''
    }
    if (evidence.localArcPayoffQuote === '') delete evidence.localArcPayoffQuote
    else if (evidence.localArcPayoffQuote) evidence.localArcPayoffQuote = exactSourceQuote(content, evidence.localArcPayoffQuote) || ''
  }
  if (chapterPlan) {
    const candidate = (value as { planEvidence?: Partial<PlanEvidence> }).planEvidence
    if (!candidate || typeof candidate !== 'object') throw new Error('Missing chapter plan evidence')
    const checkQuote = (quote: unknown): string | null => typeof quote !== 'string' ? null :
      quote === '' ? '' : !quote.trim() ? null : exactSourceQuote(content, quote)
    const objectiveQuote = checkQuote(candidate.objectiveQuote)
    const beats = Array.isArray(candidate.beats) ? candidate.beats : []
    const requiredPayoffs = Array.isArray(candidate.requiredPayoffs) ? candidate.requiredPayoffs : []
    const checkedBeats = beats.map(item => ({
      beat: item?.beat,
      quote: checkQuote(item?.quote),
    }))
    const checkedPayoffs = requiredPayoffs.map(item => ({
      payoff: item?.payoff,
      quote: checkQuote(item?.quote),
    }))
    if (objectiveQuote === null || checkedBeats.length !== chapterPlan.beats.length ||
      checkedBeats.some((item, index) => item.beat !== chapterPlan.beats[index] || item.quote === null) ||
      checkedPayoffs.length !== chapterPlan.requiredPayoffs.length ||
      checkedPayoffs.some((item, index) => item.payoff !== chapterPlan.requiredPayoffs[index] || item.quote === null)) {
      throw new Error('Incomplete chapter plan evidence')
    }
    result.planEvidence = {
      objectiveQuote,
      beats: checkedBeats as PlanEvidence['beats'],
      requiredPayoffs: checkedPayoffs as PlanEvidence['requiredPayoffs'],
    }
  }
  if (!Number.isFinite(result.final_score) || result.final_score < 0 || result.final_score > 100 ||
    !Array.isArray(result.evaluations) || typeof result.feedback !== 'string' || !result.feedback.trim() ||
    result.evaluations.some(item => !item || typeof item.rule !== 'string' || !item.rule.trim() ||
      typeof item.violated !== 'boolean' || typeof item.detail !== 'string' || !item.detail.trim() ||
      typeof item.deduction !== 'number' || !Number.isFinite(item.deduction) || Math.abs(item.deduction) > 100 ||
      (item.violated ? item.deduction === 0 : item.deduction !== 0)) ||
    !result.literaryScores || (['prose', 'continuity', 'plotProgress'] as const).some(key => {
      const score = result.literaryScores?.[key]
      return typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100
    }) ||
    !result.plotEvidence || typeof result.plotEvidence.quote !== 'string' ||
    !Array.isArray(result.plotEvidence.resolvedPromises) ||
    result.plotEvidence.resolvedPromises.some(item => !item?.id || !item.quote) ||
    result.plotEvidence.localArcPayoffQuote === '') {
    throw new Error('Incomplete evaluation evidence')
  }
  return result
}
import { exactSourceQuote } from './serial-continuity'
