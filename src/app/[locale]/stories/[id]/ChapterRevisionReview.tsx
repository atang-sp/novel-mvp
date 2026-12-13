'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { continuityRepairParagraph, revisionEvidenceParagraph } from '@/lib/chapter-revision-diff'
import type { EvalResult } from '@/lib/eval-judge'
import { proseParagraphSpans } from '@/lib/prose-paragraphs'
import { refineParagraphSpan } from '@/lib/refine-patch'
import { canRepairContinuityIssue, paragraphRefinementFeedback, requirementRepairFeedback, type ReviewRepair } from '@/lib/refine-review'

type Issue = { detail: string; quote?: string; repair?: ReviewRepair }
type Editor = { kind: 'chapter' | 'instruction'; text: string } | { kind: 'paragraph'; text: string; number: number }

function revisionIssues(review: EvalResult, content: string): Issue[] {
  const issues: Issue[] = []
  for (const comment of review.paragraphComments || []) {
    const paragraph = revisionEvidenceParagraph(content, comment.quote, comment.paragraph)
    issues.push({ detail: [comment.issue, comment.suggestion].filter(Boolean).join('\n'), quote: comment.quote,
      repair: { paragraph, feedback: paragraphRefinementFeedback(comment), evidence: comment.quote } })
  }
  for (const finding of review.requirementFindings || []) {
    if (finding.status === 'met') continue
    const paragraph = revisionEvidenceParagraph(content, finding.evidence)
    const feedback = requirementRepairFeedback(finding)
    issues.push({ detail: feedback, quote: finding.evidence,
      repair: finding.status === 'unmet' ? { paragraph, feedback, evidence: finding.evidence } : undefined })
  }
  for (const issue of review.continuityIssues || []) {
    if (issue.code === 'MISSING_CONTEXT') continue
    const paragraph = continuityRepairParagraph(content, { issueCode: issue.code, evidence: issue.evidence })
    issues.push({ detail: issue.detail, quote: issue.evidence,
      repair: canRepairContinuityIssue(issue) ? { paragraph, feedback: issue.detail, evidence: issue.evidence, issueCode: issue.code } : undefined })
  }
  const detail = review.revisionGoal?.detail || review.requestAdherence?.detail
  if (detail && !issues.some(issue => issue.detail.includes(detail))) {
    const evidence = review.revisionGoal?.evidence
    const paragraph = revisionEvidenceParagraph(content, evidence)
    issues.push({ detail, quote: evidence,
      repair: review.revisionGoal?.status === 'unmet' || review.requestAdherence?.followed === false
        ? { paragraph, feedback: [detail, review.requestAdherence?.basis?.quote].filter(Boolean).join('\n'), evidence } : undefined })
  }
  for (const item of review.evaluations || []) {
    if (item.violated && item.detail.trim()) issues.push({ detail: item.detail, repair: { feedback: `${item.rule}\n${item.detail}` } })
  }
  return issues
}

