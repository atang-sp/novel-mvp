import { continuityRepairParagraph, revisionEvidenceParagraph } from './chapter-revision-diff'
import type { EvalResult } from './eval-judge'
import { applyDraftPatches, refineParagraphSpan, resolveRefinePatch, type DraftPatch, type RefinePatch } from './refine-patch'
import { canRepairContinuityIssue, paragraphRefinementFeedback, requirementRepairFeedback, type ReviewRepair } from './refine-review'
import { proseParagraphSpans } from './prose-paragraphs'

export type RepairRow = {
  issue: ReviewRepair
  first?: number
  last?: number
  patch?: DraftPatch
  error?: string
  pending?: boolean
}

export function batchIssues(review: EvalResult): ReviewRepair[] {
  if (review.reviewStatus !== 'complete' || review.requirementConflict || (review.errorCode && review.errorCode !== 'REQUIREMENTS_UNVERIFIED')) return []
  const issues: ReviewRepair[] = []
  for (const item of review.requirementFindings ?? []) {
    if (item.status === 'unmet') issues.push({ feedback: requirementRepairFeedback(item), evidence: item.evidence })
  }
  for (const issue of review.continuityIssues ?? []) {
    if (issue.blocking !== false && canRepairContinuityIssue(issue)) {
      issues.push({ feedback: issue.detail, evidence: issue.evidence, issueCode: issue.code })
    }
  }
  if (review.errorCode === 'REQUIREMENTS_UNVERIFIED') {
    for (const comment of review.paragraphComments ?? []) {
      if (comment.severity === 'blocking' && comment.basis) issues.push({ feedback: paragraphRefinementFeedback(comment), evidence: comment.quote, paragraph: comment.paragraph })
    }
    return issues
  }
  if (!issues.length && !review.paragraphComments?.length && review.requestAdherence?.followed === false) {
    issues.push({ feedback: [review.requestAdherence.detail, review.requestAdherence.basis?.quote].filter(Boolean).join('\n') })
  }
  for (const comment of review.paragraphComments ?? []) {
    issues.push({ feedback: paragraphRefinementFeedback(comment), evidence: comment.quote, paragraph: comment.paragraph })
  }
  if (!issues.length) {
    for (const item of review.evaluations) if (item.violated) issues.push({ feedback: item.rule + '\n' + item.detail })
  }
  return issues.filter(item => item.feedback.trim())
}

export function locateRepair(content: string, issue: ReviewRepair): RepairRow {
  const first = issue.issueCode ? continuityRepairParagraph(content, issue)
    : revisionEvidenceParagraph(content, issue.evidence, issue.paragraph)
  if (first || !issue.evidence || issue.paragraph || issue.issueCode && ['OVERDUE_PROMISE', 'LOCAL_ARC_OPEN', 'REPEATED_PARAGRAPH'].includes(issue.issueCode)) return { issue, first }
  const match = resolveRefinePatch(content, { old: issue.evidence, replacement: '' })
  if (match?.start == null || match.end == null) return { issue }
  const spans = proseParagraphSpans(content)
  const begin = spans.findIndex(span => span.start <= match.start! && span.end > match.start!)
  const end = spans.findIndex(span => span.start < match.end! && span.end >= match.end!)
  return begin < 0 || end < begin ? { issue } : { issue, first: begin + 1, last: end + 1 }
}

export function mergeRepairs(content: string, rows: RepairRow[]) {
  const source = { id: 'repair', version: 0, content }
  const result = applyDraftPatches(source, source, rows.flatMap(row => row.patch ? [row.patch] : []))
  if (!result.trim() || result.length > 50000) throw new Error('PATCH_TOO_LARGE')
  return result
}

// All offsets refer to the frozen source. Never ask the model to reconcile competing edits.
export async function repairOnce(content: string, initial: RepairRow[], options: {
  signal: AbortSignal
  only?: number
  request: (row: RepairRow) => Promise<RefinePatch>
  publish: (rows: RepairRow[], content: string) => void
}) {
  const rows = initial.slice()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.patch || (options.only !== undefined && options.only !== i)) continue
    if (options.signal.aborted) break
    const set = (next: RepairRow) => {
      rows[i] = next
      options.publish(rows.slice(), mergeRepairs(content, rows))
    }
    try {
      const span = row.first && refineParagraphSpan(content, row.first, row.last)
      if (!span) throw new Error('TARGET_NOT_UNIQUE')
      if (rows.some(({ patch }) => patch && patch.start < span.end && patch.end > span.start)) throw new Error('OVERLAPPING_DRAFT_PATCH')
      set({ ...row, pending: true, error: undefined })
      const result = await options.request(row)
      options.signal.throwIfAborted()
      if (!result?.old || !result.replacement?.trim()) throw new Error('INVALID_SUGGESTION_PATCH')
      const fix = resolveRefinePatch(content, result, row.first, row.last)
      if (fix?.start == null || fix.end == null || (result.start != null && result.start !== fix.start) ||
        (result.end != null && result.end !== fix.end)) throw new Error('TARGET_NOT_UNIQUE')
      if (fix.old.trim() === fix.replacement.trim()) throw new Error('NO_CHANGE')
      const patch = { start: fix.start, end: fix.end, expected: fix.old, replacement: fix.replacement, ruleId: 'model-review-issue' }
      set({ ...row, patch, pending: false, error: undefined })
    } catch (error) {
      set({ ...row, pending: false, error: options.signal.aborted ? 'CANCELLED' : error instanceof Error ? error.message : 'REFINE_FAILED' })
    }
  }
  return mergeRepairs(content, rows)
}
