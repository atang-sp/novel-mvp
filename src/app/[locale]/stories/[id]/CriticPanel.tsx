'use client'

import React, { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, XCircle, RotateCcw, ChevronDown, ChevronUp, Wand2, ShieldAlert, BookOpen, Flame, Check, ChevronRight, Copy, Save, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CRITIC_RUBRIC_VERSION, hasSaveReceipt, type EvalResult, type SpEvalDimension } from '@/lib/eval-judge'
import { reviewReportText } from '@/lib/review-report'
import InlineDiff from '@/components/InlineDiff'
import { useLocale, useTranslations } from 'next-intl'
import type { RequirementFinding } from '@/lib/author-requirements'
import { batchIssues } from '@/lib/review-repair'
import { canRepairContinuityIssue, paragraphRefinementFeedback, requirementRepairFeedback, spFindingRefinementFeedback, type ReviewRepair } from '@/lib/refine-review'

interface CriticPanelProps {
  refillStoryId?: string
  refillChapter?: number
  evalReport: EvalResult | null
  isEvaluating: boolean
  isRefining: boolean
  canRefine: boolean
  refineMessage?: string
  refineFailed?: boolean
  isOpen: boolean
  onClose: () => void
  onStopRefine?: () => void
  onCancelReview?: () => void
  stopRefineLabel?: string
  onDeepReview?: () => void
  onRefine: () => void
  onReEvaluate: () => void
  onEditRequirements?: () => void
  onEditDraft?: () => void
  onOpenRevision?: (quote?: string) => void
  onOpenContinuation?: () => void
  onRetryMemory?: () => void
  onWakeMemory?: () => void
  onLocateRequirement?: (finding: RequirementFinding) => void
  onAcceptAndSave?: () => void
  onDirectSave?: () => void
  onJumpToQuote?: (paragraph: number, quote: string) => void
  onEditParagraph?: (paragraph: number, comment: NonNullable<EvalResult['paragraphComments']>[number]) => void
  onRepairIssue?: (issue: ReviewRepair) => void
  repairDisabled?: boolean
  isRepairingIssue?: boolean
  bestScore?: number
  onPreviewBest?: () => void
  chapterComparison?: { before: string; after: string; beforeScore?: number; score: number; historical: boolean }
  onAdoptChapter?: () => void
  onDismissChapter?: () => void
  isSaving?: boolean
  theme?: 'paper' | 'eye' | 'night'
}

