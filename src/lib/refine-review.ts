import type { EvalResult, ParagraphComment } from './eval-judge'

// A paragraph issue is prose, not the API's short continuity issueCode.
// Keep the full comment in feedback, including quotes longer than evidence's limit.
export function paragraphRefinementFeedback(comment: ParagraphComment): string {
  return JSON.stringify({
    paragraph: comment.paragraph,
    quote: comment.quote,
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
