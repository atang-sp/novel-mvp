import type { EvalResult } from './eval-judge'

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
