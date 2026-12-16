import { CRITIC_RUBRIC_VERSION, type EvalResult, type ParagraphComment, type SpEvalFinding } from './eval-judge'
import type { RequirementFinding } from './author-requirements'

export type ReviewRepair = { feedback: string; evidence?: string; paragraph?: number; issueCode?: string }

export function requirementRepairFeedback(finding: RequirementFinding): string {
  return [finding.quote, finding.detail, ...(finding.factChecks?.map(check => check.before.quote) ?? [])]
    .filter(Boolean).join('\n')
}

export function canRepairContinuityIssue(issue: NonNullable<EvalResult['continuityIssues']>[number]): boolean {
  return !['MISSING_CONTEXT', 'REVIEW_FAILED', 'MISSING_CHAPTER_PLAN'].includes(issue.code)
}

export const REVISION_INSTRUCTION_PRIORITY = '在允许修改的范围内，以作者本次修改要求和保留要求为准。若与旧创作指令、原文、设定、计划或评审建议冲突，按本次要求处理冲突部分，保留其余内容。把明确排除的内容从改稿范围内删去，并检查同义表达、间接描写和相关情节，避免换一种说法保留。'

// A paragraph issue is prose, not the API's short continuity issueCode.
// Keep the full comment in feedback, including quotes longer than evidence's limit.
export function paragraphRefinementFeedback(comment: ParagraphComment): string {
  return JSON.stringify({
    paragraph: comment.paragraph,
    quote: comment.quote,
    ...(comment.priorQuote ? { priorQuote: comment.priorQuote } : {}),
    issue: comment.issue,
    suggestion: comment.suggestion,
    basis: comment.basis,
  })
}

// Send a specific SP finding with its verbatim quote for targeted single-issue refinement.
export function spFindingRefinementFeedback(finding: SpEvalFinding): string {
  return JSON.stringify({
    spDimension: finding.dimension,
    quote: finding.quote,
    issue: finding.issue,
    suggestion: finding.suggestion,
  })
}

// Send the complete actionable report, rather than selecting its first finding.
export function refinementFeedback(review: EvalResult): string {
  return JSON.stringify({
    feedback: review.feedback,
    evaluations: review.evaluations.filter(item => item.violated),
    continuityIssues: review.continuityIssues || [],
    paragraphComments: review.paragraphComments || [],
    requestAdherence: review.requestAdherence,
    literaryScores: review.literaryScores,
    requirementFindings: review.requirementFindings,
    planEvidence: review.planEvidence,
    ...(review.spEvaluation?.findings?.length ? { spEvaluation: review.spEvaluation.findings } : {}),
  })
}

export function validateChapterRevision(original: string, revised: string, hasRevisionInstruction = false): string {
  const content = revised.trim()
  if (!content || content === original.trim()) throw new Error('NO_CHANGE')
  // Author-directed revisions can remove substantial material. The review checks
  // whether the remaining prose fulfills the request and preserves required content.
  const minimumLength = hasRevisionInstruction ? 10 : Math.max(20, original.trim().length / 2)
  if (content.length < minimumLength || content.length > 50000) {
    throw new Error('REFINE_INCOMPLETE')
  }
  return content
}

function reviewFindings(review: EvalResult): Set<string> {
  const findings = blockingReviewFindings(review)
  for (const item of review.evaluations) if (item.violated) findings.add('rule:' + item.rule)
  if (review.rubricVersion !== CRITIC_RUBRIC_VERSION && review.final_score < 85) findings.add('overall-score')
  return findings
}

function blockingReviewFindings(review?: EvalResult | null): Set<string> {
  const findings = new Set<string>()
  if (!review) return findings
  const codeCounts = new Map<string, number>()
  for (const issue of review.continuityIssues || []) {
    if (!issue.blocking) continue
    const index = codeCounts.get(issue.code) ?? 0
    findings.add(`continuity:${issue.code}:${index}`)
    codeCounts.set(issue.code, index + 1)
  }
  if (review.requestAdherence?.followed === false) findings.add('request-adherence')
  for (const item of review.requirementFindings ?? []) if (item.status !== 'met') findings.add(`requirement:${item.id}`)
  for (const comment of review.paragraphComments || []) if (comment.severity === 'blocking') findings.add(`paragraph:${comment.paragraph}`)
  return findings
}

export function hasNewBlockingFindings(before: EvalResult | null, after: EvalResult): boolean {
  if (!before) return blockingReviewFindings(after).size > 0
  return blockingReviewFindings(after).size > blockingReviewFindings(before).size
}

export function compareRefinementReviews(before: EvalResult, after: EvalResult) {
  const previous = reviewFindings(before)
  const remaining = reviewFindings(after)
  const resolved = [...previous].filter(issue => !remaining.has(issue)).length
  const blockingDecreased = blockingReviewFindings(after).size < blockingReviewFindings(before).size
  return { before: before.final_score, after: after.final_score, resolved, remaining: remaining.size,
    noProgress: resolved === 0 && after.final_score <= before.final_score && !blockingDecreased }
}


export function isBetterRevision(best: EvalResult, candidate: EvalResult, minimumScore = 0): boolean {
  if (candidate.reviewStatus !== 'complete' || candidate.rubricVersion !== best.rubricVersion ||
    (candidate.reviewPreferencesVersion ?? 0) !== (best.reviewPreferencesVersion ?? 0) ||
    hasNewBlockingFindings(best, candidate)) return false
  const bestBlocking = blockingReviewFindings(best).size
  const candidateBlocking = blockingReviewFindings(candidate).size
  if (candidateBlocking < bestBlocking) {
    // Fewer blockers is better, but only when the score does not regress.
    // When either score is pending, blocking count alone decides.
    if (!candidate.scorePending && !best.scorePending && candidate.final_score < best.final_score) return false
    return true
  }
  if (candidateBlocking > bestBlocking) return false
  if (candidate.scorePending && best.scorePending) return false
  if (!candidate.scorePending && best.scorePending) return true
  return !candidate.scorePending && candidate.final_score > best.final_score && candidate.final_score >= minimumScore
}
