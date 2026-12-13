'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import InlineDiff from '@/components/InlineDiff'
import type { ParagraphAssessment } from '@/lib/paragraph-review'

export type ParagraphComparison = {
  before: string
  replacement: string
  beforeScore: number
  score: number
  detail?: string
  requirementFindings?: ParagraphAssessment['requirementFindings']
  introducedBlocking?: boolean
  instructionMissed?: boolean
  applied?: boolean
  reviewPending?: boolean
  parkedId?: string
  trace?: string
}

function ParagraphRequirements({ findings }: { findings?: ParagraphAssessment['requirementFindings'] }) {
  const t = useTranslations('CriticPanel')
  return findings?.filter(finding => finding.status !== 'met').map(finding => (
    <div key={finding.id} className="border-l-2 border-amber-400 pl-2">
      <p><strong>{t(`requirement.${finding.status}`)}</strong> · “{finding.quote}”</p>
      {finding.detail && <p>{finding.detail}</p>}
      {finding.evidence && <blockquote>“{finding.evidence}”</blockquote>}
    </div>
  ))
}

export default function ParagraphRevisionPanel({ number, score, bestScore, canRestore, assessment, comparison,
  instruction, error, pending, disabled, hasSuggestion, onInstruction, onScore, onRefine, onRecheck, onAdopt, onRestore, onClose, onCancel }: {
  number: number
  score?: number
  bestScore?: number
  canRestore: boolean
  assessment?: ParagraphAssessment
  comparison?: ParagraphComparison
  instruction: string
  error?: string
  pending: boolean
  disabled: boolean
  hasSuggestion: boolean
  onInstruction: (value: string) => void
  onScore: () => void
  onRefine: () => void
  onAdopt: () => void
  onRecheck: () => void
  onRestore: () => void
  onClose: () => void
  onCancel: () => void
}) {
  const t = useTranslations('CriticPanel')
  const tr = useTranslations('Reader')
  return (
    <section aria-label={t('paragraphWorkspace', { number })} className="not-prose my-3 space-y-3 rounded-xl border border-stone-300 p-3 text-sm dark:border-stone-700">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong>{t('paragraphLabel', { number })}</strong>
        <span>{score === undefined ? t('unscored') : t('currentScore', { score })}</span>
        {bestScore !== undefined && <span>{t('bestScore', { score: bestScore })}</span>}
        <button type="button" className="ml-auto text-xs underline" onClick={pending ? onCancel : onClose}>{tr('cancel')}</button>
      </div>
      {assessment && <div className="space-y-1 text-xs">
        <p>{t('scoreContinuity')} {assessment.literaryScores.continuity} · {t('scorePlot')} {assessment.literaryScores.plotProgress} · {t('scoreProse')} {assessment.literaryScores.prose}</p>
        <p>{assessment.feedback}</p>
        <ParagraphRequirements findings={assessment.requirementFindings} />
        {assessment.blocking.map(issue => <div key={`${issue.code}-${issue.quote}-${issue.basis.quote}`} className="text-rose-700 dark:text-rose-300">
          <p>{issue.detail}</p>
          <blockquote>“{issue.quote}”</blockquote>
          <blockquote>“{issue.basis.quote}”</blockquote>
        </div>)}
      </div>}
      <label htmlFor="critic-paragraph-instruction" className="block font-medium">{t('paragraphInstruction')}</label>
      <Textarea id="critic-paragraph-instruction" value={instruction} maxLength={4000} rows={2} placeholder={t('paragraphInstructionHint')}
        disabled={pending || disabled} onChange={event => onInstruction(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={pending || disabled} onClick={onScore}>{t('scoreParagraph')}</Button>
        <Button type="button" size="sm" disabled={pending || disabled || (!hasSuggestion && !assessment && !instruction.trim())} onClick={onRefine}>{t('refineParagraph')}</Button>
        {canRestore && <Button type="button" variant="outline" size="sm" disabled={pending || disabled} onClick={onRestore}>{t('restoreBest')}</Button>}
      </div>
      {pending && <p role="status" className="text-xs">{t('paragraphWorking')}</p>}
      {error && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{error}</p>}
      {comparison && <section aria-label={t('revisionComparison')} className="space-y-2 border-t pt-3 text-xs">
        {!comparison.reviewPending && <div className="flex gap-3">
          <strong>{t('beforeScore', { score: comparison.beforeScore })}</strong>
          <strong>{t('afterScore', { score: comparison.score })}</strong>
        </div>}
        <InlineDiff before={comparison.before} after={comparison.replacement} />
        {comparison.detail && <p>{comparison.detail}</p>}
        {!comparison.applied && <ParagraphRequirements findings={comparison.requirementFindings} />}
        {comparison.introducedBlocking && <p className="text-rose-700 dark:text-rose-300">{t('newBlocking')}</p>}
        {comparison.instructionMissed && <p>{t('instructionMissed')}</p>}
        {comparison.applied ? <p>{t('comparisonApplied')}</p> : <>
          <p>{t('originalKept')}</p>
          {comparison.reviewPending
            ? <Button type="button" variant="outline" size="sm" disabled={pending || disabled} onClick={onRecheck}>{tr('revisionRetryReview')}</Button>
            : <Button type="button" variant="outline" size="sm" disabled={pending || disabled} onClick={onAdopt}>{t('adoptCandidate')}</Button>}
        </>}
      </section>}
    </section>
  )
}