export default function CriticPanel({
  evalReport,
  refillStoryId,
  refillChapter,
  isEvaluating,
  isRefining,
  canRefine,
  refineMessage,
  refineFailed = false,
  isOpen,
  onClose,
  onDeepReview,
  onRefine,
  onStopRefine,
  onCancelReview,
  stopRefineLabel,
  onReEvaluate,
  onEditRequirements,
  onEditDraft,
  onOpenRevision,
  onOpenContinuation,
  onRetryMemory,
  onWakeMemory,
  onLocateRequirement,
  onAcceptAndSave,
  onDirectSave,
  onJumpToQuote,
  onEditParagraph,
  onRepairIssue,
  repairDisabled = false,
  isRepairingIssue = false,
  bestScore,
  onPreviewBest,
  chapterComparison,
  onAdoptChapter,
  onDismissChapter,
  isSaving = false,
  theme = 'paper'
}: CriticPanelProps) {
  const t = useTranslations('CriticPanel')
  const tReader = useTranslations('Reader')
  const tChecklist = useTranslations('RequirementChecklist')
  const locale = useLocale()
  const [copyStatus, setCopyStatus] = useState<'copied' | 'copyFailed' | null>(null)
  const [showAllRules, setShowAllRules] = useState(false)
  const [isMinimized, setIsMinimized] = useState(false)
  const [showAdvancedDetails, setShowAdvancedDetails] = useState(false)
  const [issueDetailsExpanded, setIssueDetailsExpanded] = useState<Set<string>>(new Set())
  const isNight = theme === 'night'
  
  const finalScore = evalReport?.final_score ?? 0
  const literaryScores = evalReport?.literaryScores
  const isIncomplete = evalReport?.reviewStatus !== 'complete'
  const rubricIncomplete = evalReport?.rubricIncomplete === true
  const scorePending = evalReport?.scorePending === true || rubricIncomplete
  const isLegacy = !!evalReport && evalReport.rubricVersion !== CRITIC_RUBRIC_VERSION
  const isPassing = hasSaveReceipt(evalReport)
  const awaitingEvidence = !isPassing && !isIncomplete && !evalReport?.needsRevision
  const repairCount = evalReport ? batchIssues(evalReport).length : 0
  const violations = (evalReport?.evaluations || []).filter(e => e.violated)
  const passings = (evalReport?.evaluations || []).filter(e => !e.violated)

  const issueCount = useMemo(() => {
    if (!evalReport) return { blocking: 0, major: 0, minor: 0, total: 0 }
    const comments = evalReport.paragraphComments ?? []
    const blocking = comments.filter(c => c.severity === 'blocking').length +
      (evalReport.continuityIssues?.filter(i => i.blocking)?.length ?? 0) +
      (evalReport.requirementFindings?.filter(f => f.status === 'unmet')?.length ?? 0) +
      (evalReport.requestAdherence?.followed === false ? 1 : 0)
    const major = comments.filter(c => c.severity === 'major').length +
      violations.length
    const minor = comments.filter(c => c.severity === 'minor').length
    return { blocking, major, minor, total: blocking + major + minor }
  }, [evalReport, violations])

  React.useEffect(() => {
    if (isOpen) setIsMinimized(false)
  }, [isOpen])

  if (!isOpen) return null

  if (isMinimized) {
    return (
      <button
        onClick={() => setIsMinimized(false)}
        className={`fixed top-1/2 right-0 -translate-y-1/2 z-50 p-2.5 rounded-l-xl shadow-lg border-y border-l transition-all hover:-translate-x-1 ${
          isNight ? 'bg-stone-800 text-stone-200 border-stone-700' : 'bg-white text-stone-700 border-stone-200'
        }`}
        title={t('title')}
      >
        <Flame className="w-5 h-5 text-rose-500 animate-pulse" />
      </button>
    )
  }

  const toggleIssueDetail = (key: string) => {
    setIssueDetailsExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const actionsDisabled = isEvaluating || isRefining || isSaving || isRepairingIssue
  const repairButton = (issue: ReviewRepair) => onRepairIssue && issue.feedback.trim() && (
    <Button type="button" variant="outline" size="sm" className="mt-2" disabled={actionsDisabled || repairDisabled}
      onClick={() => onRepairIssue(issue)}>{tReader('revisionRepairParagraph')}</Button>
  )
  const needsTextChanges = !!evalReport && (!isIncomplete || ['DETERMINISTIC_BLOCKED', 'DRAFT_TOO_SHORT'].includes(evalReport.errorCode ?? '') ||
    evalReport.requirementFindings?.some(item => item.status === 'unmet') ||
    evalReport.continuityIssues?.some(issue => issue.blocking && !['MISSING_CONTEXT', 'REVIEW_FAILED'].includes(issue.code)))
  const retryLabel = evalReport?.errorCode === 'CHAPTER_PLAN_MISSING' ? t('reviewDraftOnly')
    : canRefine ? t('retryChapterReview') : t('retryParagraphComments')

  const handleExport = async () => {
    if (!evalReport) return
    try {
      await navigator.clipboard.writeText(reviewReportText(evalReport, locale))
      setCopyStatus('copied')
    } catch { setCopyStatus('copyFailed') }
  }

  const translateRule = (rule: string) => {
    switch (rule) {
      case '缺乏铺垫与设定': return t('ruleSetup')
      case '逻辑与人体工学硬伤': return t('ruleErgonomics')
      case '回避光裸': return t('ruleExposure')
      case '脱裤太痛快/缺乏极致羞耻': return t('ruleShame')
      case '心理描写单薄/行为降智': return t('rulePsychology')
      case '流水账报数与注水': return t('rulePacing')
      case '文风油腻与霸总感': return t('ruleStyle')
      case '低俗与媚俗': return t('ruleTaste')
      case '自我重复与复制粘贴': return t('ruleRepetition')
      case '书面化身体用词': return t('ruleFormalBodyLanguage')
      default: return rule
    }
  }

  return (
    <aside
      id="critic-panel"
      aria-label={t('aria')}
      className={`flex max-h-[75dvh] w-full flex-col rounded-2xl border shadow-lg backdrop-blur-xl transition-all duration-300 animate-in fade-in slide-in-from-bottom-5 lg:sticky lg:top-6 lg:w-[21rem] xl:w-96 lg:max-h-[calc(100dvh-3rem)] ${
        isNight
          ? 'bg-stone-900/95 border-stone-700/80 text-stone-100 shadow-black/60'
          : 'bg-white/95 border-stone-200/90 text-stone-800 shadow-stone-400/40'
      }`}
    >
      {/* Header bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5 sm:py-3.5 border-b border-stone-200/40 dark:border-stone-800/60 bg-gradient-to-r from-rose-500/10 via-amber-500/5 to-transparent rounded-t-2xl">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-rose-500/15 text-rose-500 ring-1 ring-rose-500/30">
            <Flame className="w-4 h-4 animate-pulse" />
          </div>
          <h3 className="text-sm font-bold tracking-tight text-stone-900 dark:text-stone-100">{t('title')}</h3>
        </div>

        <div className="flex items-center gap-1.5">
          {evalReport && (
            <Button variant="ghost" size="sm" onClick={handleExport}
              className="h-7 px-2 text-xs text-stone-500 hover:text-stone-900 dark:hover:text-stone-100" title={tReader('export')}>
              <Copy className="w-3.5 h-3.5 mr-1" />{tReader('export')}
            </Button>
          )}
          {(!evalReport || isIncomplete || evalReport.errorCode === 'REQUIREMENTS_UNVERIFIED' || (awaitingEvidence && canRefine) || (scorePending && !evalReport.coreReview) || isLegacy || (refillChapter && !isPassing)) && <Button
            id="critic-re-eval-btn" variant="ghost" size="sm" onClick={onReEvaluate} disabled={actionsDisabled}
            className="h-7 px-2 text-xs text-stone-500 hover:text-stone-900 dark:hover:text-stone-100"
            title={evalReport && isLegacy && !isIncomplete ? t('updateRubric') : evalReport ? retryLabel : t('generateParagraphComments')}>
            <RotateCcw className={`w-3.5 h-3.5 mr-1 ${isEvaluating ? 'animate-spin' : ''}`} />
            {isEvaluating ? t('evaluatingShort') : evalReport && isLegacy && !isIncomplete ? t('updateRubric') : evalReport ? retryLabel : t('generateParagraphComments')}
          </Button>}
          <button type="button" onClick={() => setIsMinimized(true)}
            className="p-1.5 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors" title={t('minimize')}>
            <ChevronRight className="w-4 h-4" />
          </button>
          <button id="critic-close-btn" onClick={onClose}
            className="p-1.5 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors" aria-label={t('close')}>
            ✕
          </button>
        </div>
      </div>

      {(isRefining || isRepairingIssue) && onStopRefine && <Button variant="outline" className="mx-5 my-3" onClick={onStopRefine}>{stopRefineLabel}</Button>}
      {copyStatus && <p role={copyStatus === 'copyFailed' ? 'alert' : 'status'} className="px-5 py-2 text-xs">{tReader(copyStatus)}</p>}
      {isRepairingIssue && <p role="status" className="px-5 py-2 text-xs">{tReader('reviewIssueWorking')}</p>}

      {/* Evaluating Skeleton */}
      {isEvaluating && (
        <div className="p-6 text-center space-y-3">
          <div className="inline-flex p-3 rounded-full bg-amber-500/10 text-amber-500 animate-spin"><RotateCcw className="w-6 h-6" /></div>
          <p className="text-sm font-medium text-stone-700 dark:text-stone-300">{t('loading')}</p>
          {onCancelReview && <Button type="button" size="sm" variant="outline" onClick={onCancelReview}>{tReader('cancelReview')}</Button>}
        </div>
      )}

      {refineMessage && (
        <p role={refineFailed ? 'alert' : 'status'} className={`mx-5 my-3 rounded-lg border px-3 py-2 text-xs ${refineFailed ? 'border-rose-300 bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200' : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'}`}>
          {refineMessage}
        </p>
      )}

      {bestScore !== undefined && <div className="flex flex-wrap items-center gap-2 px-5 pt-3 text-xs">
        <strong>{t('bestScore', { score: bestScore })}</strong>
        {onPreviewBest && <Button type="button" variant="outline" size="sm" disabled={actionsDisabled} onClick={onPreviewBest}>{t('restoreBestChapter')}</Button>}
      </div>}

      {chapterComparison && <section aria-label={t('revisionComparison')} className="mx-4 my-2 shrink-0 max-h-[30dvh] space-y-2 overflow-y-auto rounded-lg border p-3 text-xs sm:mx-5">
        <div className="flex gap-3">
          <strong>{chapterComparison.beforeScore === undefined ? t('unscored') : t('beforeScore', { score: chapterComparison.beforeScore })}</strong>
          <strong>{t('afterScore', { score: chapterComparison.score })}</strong>
        </div>
        <InlineDiff before={chapterComparison.before} after={chapterComparison.after} theme={theme} />
        <p>{t(chapterComparison.historical ? 'historicalScore' : 'originalKept')}</p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onAdoptChapter} disabled={actionsDisabled}>{t('adoptCandidate')}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={onDismissChapter}>{tReader('cancel')}</Button>
        </div>
      </section>}

      {!isEvaluating && !evalReport && (
        <p className="px-5 py-4 text-sm text-stone-500 dark:text-stone-400">{t('noReport')}</p>
      )}

      {/* === Main Content: Summary -> One-click fix -> Issues -> Advanced === */}
      {!isEvaluating && evalReport && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {evalReport.instructionHistoryIncomplete && <p className="text-xs text-stone-600 dark:text-stone-400">{t('instructionHistoryIncomplete')}</p>}
          {evalReport.requestId && !isPassing && <small>{tReader('requestRef', {id:evalReport.requestId})}</small>}
          {evalReport.errorCode === 'REQUIREMENTS_UNVERIFIED' && <p className="text-xs">{t('requirementsUnverified')}</p>}

          {/* SECTION 1: Score & Verdict Summary */}
          <div className={`p-4 rounded-xl border flex items-center justify-between gap-4 transition-colors ${
            isPassing
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-950 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-950 dark:text-rose-200'
          }`}>
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider">
                {isPassing ? (
                  <><CheckCircle2 className="w-4 h-4 text-emerald-500" /><span className="text-emerald-700 dark:text-emerald-400">{t('reviewPassed')}</span></>
                ) : (
                  <><AlertTriangle className="w-4 h-4 text-rose-500" /><span className="text-rose-700 dark:text-rose-400">{isIncomplete ? t('incomplete') : awaitingEvidence ? t(canRefine ? 'reportOnly' : 'critiqueDone') : t('changesRequired')}</span></>
                )}
              </div>
              {!isIncomplete && <p className="text-xs text-stone-600 dark:text-stone-400">
                {isPassing
                  ? violations.length ? t('passedWithNotes', { count: violations.length }) : t('passedDescription')
                  : awaitingEvidence ? (canRefine ? tReader('reviewRequired') : '') : scorePending && !evalReport.coreReview ? t('partialScoringDescription') : violations.length ? t('violationDescription', { count: violations.length }) : t('reviewNeedsRevisionDescription')}
              </p>}
            </div>
          </div>
          {evalReport.feedback && !(awaitingEvidence && evalReport.coreReview) && evalReport.errorCode !== 'REQUIREMENTS_UNVERIFIED' && (
            <div className="p-3 rounded-xl bg-stone-100/70 dark:bg-stone-800/60 border border-stone-200/50 dark:border-stone-700/50 text-xs">
              <span className="font-semibold text-stone-800 dark:text-stone-200 block mb-1">💬 {t('feedback')}</span>
              <p className="italic text-stone-600 dark:text-stone-400 leading-relaxed">{evalReport.feedback}</p>
            </div>
          )}


          {evalReport.coreReview && onDeepReview && <Button size="sm" variant="outline" disabled={actionsDisabled} onClick={onDeepReview}>{t('deepReview')}</Button>}
          {repairCount > 0 && evalReport.needsRevision && evalReport.reviewStatus === 'complete' && canRefine && !isLegacy && (
            <Button
              id="critic-auto-refine-btn" onClick={onRefine} disabled={actionsDisabled}
              className="w-full text-sm">
              <Wand2 className={`w-5 h-5 ${isRefining ? 'animate-spin' : ''}`} />
              {isRefining ? t('refining') : issueCount.total > 0 ? t('refineWithCount', { count: repairCount }) : t('refine')}
            </Button>
          )}
          {!isPassing && issueCount.total > 0 && (
            <p className="text-center text-[11px] text-stone-500 dark:text-stone-400">{t('issuesSummary', issueCount)}</p>
          )}

          {/* SECTION 3: Issue details (collapsible) */}

          {/* Requirement conflict — always visible, needs user decision */}
          {evalReport.requirementConflict && (
            <section aria-label={t('requirementConflict')} className="space-y-2 rounded-lg border border-amber-400 p-3 text-xs">
              <strong>{t('requirementConflict')}</strong>
              <p>{evalReport.requirementConflict.question}</p>
              {evalReport.requirementConflict.quotes.map(quote => <blockquote key={quote} className="border-l-2 pl-2">&quot;{quote}&quot;</blockquote>)}
              {onOpenRevision && <Button type="button" size="sm" variant="outline" disabled={actionsDisabled}
                onClick={() => onOpenRevision()}>{t('resolveRequirementConflict')}</Button>}
            </section>
          )}

          {/* Continuity issues */}
          {!!evalReport.continuityIssues?.length && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
              <strong>{t('continuityGate')}</strong>
              <ul className="mt-2 space-y-2 list-disc pl-4">{evalReport.continuityIssues.map((issue, index) => <li key={`${issue.code}-${index}`}>
                <p>{issue.code === 'MISSING_CONTEXT' ? t('missingContext') : issue.detail}</p>
                {issue.evidence && <blockquote className="border-l-2 pl-2">{issue.evidence}</blockquote>}
                {issue.downstream && refillStoryId && <div className="mt-1 space-y-1">
                  <a href={`/${locale}/stories/${refillStoryId}?chapter=${issue.downstream.sequence}&view=chapter`} target="_blank" rel="noopener" className="font-medium underline">
                    {tReader('refillDownstreamChapter', { chapter: issue.downstream.sequence })}
                  </a>
                  <blockquote className="border-l-2 pl-2">{issue.downstream.quote}</blockquote>
                </div>}
                {canRepairContinuityIssue(issue) && repairButton({ feedback: issue.detail, evidence: issue.evidence, issueCode: issue.code })}
              </li>)}</ul>
            </div>
          )}

          {/* Request adherence */}
          {evalReport.requestAdherence && (
            <div className={`rounded-lg border p-3 text-xs ${evalReport.requestAdherence.followed ? 'border-emerald-300 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100' : 'border-rose-300 bg-rose-50 text-rose-950 dark:bg-rose-950/30 dark:text-rose-100'}`}>
              <strong>{t('requestAdherence')}: {evalReport.requestAdherence.followed ? t('requestFollowed') : t('requestMissed')}</strong>
              <p className="mt-1 leading-relaxed">{evalReport.requestAdherence.detail}</p>
              {evalReport.requestAdherence.basis && <blockquote className="mt-2 border-l-2 border-current pl-2">&quot;{evalReport.requestAdherence.basis.quote}&quot;</blockquote>}
              {!evalReport.requestAdherence.followed && repairButton({
                feedback: [evalReport.requestAdherence.detail, evalReport.requestAdherence.basis?.quote].filter(Boolean).join('\n'),
              })}
            </div>
          )}

          {/* Requirement findings — collapsible items */}
          {!!evalReport.requirementFindings?.length && (
            <section aria-label={t('requestAdherence')} className="space-y-2 text-xs">
              <h4 className="font-semibold">{t('requestAdherence')}</h4>
              {[...evalReport.requirementFindings].sort((left, right) =>
                Number(left.status === 'met') - Number(right.status === 'met')).map(finding => {
                const key = `req-${finding.id}`
                const expanded = finding.status === 'met' ? issueDetailsExpanded.has(key) : !issueDetailsExpanded.has(key)
                return (
                  <div key={finding.id} className={`rounded-lg border p-2 ${finding.status === 'met' ? '' : 'border-amber-400'}`}>
                    <button type="button" className="w-full text-left flex items-center gap-2" onClick={() => toggleIssueDetail(key)}>
                      {expanded ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
                      <strong>{t(`requirement.${finding.status}`)}</strong>
                      <span className="truncate text-stone-600 dark:text-stone-400">&quot;{finding.quote}&quot;</span>
                    </button>
                    {expanded && <div className="mt-2 space-y-1 pl-5">
                      {finding.range && finding.range !== 'chapter' && <span className="text-stone-500">{t('scopeOffsets', finding.range)}</span>}
                      <blockquote className="border-l-2 pl-2">&quot;{finding.quote}&quot;</blockquote>
                      {onLocateRequirement && finding.sourceKey && finding.range === null &&
                        <Button type="button" variant="outline" size="sm" disabled={isSaving || isRefining}
                          onClick={() => onLocateRequirement(finding)}>{tChecklist('locateScope')}</Button>}
                      {finding.status === 'unverified' && <p>{t(`gap.${finding.factEvidenceGap ? 'fact' : finding.gap ?? 'uncertain'}`)}</p>}
                      {finding.detail && <p>{finding.detail}</p>}
                      {finding.status === 'unmet' && onOpenRevision && <Button type="button" variant="outline" size="sm"
                        className="mt-2" disabled={actionsDisabled} onClick={() => onOpenRevision(finding.quote)}>{t('reviseForRequirement')}</Button>}
                      {finding.status === 'unmet' && repairButton({ feedback: requirementRepairFeedback(finding), evidence: finding.evidence })}
                      {finding.evidence && <blockquote className="mt-1 border-l-2 pl-2">&quot;{finding.evidence}&quot;</blockquote>}
                      {finding.override && <p className="mt-1">{t('overriddenBy')} &quot;{finding.override.quote}&quot;</p>}
                    </div>}
                  </div>
                )
              })}
            </section>
          )}

          {evalReport.planOverrides?.map(item => (
            <div key={item.item} className="rounded-lg border p-2 text-xs">
              <p>{item.item} · {t('overriddenBy')} &quot;{item.quote}&quot;</p>
              <p>{item.detail}</p>
              <blockquote className="mt-1 border-l-2 pl-2">&quot;{item.replacementQuote}&quot;</blockquote>
            </div>
          ))}

          {/* Paragraph comments — sorted by severity, collapsible details */}
          {evalReport.paragraphComments && (
            <section aria-label={t('paragraphReview')} className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>{t('paragraphReview')}</span>
                <span className="text-stone-500">{t('paragraphCount', { count: evalReport.paragraphComments.length })}</span>
              </div>
              {evalReport.paragraphComments.length > 0 && (
                <p className="text-[11px] text-stone-500 dark:text-stone-400 bg-stone-100 dark:bg-stone-800/60 rounded px-2 py-1">💡 {t('inlineCrHint')}</p>
              )}
              {evalReport.paragraphComments.length === 0 ? <p className="rounded-lg border p-3 text-xs text-stone-500">{t('noParagraphIssues')}</p> :
                [...evalReport.paragraphComments].sort((a, b) => {
                  const order = { blocking: 0, major: 1, minor: 2 }
                  const diff = (order[a.severity] ?? 2) - (order[b.severity] ?? 2)
                  return diff !== 0 ? diff : a.paragraph - b.paragraph
                }).map((comment, index) => {
                  const key = `para-${comment.paragraph}-${index}`
                  const expanded = issueDetailsExpanded.has(key)
                  return (
                    <div key={key} className={`rounded-lg border-l-4 p-3 text-xs ${comment.severity === 'blocking' ? 'border-rose-600 bg-rose-50 dark:bg-rose-950/30' : comment.severity === 'major' ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30' : 'border-sky-500 bg-sky-50 dark:bg-sky-950/30'}`}>
                      <button type="button" className="w-full flex items-center justify-between gap-2 font-semibold text-left" onClick={() => toggleIssueDetail(key)}>
                        <span className="flex items-center gap-1">
                          {expanded ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
                          {t('paragraphLabel', { number: comment.paragraph })} · {t(comment.severity === 'blocking' ? 'severityBlocking' : comment.severity === 'major' ? 'severityMajor' : 'severityMinor')}
                        </span>
                        <span className="flex flex-wrap gap-x-2">
                          {onJumpToQuote && <span role="button" tabIndex={0} onClick={e => { e.stopPropagation(); onJumpToQuote(comment.paragraph, comment.quote) }} onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); onJumpToQuote(comment.paragraph, comment.quote) } }} className="underline underline-offset-2">{t('jumpToText')}</span>}
                        </span>
                      </button>
                      <p className="mt-1 text-stone-800 dark:text-stone-100">{comment.issue}</p>
                      {expanded && <div className="mt-2 space-y-2">
                        <blockquote className="border-l-2 border-stone-400 pl-2 text-stone-600 dark:text-stone-300">&quot;{comment.quote}&quot;</blockquote>
                        {comment.basis && <blockquote className="border-l-2 border-stone-400 pl-2 text-stone-600 dark:text-stone-300">&quot;{comment.basis.quote}&quot;</blockquote>}
                        <p className="text-stone-600 dark:text-stone-300"><span className="font-semibold">{t('suggestion')} </span>{comment.suggestion}</p>
                        <div className="flex flex-wrap gap-2">
                          {onEditParagraph && <button type="button" disabled={isEvaluating || isRefining || isSaving} onClick={() => onEditParagraph(comment.paragraph, comment)} className="underline underline-offset-2 disabled:opacity-50">{t('paragraphEdit')}</button>}
                          {repairButton({ feedback: paragraphRefinementFeedback(comment), evidence: comment.quote, paragraph: comment.paragraph })}
                        </div>
                      </div>}
                    </div>
                  )
                })}
            </section>
          )}

          {/* SP / Discipline specialized inspection findings */}
          {evalReport.spEvaluation?.enabled && (
            <section aria-label={t('spSectionTitle')} className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  <span>{t('spSectionTitle')}</span>
                </span>
                {evalReport.spEvaluation.findings.length === 0 ? (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    {t('spNoFindings')}
                  </span>
                ) : (
                  <span className="text-stone-500">{t('spFindingsCount', { count: evalReport.spEvaluation.findings.length })}</span>
                )}
              </div>
              {evalReport.spEvaluation.findings.length > 0 && (
                [...evalReport.spEvaluation.findings]
                  .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'major' ? -1 : 1))
                  .map((finding, index) => {
                    const key = `sp-${finding.dimension}-${index}`
                    const expanded = finding.severity === 'major' ? !issueDetailsExpanded.has(key) : issueDetailsExpanded.has(key)
                    const dimKey: `spDimension.${SpEvalDimension}` = `spDimension.${finding.dimension}`
                    return (
                      <div
                        key={key}
                        className={`rounded-lg border-l-4 p-3 text-xs ${
                          finding.severity === 'major'
                            ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/30'
                            : 'border-sky-500 bg-sky-50 dark:bg-sky-950/30'
                        }`}
                      >
                        <button
                          type="button"
                          className="w-full flex items-center justify-between gap-2 font-semibold text-left"
                          onClick={() => toggleIssueDetail(key)}
                        >
                          <span className="flex items-center gap-1 min-w-0">
                            {expanded ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
                            <span className="truncate">{t(dimKey)} · {t(finding.severity === 'major' ? 'severityMajor' : 'severityMinor')}</span>
                          </span>
                          {onJumpToQuote && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={e => { e.stopPropagation(); onJumpToQuote(0, finding.quote) }}
                              onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); onJumpToQuote(0, finding.quote) } }}
                              className="shrink-0 underline underline-offset-2"
                            >
                              {t('jumpToText')}
                            </span>
                          )}
                        </button>
                        <p className="mt-1 text-stone-800 dark:text-stone-100">{finding.issue}</p>
                        {expanded && (
                          <div className="mt-2 space-y-2">
                            <blockquote className="border-l-2 border-stone-400 pl-2 text-stone-600 dark:text-stone-300">
                              &quot;{finding.quote}&quot;
                            </blockquote>
                            <p className="text-stone-600 dark:text-stone-300">
                              <span className="font-semibold">{t('suggestion')} </span>{finding.suggestion}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {repairButton({ feedback: spFindingRefinementFeedback(finding), evidence: finding.quote })}
                              {onOpenRevision && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="mt-2"
                                  disabled={actionsDisabled}
                                  onClick={() => onOpenRevision(`${finding.issue}：${finding.suggestion}`)}
                                >
                                  {t('spReviseChapter')}
                                </Button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })
              )}
            </section>
          )}

          {/* Save / secondary actions */}
          <div className="flex flex-col gap-2">
            {onAcceptAndSave && (
              <Button id="critic-accept-save-btn" onClick={onAcceptAndSave} disabled={actionsDisabled || (!isPassing && !awaitingEvidence) || !!evalReport.errorCode || !!evalReport.requirementConflict}
                variant={isPassing ? 'default' : 'outline'}
                className={`w-full h-10 text-xs sm:text-sm font-medium rounded-xl flex items-center justify-center gap-1.5 ${isPassing ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/20' : ''}`}>
                <Check className="w-4 h-4" />
                {isSaving ? t('saving') : refillChapter ? tReader(evalReport.saveReviewReady ? 'refillSaveChapter' : 'refillReviewChapter', { chapter: refillChapter }) : isPassing ? t('save') : tReader('reviewAndSave')}
              </Button>
            )}
            {onDirectSave && !isPassing && (
              <Button id="critic-direct-save-btn" onClick={onDirectSave} disabled={actionsDisabled} variant="outline"
                className="w-full h-9 text-xs font-medium rounded-xl flex items-center justify-center gap-1.5 border-stone-300 text-stone-600 hover:bg-stone-100 dark:border-stone-600 dark:text-stone-400 dark:hover:bg-stone-800">
                <Save className="w-3.5 h-3.5" />{isSaving ? t('saving') : t('directSave')}
              </Button>
            )}
            {!isPassing && !evalReport.requirementConflict && needsTextChanges && (onEditDraft || onOpenRevision) && (
              <div className="flex flex-wrap gap-2">
                {onEditDraft && <Button type="button" size="sm" variant="outline" disabled={actionsDisabled} onClick={onEditDraft}>{t('openDraftEditor')}</Button>}
                {onOpenRevision && <Button type="button" size="sm" variant="outline" disabled={actionsDisabled} onClick={() => onOpenRevision()}>{t('openRevision')}</Button>}
              </div>
            )}
            {evalReport.errorCode === 'CHAPTER_PLAN_MISSING' && onOpenContinuation && (
              <Button type="button" variant="outline" disabled={actionsDisabled} onClick={onOpenContinuation}>{t('continueToBuildPlan')}</Button>
            )}
            {(evalReport.errorCode === 'PREVIOUS_MEMORY_PENDING' || evalReport.continuityIssues?.some(issue => issue.code === 'MISSING_CONTEXT')) &&
              (onRetryMemory || onWakeMemory) && <Button type="button" variant="outline" disabled={actionsDisabled}
                onClick={onRetryMemory ?? onWakeMemory}>{tReader(onRetryMemory ? 'retryMemory' : 'wakeMemory')}</Button>}
            {onEditRequirements && <Button type="button" variant="outline" size="sm" disabled={actionsDisabled}
              onClick={onEditRequirements}>{tChecklist('edit')}</Button>}
          </div>

          {/* Violations — collapsible details */}
          {violations.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-rose-500 dark:text-rose-400 flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5" /><span>{t('deductions')}</span>
              </div>
              <div className="space-y-2">
                {violations.map((item, idx) => {
                  const key = `viol-${idx}`
                  const expanded = issueDetailsExpanded.has(key)
                  return (
                    <div key={idx} className="p-3 rounded-lg bg-rose-500/5 dark:bg-rose-950/20 border border-rose-500/20 text-xs space-y-1">
                      <button type="button" className="w-full flex items-center justify-between font-semibold text-left" onClick={() => toggleIssueDetail(key)}>
                        <span className="text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                          {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                          <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                          {translateRule(item.rule)}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-600 dark:text-rose-400 font-bold tabular-nums">
                          -{item.deduction} {t('points')}
                        </span>
                      </button>
                      {expanded && <>
                        <p className="text-stone-600 dark:text-stone-300 leading-relaxed pl-5">{item.detail}</p>
                        {item.detail.trim() && repairButton({ feedback: `${item.rule}\n${item.detail}` })}
                      </>}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Collapsible Passed Rules */}
          {passings.length > 0 && (
            <div className="pt-1">
              <button type="button" onClick={() => setShowAllRules(!showAllRules)}
                className="w-full flex items-center justify-between py-1.5 px-2 text-xs text-stone-500 hover:text-stone-700 dark:hover:text-stone-300 transition-colors rounded">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{t('passingRules', { count: passings.length })}</span>
                </span>
                {showAllRules ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showAllRules && (
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {passings.map((item, idx) => (
                    <div key={idx} className="px-2.5 py-1.5 rounded-md bg-stone-100/50 dark:bg-stone-800/40 text-[11px] text-stone-600 dark:text-stone-400 flex items-center gap-1.5 truncate" title={item.detail}>
                      <span className="text-emerald-500 font-bold">✓</span>
                      <span className="truncate">{translateRule(item.rule)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SECTION 4: Advanced diagnostics (hidden by default) */}
          {!evalReport.coreReview && <div className="flex items-center justify-between gap-2 text-xs">
            <div>
              {literaryScores && (
                <div className="flex gap-3 mt-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                  <span>{t('scoreProse')} {evalReport.pendingLiteraryDimensions?.includes('prose') ? '—' : literaryScores.prose}</span>
                  <span>{t('scoreContinuity')} {evalReport.pendingLiteraryDimensions?.includes('continuity') ? '—' : literaryScores.continuity}</span>
                  <span>{t('scorePlot')} {evalReport.pendingLiteraryDimensions?.includes('plotProgress') ? '—' : literaryScores.plotProgress}</span>
                </div>
              )}
            </div>
            <div className="text-right shrink-0">
              <div className={`text-sm font-medium tracking-tight tabular-nums ${isPassing ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {scorePending || !literaryScores ? t('scorePending') : finalScore}
                {!scorePending && literaryScores && <span className="text-xs font-normal text-stone-400 ml-0.5">/100</span>}
              </div>
            </div>
          </div>

          }
          {(evalReport.planEvidence || (literaryScores && Object.values(evalReport.literaryEvidence ?? {}).some(Boolean)) || evalReport.unverifiedHighScores?.length) && (
            <div className="pt-1">
              <button type="button" onClick={() => setShowAdvancedDetails(!showAdvancedDetails)}
                className="w-full flex items-center justify-between py-1.5 px-2 text-xs text-stone-400 hover:text-stone-600 dark:hover:text-stone-500 transition-colors rounded">
                <span className="flex items-center gap-1.5">
                  <Settings2 className="w-3.5 h-3.5" /><span>{t('advancedDetails')}</span>
                </span>
                {showAdvancedDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showAdvancedDetails && (
                <div className="mt-2 space-y-3">
                  {literaryScores && (
                    <dl className="space-y-2 text-xs">
                      {([['prose', t('scoreProse')], ['continuity', t('scoreContinuity')], ['plotProgress', t('scorePlot')]] as const).map(([dimension, label]) => {
                        const evidence = evalReport.literaryEvidence?.[dimension]
                        if (!evidence && !evalReport.unverifiedHighScores?.includes(dimension)) return null
                        return (
                          <div key={dimension} className="rounded-lg border border-stone-200 p-2 dark:border-stone-700">
                            <dt className="font-medium">{label} {evalReport.pendingLiteraryDimensions?.includes(dimension) ? t('scorePending') : `${literaryScores[dimension]}/100`}</dt>
                            <dd className="mt-1 space-y-1">
                              {evidence && <>
                                <blockquote className="border-l-2 border-stone-300 pl-2 dark:border-stone-600">&quot;{evidence.quote}&quot;</blockquote>
                                <p>{evidence.detail}</p>
                              </>}
                              {evalReport.unverifiedHighScores?.includes(dimension) && <p className="text-stone-600 dark:text-stone-400">{t('highScoreWithoutEvidence')}</p>}
                            </dd>
                          </div>
                        )
                      })}
                    </dl>
                  )}
                  {evalReport.planEvidence && (
                    <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
                      <strong>{t('planEvidence')}</strong>
                      <p className="mt-2"><span className="font-semibold">{t('planObjective')}:</span> &quot;{evalReport.planEvidence.objectiveQuote}&quot;</p>
                      {!!evalReport.planEvidence.beats.length && (
                        <ul className="mt-2 space-y-1 list-disc pl-4">{evalReport.planEvidence.beats.map((item, index) => <li key={`beat-${index}`}><span className="font-semibold">{item.beat}</span>: &quot;{item.quote}&quot;</li>)}</ul>
                      )}
                      {!!evalReport.planEvidence.requiredPayoffs.length && (
                        <ul className="mt-2 space-y-1 list-disc pl-4">{evalReport.planEvidence.requiredPayoffs.map((item, index) => <li key={`payoff-${index}`}><span className="font-semibold">{item.payoff}</span>: &quot;{item.quote}&quot;</li>)}</ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Footer Note */}
          <div className="pt-2 border-t border-stone-200/40 dark:border-stone-800/50 flex items-center gap-1.5 text-[11px] text-stone-400">
            <BookOpen className="w-3.5 h-3.5 text-stone-400 shrink-0" />
            <span>{t('memoryNote')}</span>
          </div>
        </div>
      )}
    </aside>
  )
}
