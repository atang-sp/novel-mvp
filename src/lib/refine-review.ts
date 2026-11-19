import type { EvalResult, ParagraphComment } from './eval-judge'

// A paragraph issue is prose, not the API's short continuity issueCode.
// Keep the full comment in feedback, including quotes longer than evidence's limit.
export function paragraphRefinementFeedback(comment: ParagraphComment): string {
  return JSON.stringify({
    paragraph: comment.paragraph,
    quote: comment.quote,
    ...(comment.priorQuote ? { priorQuote: comment.priorQuote } : {}),
    issue: comment.issue,
    suggestion: comment.suggestion,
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
    planEvidence: review.planEvidence,
  })
}

export function validateChapterRevision(original: string, revised: string): string {
  const content = revised.trim()
  if (!content || content === original.trim()) throw new Error('NO_CHANGE')
  // A short excerpt or a synopsis must never replace an entire chapter.
  if (content.length < Math.max(20, original.trim().length / 2) || content.length > 50000) {
    throw new Error('REFINE_INCOMPLETE')
  }
  return content
}

function reviewFindings(review: EvalResult): Set<string> {
  const findings = review.evaluations.filter(item => item.violated).map(item => 'rule:' + item.rule)
  for (const issue of review.continuityIssues || []) if (issue.blocking) findings.push('continuity:' + issue.code + ':' + issue.detail)
  if (review.final_score < 85) findings.push('overall-score')
  if (review.requestAdherence?.followed === false) findings.push('request-adherence')
  if (review.literaryScores && review.literaryScores.continuity < 70) findings.push('continuity-score')
  if (review.literaryScores && review.literaryScores.plotProgress < 65) findings.push('plot-score')
  return new Set(findings)
}

export function compareRefinementReviews(before: EvalResult, after: EvalResult) {
  const previous = reviewFindings(before)
  const remaining = reviewFindings(after)
  const resolved = [...previous].filter(issue => !remaining.has(issue)).length
  return { before: before.final_score, after: after.final_score, resolved, remaining: remaining.size,
    noProgress: resolved === 0 && after.final_score <= before.final_score }
}

export type RefinementCandidate = { content: string; review: EvalResult }

// Accept improvements only when neither score nor outstanding checks regress.
export function isBetterRevision(best: EvalResult, candidate: EvalResult): boolean {
  if (candidate.reviewStatus !== 'complete') return false
  if (candidate.needsRevision === false) return true
  const before = reviewFindings(best).size
  const after = reviewFindings(candidate).size
  return candidate.final_score >= best.final_score && after <= before &&
    (candidate.final_score > best.final_score || after < before)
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
  checkActive: () => void
}) {
  let best = initial
  let stalled = 0
  let rounds = 0
  let transientFailures = 0
  let reviewFailStreak = 0
  while (best.review.needsRevision !== false && stalled < 3) {
    options.checkActive()
    rounds++
    let content: string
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
    // Evaluation runs an AI judge too; a timeout or provider hiccup there must not
    // abort the session. Skip the comparison for this round and keep the best.
    let review: EvalResult | null = null
    try { review = await options.evaluate(content) }
    catch (error) {
      if (error instanceof Error && TRANSIENT_ERRORS.has(error.message) && transientFailures < MAX_TRANSIENT_FAILURES) {
        console.warn('[refine.transient]', { stage: 'evaluate', round: rounds, error: error.message, transientFailures: transientFailures + 1 })
        transientFailures++
        stalled++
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
        stalled++
        reviewFailStreak++
        if (reviewFailStreak >= 3) throw new Error('REVIEW_INCOMPLETE')
        continue
      }
      throw new Error('REVIEW_INCOMPLETE')
    }
    reviewFailStreak = 0
    options.checkActive()
    if (isBetterRevision(best.review, review)) {
      best = { content, review }
      stalled = 0
      options.onBest(best)
    } else stalled++
  }
  return { best, rounds, stalled, transientFailures }
}