export default function ChapterRevisionReview({
  content, instruction, review, status, canApply, busy, editable, error, onRetry, onRepair, onEdit, onClarify, onRetryMemory,
}: {
  content: string
  instruction: string
  review?: EvalResult
  status: 'checking' | 'finished' | 'failed'
  canApply: boolean
  busy: boolean
  editable: boolean
  error?: string
  onRetry: () => void
  onRepair: (repair: ReviewRepair) => void
  onEdit: (text: string, paragraph?: number) => boolean
  onClarify: (instruction: string) => boolean
  onRetryMemory?: () => void
}) {
  const t = useTranslations('Reader')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [location, setLocation] = useState<number | null>(null)
  const [choosing, setChoosing] = useState<{ index: number; paragraph: string } | null>(null)
  const paragraphCount = useMemo(() => proseParagraphSpans(content).length, [content])
  const issues = useMemo(() => review ? revisionIssues(review, content) : [], [review, content])
  useEffect(() => {
    setLocation(null)
    setEditor(null)
  }, [content, instruction])
  useEffect(() => { setChoosing(null) }, [review])
  const conflict = review?.requirementConflict
  const missingContext = error === t('contextPending') ||
    review?.continuityIssues?.some(issue => issue.code === 'MISSING_CONTEXT')
  const revisionUnmet = review?.revisionGoal?.status === 'unmet' || review?.requestAdherence?.followed === false
  const incomplete = !!review?.errorCode || (!canApply && !instruction && !review?.needsRevision) || status === 'failed' || review?.reviewStatus !== 'complete' || review?.revisionGoal?.status === 'unverified' ||
    (!!instruction && !review?.revisionGoal && !review?.requestAdherence && !review?.requirementConflict)
  const readyLabel = instruction ? 'revisionRequirementsMet' : 'revisionReviewComplete'
  const label = status === 'checking' ? 'revisionChecking' : canApply && (instruction || !review?.needsRevision) ? readyLabel
    : incomplete && !revisionUnmet ? 'revisionReviewIncomplete' : 'revisionReviewIssues'
  const located = location ? refineParagraphSpan(content, location) : null

  const openEditor = (next: Editor) => {
    setEditor(next)
    requestAnimationFrame(() => document.getElementById('revision-candidate-editor')?.focus())
  }

  const openParagraph = (number: number) => {
    const span = refineParagraphSpan(content, number)
    if (span) openEditor({ kind: 'paragraph', number, text: content.slice(span.start, span.end) })
  }

  return <div className="space-y-3 text-sm">
    <p role="status">{t(label)}</p>
    {error && !missingContext && <p>{error}</p>}
    {incomplete && !error && review?.reviewStatus === 'incomplete' && review.feedback && <p>{review.feedback}</p>}
    {incomplete && review?.requestId && <small>{t('requestRef', { id: review.requestId })}</small>}
    {missingContext && <p>{t('contextPending')}</p>}
    {conflict && <div className="space-y-2 rounded-lg border p-3">
      <p>{conflict.question}</p>
      {conflict.quotes.map((quote, index) => <blockquote key={index}>{quote}</blockquote>)}
      {editable && <Button type="button" variant="outline" size="sm" disabled={busy}
        onClick={() => openEditor({ kind: 'instruction', text: '' })}>{t('revisionClarify')}</Button>}
    </div>}
    {issues.length > 0 && <ul className="space-y-2">
      {issues.map(({ detail, quote, repair }, index) => {
        const choice = choosing?.index === index ? choosing : null
        const chosen = Number(choice?.paragraph)
        const number = repair?.paragraph ?? (Number.isInteger(chosen) && chosen > 0 && chosen <= paragraphCount ? chosen : undefined)
        return <li key={index} className="space-y-2 rounded-lg border p-3">
          <p className="whitespace-pre-wrap">{detail}</p>
          {quote && <blockquote className="whitespace-pre-wrap border-l-2 pl-2">{quote}</blockquote>}
          {choice && <label className="flex items-center gap-2">
            {t('revisionParagraphNumber')}
            <input type="number" min={1} max={paragraphCount} value={choice.paragraph} className="w-20 rounded border px-2 py-1"
              onChange={event => setChoosing({ index, paragraph: event.target.value })} />
          </label>}
          {repair && <div className="flex flex-wrap gap-2">
            {editable && !number && !choice && <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => setChoosing({ index, paragraph: '' })}>{t('revisionChooseParagraph')}</Button>}
            {number && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => {
              setLocation(number)
              requestAnimationFrame(() => document.getElementById('revision-located-paragraph')?.focus())
            }}>{t('revisionLocateParagraph')}</Button>}
            {editable && <Button type="button" variant="outline" size="sm" disabled={busy || !!editor || (!!choice && !number)}
                onClick={() => onRepair({ ...repair, paragraph: number })}>{t('revisionRepairParagraph')}</Button>
            }
            {number && editable &&
              <Button type="button" variant="outline" size="sm" disabled={busy}
                onClick={() => openParagraph(number)}>{t('revisionEditParagraph')}</Button>
            }
          </div>}
        </li>
      })}
    </ul>}
    {located && <div id="revision-located-paragraph" tabIndex={-1} className="space-y-1 rounded-lg border bg-white p-3">
      <strong>{t('revisionChangedParagraph', { number: location! })}</strong>
      <p className="whitespace-pre-wrap">{content.slice(located.start, located.end)}</p>
    </div>}
    {review?.feedback && !canApply && !issues.length && <p className="whitespace-pre-wrap">{review.feedback}</p>}
    <div className="flex flex-wrap gap-2">
      {status !== 'checking' && incomplete && !conflict && <Button type="button" variant="outline" disabled={busy} onClick={onRetry}>{t('revisionRetryReview')}</Button>}
      {onRetryMemory && missingContext && <Button type="button" variant="outline" disabled={busy} onClick={onRetryMemory}>{t('retryMemory')}</Button>}
      {editable && !editor && <Button type="button" variant="outline" disabled={busy}
        onClick={() => openEditor({ kind: 'chapter', text: content })}>{t('revisionEditCandidate')}</Button>}
    </div>
    {editor && <div className="space-y-2">
      <label htmlFor="revision-candidate-editor" className="font-medium">
        {t(editor.kind === 'instruction' ? 'revisionClarify' : editor.kind === 'paragraph' ? 'revisionEditParagraph' : 'revisionEditCandidate')}
      </label>
      <Textarea id="revision-candidate-editor" value={editor.text} rows={editor.kind === 'chapter' ? 8 : 4}
        maxLength={editor.kind === 'instruction' ? 4000 : 50000}
        onChange={event => setEditor({ ...editor, text: event.target.value })} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy || (editor.kind !== 'paragraph' && !editor.text.trim())} onClick={() => {
          const applied = editor.kind === 'instruction' ? onClarify(editor.text)
            : onEdit(editor.text, editor.kind === 'paragraph' ? editor.number : undefined)
          if (applied) {
            setEditor(null)
            setLocation(null)
          }
        }}>{t('revisionApplyAndReview')}</Button>
        <Button type="button" variant="outline" onClick={() => setEditor(null)}>{t('cancel')}</Button>
      </div>
    </div>}
  </div>
}
