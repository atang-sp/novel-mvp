import { CRITIC_RUBRIC_VERSION, type EvalResult, type ParagraphComment } from './eval-judge'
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

export type RefinementCandidate = { content: string; review: EvalResult }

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

// Errors from revise or evaluate that indicate a transient service issue; the loop
// should skip the round rather than abort the entire refinement session.
const TRANSIENT_ERRORS = new Set([
  'REFINE_INCOMPLETE', 'SERVER_BUSY', 'RATE_LIMIT_UNAVAILABLE',
  'REFINE_CONTEXT_PENDING', 'REVIEW_INCOMPLETE', 'REFINE_TIMEOUT',
])

// A session runs several rounds with two AI calls each, so a handful of transient
// failures (timeout, server busy, provider hiccup) must not end it.
const MAX_TRANSIENT_FAILURES = 4

export async function refineUntilStable(initial: RefinementCandidate, options: {
  revise: (best: RefinementCandidate, round: number) => Promise<string>
  evaluate: (content: string) => Promise<EvalResult | null>
  onBest: (best: RefinementCandidate) => void
  onRejected?: (baseline: RefinementCandidate, candidate: RefinementCandidate) => void
  minimumScore?: number
  checkActive: () => void
}) {
  let best = initial
  let stalled = 0
  let rounds = 0
  let transientFailures = 0
  let reviewFailStreak = 0
  let content: string | undefined
  while (best.review.needsRevision !== false && stalled < 3) {
    options.checkActive()
    if (content === undefined) {
      rounds++
      try { content = await options.revise(best, rounds) }
      catch (error) {
        if (error instanceof Error && error.message === 'NO_CHANGE') { stalled++; continue }
        if (error instanceof Error && TRANSIENT_ERRORS.has(error.message) && transientFailures < MAX_TRANSIENT_FAILURES) {
          console.warn('[refine.transient]', { stage: 'revise', round: rounds, error: error.message, transientFailures: transientFailures + 1 })
          transientFailures++
          stalled++
          continue
        }
        throw error
      }
      options.checkActive()
    }
    // A temporary judge failure leaves the same candidate pending for retry.
    let review: EvalResult | null = null
    try { review = await options.evaluate(content) }
    catch (error) {
      if (error instanceof Error && TRANSIENT_ERRORS.has(error.message) && transientFailures < MAX_TRANSIENT_FAILURES) {
        console.warn('[refine.transient]', { stage: 'evaluate', round: rounds, error: error.message, transientFailures: transientFailures + 1 })
        transientFailures++
        reviewFailStreak++
        if (reviewFailStreak >= 3) throw new Error('REVIEW_INCOMPLETE')
        continue
      }
      throw error
    }
    if (!review || review.reviewStatus !== 'complete') {
      if (review?.retryable !== false && transientFailures < MAX_TRANSIENT_FAILURES) {
        console.warn('[refine.transient]', { stage: 'evaluate', round: rounds, error: review?.errorCode || 'REVIEW_INCOMPLETE', transientFailures: transientFailures + 1 })
        transientFailures++
        reviewFailStreak++
        if (reviewFailStreak >= 3) throw new Error('REVIEW_INCOMPLETE')
        continue
      }
      throw new Error('REVIEW_INCOMPLETE')
    }
    reviewFailStreak = 0
    options.checkActive()
    const candidate = { content, review }
    content = undefined
    if (isBetterRevision(best.review, review, options.minimumScore)) {
      best = candidate
      stalled = 0
      options.onBest(best)
    } else {
      stalled++
      options.onRejected?.(best, candidate)
    }
  }
  return { best, rounds, stalled, transientFailures }
}
