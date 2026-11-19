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
  priorQuote?: string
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
  needsRevision?: boolean
  reviewStatus?: 'complete' | 'incomplete'
  retryable?: boolean
  errorCode?: string
  saveReviewReady?: boolean
  rubricIncomplete?: boolean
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
返回纯 JSON：base_score、final_score（0-100），evaluations（恰好以下五项，每项包含 rule、violated、detail、deduction：指令与设定、人物动机与关系、章节作用与推进、事实与连续性、语言节奏与重复），literaryScores（prose、continuity、plotProgress，各0-100），plotEvidence（quote、resolvedPromises、localArcPayoffQuote），planEvidence（objectiveQuote、beats、requiredPayoffs），paragraphComments（paragraph、quote、issue、suggestion、severity），requestAdherence（followed、detail），feedback。段落从1开始编号；每条意见的 quote 必须逐字来自对应段落，且是对应段落内部连续的一段原文——不要改写、不要用省略号省略中间文字、不要跨段拼接；优先复制单独一句话（30字以内）。severity 为 blocking、major 或 minor。仅明确事实冲突或违反明确要求可标 blocking。未能证明剧情推进时 plotEvidence.quote 为空字符串，未兑现承诺返回空数组。主观建议和证据不足在说明中标明。`

export const REVISION_PROMPT = `你是小说修订编辑。结合用户明确要求、作品设定和有证据的评审意见修改，保留无需修改的内容。主观建议由作者决定，不要机械增加细节。输出完整正文。`

export function checkNeedsRevision(evalData: Partial<EvalResult>): boolean {
  if (evalData.reviewStatus === 'incomplete' || evalData.rubricIncomplete || evalData.final_score == null || !Number.isFinite(evalData.final_score)) return true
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

export function paragraphQuote(paragraph: string, quote: string): string | null {
  if (paragraph.includes(quote)) return quote
  const letters = /[\p{L}\p{N}]/u
  const compact = (value: string) => [...value].filter(char => letters.test(char)).join('')
  const chars = [...paragraph]
  const kept: string[] = []
  const positions: number[] = []
  for (let index = 0; index < chars.length; index++) if (letters.test(chars[index])) { kept.push(chars[index]); positions.push(index) }
  const haystack = kept.join('')
  const sought = compact(quote)
  if (sought.length < 8) return null
  const start = haystack.indexOf(sought)
  if (start < 0) return null
  return chars.slice(positions[start], positions[start + sought.length - 1] + 1).join('')
}

export function validateEvalEvidence(value: unknown, content: string, chapterPlan?: EvaluationChapterPlan, priorEnding = '', allowPartialRubric = false): EvalResult {
  if (!value || typeof value !== 'object') throw new Error('Evaluation is not an object')
  const result = value as EvalResult
  if (result.requestAdherence !== undefined && (typeof result.requestAdherence?.followed !== 'boolean' ||
    typeof result.requestAdherence.detail !== 'string' || !result.requestAdherence.detail.trim() ||
    result.requestAdherence.detail.length > 2000)) {
    // A malformed adherence block is treated as "not assessed" instead of
    // failing the review; the model is simply not flagging non-adherence.
    console.warn('[eval.request-adherence-drop]')
    delete result.requestAdherence
  }
  if (result.paragraphComments !== undefined) {
    const paragraphs = reviewParagraphs(content)
    if (!Array.isArray(result.paragraphComments)) {
      console.warn('[eval.paragraph-comments-not-array]')
      result.paragraphComments = []
    }
    if (result.paragraphComments.length > 200) result.paragraphComments = result.paragraphComments.slice(0, 200)
    const kept: ParagraphComment[] = []
    let invalid = 0
    for (const item of result.paragraphComments) {
      if (!item || typeof item.paragraph !== 'number' ||
          typeof item.quote !== 'string' || !item.quote.trim() || item.quote.length > 3000 ||
          typeof item.issue !== 'string' || !item.issue.trim() || item.issue.length > 2000 ||
          typeof item.suggestion !== 'string' || !item.suggestion.trim() || item.suggestion.length > 2000 ||
          !['blocking', 'major', 'minor'].includes(item.severity)) { invalid++; continue }
      const paragraph = paragraphs[item.paragraph - 1]
      // Cross-chapter findings must anchor both sides to canonical prose.
      if (item.priorQuote !== undefined && (typeof item.priorQuote !== 'string' || !item.priorQuote.trim() ||
        item.priorQuote.length > 300 || !priorEnding.includes(item.priorQuote) || !paragraph?.includes(item.quote))) {
        invalid++; continue
      }
      // Paragraph comments are advisory CR notes. Long chapters (100+
      // paragraphs) make exact quote attribution error-prone; rejecting the
      // whole review for one unverifiable quote turned into repeated review
      // outages. Drop unverifiable comments instead and keep the verifiable
      // ones. Plot and plan evidence below stays strictly verified because it
      // gates saving.
      const exact = paragraph ? paragraphQuote(paragraph, item.quote) : null
      if (!exact) {
        invalid++
        console.warn('[eval.paragraph-quote-drop]', { paragraph: item.paragraph, severity: item.severity, quote: item.quote.slice(0, 40) })
        continue
      }
      item.quote = exact
      kept.push(item)
    }
    if (kept.length === 0 && invalid >= 3) {
      console.error('[eval.paragraph-quotes-unverified]', { dropped: invalid })
    }
    result.paragraphComments = kept
  } else {
    // An omitted section is "no findings", not a failed review.
    result.paragraphComments = []
  }
  if (result.plotEvidence) {
    const evidence = result.plotEvidence
    // An explicitly empty quote means the chapter did not advance the plot.
    // It is a negative review, not a failed review. A quote that cannot be
    // located verbatim is unverifiable evidence, treated the same way: the
    // route reports the missing progression instead of rejecting the review.
    if (typeof evidence.quote !== 'string' || !evidence.quote.trim()) evidence.quote = ''
    else if (evidence.quote !== '') {
      const quote = exactSourceQuote(content, evidence.quote)
      if (!quote?.trim()) {
        console.warn('[eval.plot-quote-drop]', { quote: evidence.quote.slice(0, 40) })
        evidence.quote = ''
      } else evidence.quote = quote
    }
    if (Array.isArray(evidence.resolvedPromises)) {
      // Only fulfilled promises with verbatim quotes may be listed; anything
      // else drops so the route's overdue gate judges the promise on merit.
      const keptPromises: { id: string; quote: string }[] = []
      for (const item of evidence.resolvedPromises) {
        if (!item?.id || typeof item.quote !== 'string' || !item.quote.trim()) continue
        const quote = exactSourceQuote(content, item.quote)
        if (!quote) continue
        keptPromises.push({ id: item.id, quote })
      }
      if (keptPromises.length !== evidence.resolvedPromises.length) {
        console.warn('[eval.resolved-promise-drop]', { dropped: evidence.resolvedPromises.length - keptPromises.length })
      }
      evidence.resolvedPromises = keptPromises
    }
    if (evidence.localArcPayoffQuote === '') delete evidence.localArcPayoffQuote
    else if (evidence.localArcPayoffQuote) {
      const quote = exactSourceQuote(content, evidence.localArcPayoffQuote)
      if (quote) evidence.localArcPayoffQuote = quote
      else delete evidence.localArcPayoffQuote
    }
  }
  if (chapterPlan) {
    const candidate = (value as { planEvidence?: Partial<PlanEvidence> }).planEvidence
    if (!candidate || typeof candidate !== 'object') throw new Error('Missing chapter plan evidence')
    // Rebuild the plan evidence from the canonical plan: a paraphrased or
    // reordered label must not invalidate the review, and a quote only counts
    // when it verifies verbatim against the source. Plan items without a
    // verified quote report as unfulfilled, which the continuity gate blocks
    // on merit instead of failing the whole review.
    const healed = (quote: unknown): string => {
      if (typeof quote !== 'string' || !quote.trim()) return ''
      return exactSourceQuote(content, quote) || ''
    }
    const asItems = (items: unknown, labelKey: 'beat' | 'payoff'): { label: unknown; quote: unknown }[] =>
      Array.isArray(items) ? items.map(item => ({ label: (item as Record<string, unknown>)?.[labelKey], quote: (item as Record<string, unknown>)?.quote })) : []
    const modelBeats = asItems(candidate.beats, 'beat')
    const modelPayoffs = asItems(candidate.requiredPayoffs, 'payoff')
    const quoteFor = (canonical: string, index: number, items: { label: unknown; quote: unknown }[]): string => {
      const at = items[index]
      const entry = at?.label === canonical ? at : items.find(item => item.label === canonical)
      return entry ? healed(entry.quote) : ''
    }
    result.planEvidence = {
      objectiveQuote: healed(candidate.objectiveQuote),
      beats: chapterPlan.beats.map((beat, index) => ({ beat, quote: quoteFor(beat, index, modelBeats) })),
      requiredPayoffs: chapterPlan.requiredPayoffs.map((payoff, index) => ({ payoff, quote: quoteFor(payoff, index, modelPayoffs) })),
    }
  }
  const problems: string[] = []
  if (!allowPartialRubric && (!Number.isFinite(result.final_score) || result.final_score < 0 || result.final_score > 100)) problems.push('final_score')
  const validEvaluation = (item: EvalItem) => !!item && typeof item.rule === 'string' && !!item.rule.trim() &&
    typeof item.violated === 'boolean' && typeof item.detail === 'string' && !!item.detail.trim() &&
    typeof item.deduction === 'number' && Number.isFinite(item.deduction) && Math.abs(item.deduction) <= 100
  if (allowPartialRubric) {
    result.evaluations = Array.isArray(result.evaluations) ? result.evaluations.filter(validEvaluation) : []
  } else if (!Array.isArray(result.evaluations)) problems.push('evaluations')
  else if (!result.evaluations.every(validEvaluation)) problems.push('evaluations item')
  if (!result.literaryScores || (['prose', 'continuity', 'plotProgress'] as const).some(key => {
    const score = result.literaryScores?.[key]
    return typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100
  })) problems.push('literaryScores')
  if (!result.feedback || !result.feedback.trim()) problems.push('feedback')
  if (!result.plotEvidence || typeof result.plotEvidence.quote !== 'string' ||
    !Array.isArray(result.plotEvidence.resolvedPromises) ||
    result.plotEvidence.resolvedPromises.some(item => !item?.id || !item.quote) ||
    result.plotEvidence.localArcPayoffQuote === '') problems.push('plotEvidence')
  if (problems.length) throw new Error(`Incomplete evaluation evidence: ${problems.join(', ')}`)
  // The verdict and evidence stand on their own when the model returns inconsistent scoring.
  result.evaluations = result.evaluations.map(item => ({ ...item, deduction: item.violated ? Math.abs(item.deduction) : 0 }))
  return result
}
import { exactSourceQuote } from './serial-continuity'
