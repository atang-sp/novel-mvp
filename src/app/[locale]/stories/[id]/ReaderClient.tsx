'use client'

import { refillQuery, type RefillTarget } from '@/lib/refill-target'

import { useState, useEffect, useRef, useCallback, useMemo, memo, lazy, Suspense } from 'react'
import { Button } from '@/components/ui/button'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Textarea } from '@/components/ui/textarea'
import { saveDraftToCloud } from '@/lib/draft-upload'
import { trySaveSegment, resolveDraftConflict, deleteCloudDraft, getCloudDraft, tryReplaceSavedSegment, retryMemoryUpdate, forceSkipMemory, wakeStuckMemoryJob, getCommittedChapter, getStoryShareStatus, getChapterVersions } from './actions'
import ReactMarkdown from 'react-markdown'
import { AlertTriangle, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2, Square, RotateCcw, Check, Copy, Share2, Download, Dices, Sparkles, MessageSquare, MessageSquareQuote, Ellipsis, Flame, FoldVertical, UnfoldVertical, Save, Wand2, Maximize2 } from 'lucide-react'
import ProgressStatus from '@/components/ProgressStatus'
import { chapterLengths, generationTarget, type ChapterLength } from '@/lib/chapter-lengths'
import { CLIENT_STREAM_IDLE_MS, ChapterGenerationError, type GenerationStage, generationTransportError, shouldTakeOverAfterDisconnect, transportTiming, readWithIdleTimeout, requestChapter, requireGenerationResponse } from '@/lib/chapter-generation-client'
import { useSmoothedStream } from '@/lib/use-smoothed-stream'
import { readApiError, reportClientError } from '@/lib/client-error-report'
import { useGenerationStatus } from '@/lib/use-generation-status'
import type { StoryGenerationStatus } from '@/lib/generation-status'
import { applyRecoveredGenerationOutput, matchesGenerationDraft, snapshotGenerationDraft } from '@/lib/generation-draft-recovery'
import { markBrowserGeneration, startBrowserGeneration } from '@/lib/browser-generation-timing'
import GenerationHistory from './GenerationHistory'
import GenerationNotice from './GenerationNotice'
import { MAX_CHAPTER_LENGTH, chapterLengthLimit, chapterTextWithinLimit } from '@/lib/chapter-limits'
import DisciplineSpecCard from './DisciplineSpecCard'
import type { DisciplineSpec } from '@/lib/serial-continuity-schema'
import InlineReviewCard from './InlineReviewCard'
import InlineDiff from '@/components/InlineDiff'
import ParagraphRevisionPanel from './ParagraphRevisionPanel'
import ChapterPromptPanel, { PromptHistory } from './ChapterPromptPanel'
import { restoreReaderDraft } from './restore-reader-draft'
import type { WritingReference } from '@/lib/generation-writing-context'
import RevisionImpact from './RevisionImpact'
import { WithdrawChapterDialog, WithdrawnChaptersDialog } from './ChapterWithdrawal'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import ChapterRevisionDiff from './ChapterRevisionDiff'
import ChapterRevisionReview from './ChapterRevisionReview'
import { batchIssues, locateRepair, repairOnce, mergeRepairs, type RepairRow } from '@/lib/review-repair'
import { requestRevision } from '@/lib/request-revision'
import RequirementChecklistDialog from './RequirementChecklistDialog'
import InstructionScopeDialog from './InstructionScopeDialog'
import type { RequirementChecklist, RequirementConfirmation, RequirementFinding } from '@/lib/author-requirements'
import { reviewReportText } from '@/lib/review-report'
import { CRITIC_RUBRIC_VERSION, hasSaveReceipt, reviewParagraphs, type EvalResult, type EvaluationPurpose, type ParagraphComment } from '@/lib/eval-judge'
import type { ChapterSplitInput, CloudDraft } from './actions'
import { appendChapterProse, nextChapterHeadings, partitionChapter } from '@/lib/chapter-boundary'
import { continuationEchoPatch, filterProse, type ProseLocale, type ProseMatch } from '@/lib/prose-filter'
import { normalizeProseNewlines, proseMarkdownParagraphs, proseParagraphSpans } from '@/lib/prose-paragraphs'
import { paragraphRefinementFeedback, type ReviewRepair } from '@/lib/refine-review'
import { findUniqueSelectedSpan, replaceSourceSpan } from '@/lib/selection-rewrite'
import { applyDraftPatches, polishPreview, refineParagraphSpan, resolveRefinePatch, type DraftPatch, type DraftPatchSource, type RefinePatch } from '@/lib/refine-patch'
import { paragraphReplacement, type ParagraphAssessment, type ParagraphReview } from '@/lib/paragraph-review'
import { newCriticHistory, paragraphVersionsFor, parseCriticHistory, recordChapterReview, recordParagraphVersion, type CriticHistory } from '@/lib/critic-history'
import { createDraftCheckpoint, applyCloudSave, canFastForwardDraft, cloudAsDraft, sameDraftContent, samePromptRequests } from '@/lib/draft-sync'
import { finishContinuation, isChapterScopeStageRedirect, recordContinuationOutput, relocateInstructionState, requestsChapterRemainder, sameInstructionState, stageProgress, type InstructionRange, type InstructionState } from '@/lib/chapter-instructions'
import { legacyPromptInstruction, type ChapterPromptHistory } from '@/lib/generation-prompt'
import { notifyCredits, watchBatchCredits } from '@/lib/credits-client'
import { useLocale, useTranslations } from 'next-intl'
import { fetchChapterBatch, fetchChapterDirectory } from '@/lib/chapter-client'
import { selectPrimaryStudioAction } from '@/lib/reader-studio'
import ReadingModeBar from '@/components/ReadingModeBar'
import type { Segment, Draft, SplitPreview, GachaReservation, GachaRun, RewriteMode, EditSelection, RewritePreview, ParkedRevision, DraftPatchUndo, ParagraphTarget, ParagraphCandidate, ChapterPlanSummary, ChapterCandidate, MemoryUpdate, PendingConflict, PendingChapterReview, DraftCandidate, CandidateRound } from './reader-types'
import { flavorPresets, getFlavorLabel } from '@/lib/flavor-presets'
import { revisionCandidate, draftInstructionContext, incompleteReview, requestChapterReview, conflictLocalInfo } from './reader-utils'

const StoryExportModal = lazy(() => import('@/components/StoryExportModal'))
const StoryShareModal = lazy(() => import('@/components/StoryShareModal'))
const GachaPanel = lazy(() => import('./GachaPanel'))
const LorebookPanel = lazy(() => import('./LorebookPanel'))
const DraftConflictDialog = lazy(() => import('./DraftConflictDialog'))
const DraftConflictHistory = lazy(() => import('./DraftConflictHistory'))
const CriticPanel = lazy(() => import('./CriticPanel'))
const StorySettingsPanel = lazy(() => import('./StorySettingsPanel'))
const StoryRevisionPanel = lazy(() => import('./StoryRevisionPanel'))
const FeedbackDialog = lazy(() => import('./FeedbackDialog'))

const MemoizedMarkdown = memo(function MemoizedMarkdown({ content }: { content: string }) {
  return <ReactMarkdown>{content}</ReactMarkdown>
})

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export default function ReaderClient({ storyId, title, initialSegments, initialChapterCount, initialLatestSequence, initialAllocatedSequence, memoryRevision = 0, reviewContextVersion = 0, initialCloudDraft, premise, initialOutline = '', initialChapterPlan = null, initialReviewPreferencesVersion = 0, advanced = false, initQuickStart, initAutoStart, initMultiStage, initialChapter, preferInitialChapter = false, initialIsPublic = false, initialMemoryUpdate = null, initialGenerationStatus = null, refill, gachaEnabled = true }: {
  storyId: string
  refill?: RefillTarget & { sequence: number; active: boolean }
  title: string
  initialSegments: Segment[]
  initialChapterCount?: number
  initialLatestSequence?: number
  initialAllocatedSequence?: number
  memoryRevision?: number
  reviewContextVersion?: number
  initialCloudDraft?: CloudDraft | null
  premise: string
  initialOutline?: string
  initialChapterPlan?: ChapterPlanSummary | null
  initialReviewPreferencesVersion?: number
  advanced?: boolean
  initAutoStart?: boolean
  initQuickStart?: boolean
  initMultiStage?: boolean
  initialChapter?: number
  preferInitialChapter?: boolean
  initialIsPublic?: boolean
  initialMemoryUpdate?: (MemoryUpdate & { status: 'pending' | 'failed' }) | null
  initialGenerationStatus?: StoryGenerationStatus | null
  gachaEnabled?: boolean
}) {
  const locale = useLocale()
  const t = useTranslations('Reader')
  const [refillClosed, setRefillClosed] = useState(Boolean(refill && !refill.active))
  const activeWritingSequence = refill?.sequence
  const tCritic = useTranslations('CriticPanel')
  const tChecklist = useTranslations('RequirementChecklist')
  const [livePremise, setLivePremise] = useState(premise)
  const [liveOutline, setLiveOutline] = useState(initialOutline)
  const [activeChapterPlan, setActiveChapterPlan] = useState<ChapterPlanSummary | null>(initialChapterPlan)
  const [chapterPlanEditable, setChapterPlanEditable] = useState(true)
  const [savingDisciplineSpec, setSavingDisciplineSpec] = useState(false)
  const [nextWritingReferences, setNextWritingReferences] = useState<WritingReference[]>([])
  const [continueThroughEnd, setContinueThroughEnd] = useState<boolean | null>(null)
  const [lengthTier, setLengthTier] = useState<ChapterLength>('initial')
  const [constraintsExpanded, setConstraintsExpanded] = useState(false)
  const [constraintsLoading, setConstraintsLoading] = useState(false)
  const [refreshingPlanBusy, setRefreshingPlanBusy] = useState(false)
  const [continuationTextByRequestId, setContinuationTextByRequestId] = useState<Record<string, string>>({})
  const [recoveredGoalByDraftId, setRecoveredGoalByDraftId] = useState<Record<string, string>>({})
  useEffect(() => { setLivePremise(premise) }, [premise])
  useEffect(() => { setLiveOutline(initialOutline) }, [initialOutline])
  const [showInlineComments, setShowInlineComments] = useState(true)
  const [inlineCommentsCollapsed, setInlineCommentsCollapsed] = useState(false)

  const [showParagraphTools, setShowParagraphTools] = useState(false)
  const [segments, setSegments] = useState<Segment[]>(initialSegments)
  const [chapterCount, setChapterCount] = useState(initialChapterCount ?? initialSegments.length)
  const [latestSequence, setLatestSequence] = useState(initialLatestSequence ?? initialSegments.at(-1)?.sequence ?? 0)
  const [allocatedSequence, setAllocatedSequence] = useState(initialAllocatedSequence ?? latestSequence)
  const [withdrawalTarget, setWithdrawalTarget] = useState<Segment | null>(null)
  const [withdrawnOpen, setWithdrawnOpen] = useState(false)
  const [jumpSequence, setJumpSequence] = useState('')
  const [directoryBusy, setDirectoryBusy] = useState(false)
  const [chapterLoadError, setChapterLoadError] = useState(false)
  const [chapterRetryNonce, setChapterRetryNonce] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    refill ? null : (initialSegments.find(segment => segment.sequence === initialChapter) || initialSegments.at(-1))?.id || null)
  const [instruction, setInstruction] = useState('')
  const [flavorScope, setFlavorScope] = useState<'last' | 'next' | 'chapter'>('last')
  const roundKey = `novel-round-v2:${storyId}`
  const [round, setRound] = useState<CandidateRound | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(roundKey) || 'null')
      return saved?.base && Array.isArray(saved.choices) && saved.choices[saved.index] ? saved : null
    } catch { return null }
  })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirmUnreviewed, setConfirmUnreviewed] = useState<DraftPatchSource | null>(null)
  const [splitPreview, setSplitPreview] = useState<SplitPreview | null>(null)
  const [isSplitting, setIsSplitting] = useState(false)
  const [choosingSplit, setChoosingSplit] = useState(false)
  const [draftReady, setDraftReady] = useState(false)
  const [editingDraft, setEditingDraft] = useState(false)
  const openDraftEditor = () => {
    setIsCriticOpen(false)
    setEditingDraft(true)
    window.requestAnimationFrame(() => document.getElementById('draft-editor')?.focus())
  }
  const [isGenerating, setIsGenerating] = useState(false)
  const [generationStage, setGenerationStage] = useState<GenerationStage | null>(null)
  const [currentStage, setCurrentStage] = useState<1 | 2 | 3 | null>(null)
  const [editSelection, setEditSelection] = useState<EditSelection | null>(null)
  const [rewritePreview, setRewritePreview] = useState<RewritePreview | null>(null)
  const [storedRevision, setStoredRevision] = useState<{ key: string; revision: ParkedRevision } | null>(null)
  const rewriteReviewRequest = useRef<AbortController | null>(null)
  const [revisionInstruction, setRevisionInstruction] = useState('')
  const rewriteRequest = useRef<AbortController | null>(null)
  const rewritePreviewRef = useRef<HTMLElement | null>(null)
  const returnToRevisionInstruction = useRef(false)
  const [versions, setVersions] = useState<{ id: string; content: string; created_at: string }[] | null>(null)
  const [comparingVersionId, setComparingVersionId] = useState<string | null>(null)
  useEffect(() => { setVersions(null); setComparingVersionId(null) }, [selectedId])
  const [rewriteBusy, setRewriteBusy] = useState(false)
  const [repairSession, setRepairSession] = useState<{content: string; rows: RepairRow[]} | null>(null)
  const [issueRepairPending, setIssueRepairPending] = useState(false)
  const [rewriteError, setRewriteError] = useState('')
  const [rewriteStatus, setRewriteStatus] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveRequiresReview, setSaveRequiresReview] = useState(false)
  const [notice, setNotice] = useState('')
  const [memoryUpdate, setMemoryUpdate] = useState<MemoryUpdate | null>(initialMemoryUpdate)
  const memoryActionInFlight = useRef(false)
  const [skipMemoryOpen, setSkipMemoryOpen] = useState(false)
  const skipMemoryDialog = useRef<HTMLDialogElement>(null)
  const [copied, setCopied] = useState(false)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [isLorebookOpen, setIsLorebookOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isStoryRevisionOpen, setIsStoryRevisionOpen] = useState(false)
  const [isPublic, setIsPublic] = useState(initialIsPublic)
  const [theme, setTheme] = useState<'paper' | 'eye' | 'night'>('paper')
  const [fontSize, setFontSize] = useState<'sm' | 'base' | 'lg'>('base')
  const [readingMode, setReadingMode] = useState(false)
  const [readerMode, setReaderMode] = useState<'immersive' | 'professional'>(() => {
    try {
      const stored = localStorage.getItem('novel_reader_mode')
      if (stored === 'immersive' || stored === 'professional') return stored
    } catch {}
    return 'immersive'
  })
  const isImmersive = readerMode === 'immersive'
  const [gachaMode, setGachaMode] = useState(false)
  const [gachaPrompt, setGachaPrompt] = useState('')
  const [gachaReservation, setGachaReservation] = useState<GachaRun | null>(null)
  const [gachaStarting, setGachaStarting] = useState(false)
  const gachaStartInFlight = useRef(false)
  const pendingGachaStart = useRef<GachaReservation | null>(null)
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false)
  const [plotSuggestions, setPlotSuggestions] = useState<string[]>([])
  const [fetchingSuggestions, setFetchingSuggestions] = useState(false)
  const [enhancingInstruction, setEnhancingInstruction] = useState(false)
  const [conflictDialog, setConflictDialogState] = useState<PendingConflict | null>(null)
  const pendingConflict = useRef<PendingConflict | null>(null)
  const [conflictDismissed, setConflictDismissed] = useState(false)
  const [conflictSaveError, setConflictSaveError] = useState(false)
  const [conflictHistoryOpen, setConflictHistoryOpen] = useState(false)
  const setConflictDialog = useCallback((next: PendingConflict | null) => {
    pendingConflict.current = next
    setConflictDialogState(next)
    setConflictDismissed(false)
    setConflictSaveError(false)
  }, [])
  const [conflictSaving, setConflictSaving] = useState(false)
  // Sequence conflict dialog state
  const [seqConflict, setSeqConflict] = useState<{ latest: number; draft: Draft } | null>(null)
  // Discard draft confirmation state
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [showStudioForPast, setShowStudioForPast] = useState(false)
  const [immersiveReviewPending, setImmersiveReviewPending] = useState<{ draft: Draft; result: EvalResult; version: number } | null>(null)
  const [evalResult, setEvalResult] = useState<EvalResult | null>(null)
  const [evaluatedContent, setEvaluatedContent] = useState<string | null>(null)
  const [evaluatedSourceId, setEvaluatedSourceId] = useState<string | null>(null)
  const [isEvaluating, setIsEvaluating] = useState(false)
  const [isRefining, setIsRefining] = useState(false)
  const refinementController = useRef<AbortController | null>(null)
  useEffect(() => () => refinementController.current?.abort(), [])
  const [refineMessage, setRefineMessage] = useState('')
  const [refineFailed, setRefineFailed] = useState(false)
  const [suggestionStatus, setSuggestionStatus] = useState('')
  const [suggestionError, setSuggestionError] = useState('')
  const [paragraphEditor, setParagraphEditor] = useState<{ id: string; number: number; comment?: ParagraphComment } | null>(null)
  const [paragraphInstruction, setParagraphInstruction] = useState('')
  const [paragraphAssessment, setParagraphAssessment] = useState<{ target: ParagraphTarget; assessment: ParagraphAssessment } | null>(null)
  const [paragraphCandidate, setParagraphCandidate] = useState<ParagraphCandidate | null>(null)
  const [paragraphPending, setParagraphPending] = useState(false)
  const [chapterCandidate, setChapterCandidate] = useState<ChapterCandidate | null>(null)
  const [reviewPreferencesVersion, setReviewPreferencesVersion] = useState(initialReviewPreferencesVersion)
  const reviewPreferencesVersionRef = useRef(initialReviewPreferencesVersion)
  const reviewPreferencesEventKey = `novel-review-preferences-version:${storyId}`
  const criticHistoryRef = useRef<Record<string, CriticHistory>>({})
  const [criticHistories, setCriticHistories] = useState<Record<string, CriticHistory>>({})
  const criticHistoryKey = useCallback((id: string) => `novel-critic:${storyId}:${id}:${reviewPreferencesVersionRef.current}${memoryRevision ? `:${memoryRevision}` : ''}`, [storyId, memoryRevision])
  const readCriticHistory = useCallback((id: string) => {
    try {
      return parseCriticHistory(localStorage.getItem(criticHistoryKey(id))) ?? criticHistoryRef.current[id] ?? newCriticHistory()
    } catch { return criticHistoryRef.current[id] ?? newCriticHistory() }
  }, [criticHistoryKey])
  const updateCriticHistory = useCallback((id: string, update: (history: CriticHistory) => CriticHistory) => {
    const previous = readCriticHistory(id)
    const next = update(previous)
    if (next === previous) return
    criticHistoryRef.current[id] = next
    try { localStorage.setItem(criticHistoryKey(id), JSON.stringify(next)) }
    catch { /* Keep the version available for the current session. */ }
    setCriticHistories(current => ({ ...current, [id]: next }))
  }, [criticHistoryKey, readCriticHistory])
  const [polish, setPolish] = useState<ReturnType<typeof polishPreview>>(null)
  const [patchPreview, setPatchPreview] = useState<{ source: DraftPatchSource; patch: DraftPatch } | null>(null)
  const [patchUndo, setPatchUndo] = useState<DraftPatchUndo | null>(null)
  const [patchError, setPatchError] = useState('')
  useEffect(() => {
    const root = document.documentElement
    if (readingMode) {
      root.classList.add('reading-mode')
      if (isCriticOpen) setIsCriticOpen(false)
    } else {
      root.classList.remove('reading-mode')
    }
    return () => { root.classList.remove('reading-mode') }
  }, [readingMode]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!readingMode) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setReadingMode(false) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [readingMode])

  const patchPreviewSource = patchPreview?.source
  useEffect(() => {
    if (patchPreviewSource) document.getElementById('draft-patch-replacement')?.focus()
  }, [patchPreviewSource])

  useEffect(() => {
    try {
      const cached = localStorage.getItem(`novel_eval_${storyId}`)
      if (cached) {
        const parsed = JSON.parse(cached)
        if ((parsed.memoryRevision ?? 0) === memoryRevision && parsed.content && parsed.result?.reviewStatus === 'complete' && parsed.result?.rubricVersion === CRITIC_RUBRIC_VERSION &&
            (parsed.result.reviewPreferencesVersion ?? 0) === reviewPreferencesVersionRef.current) {
          setEvaluatedContent(parsed.content)
          setEvaluatedSourceId(parsed.sourceId || null)
          // Never restore permission from a bare report. Reuse only the exact review input below.
          if (parsed.receipt && parsed.receipt.context === reviewContextVersion && parsed.receipt.until > Date.now() &&
              hasSaveReceipt(parsed.receipt.result)) receipt.current = parsed.receipt
          setEvalResult({ ...parsed.result, saveReviewReady: false })
        }
      }
    } catch {
      // ignore
    }
  }, [storyId, memoryRevision, reviewContextVersion])

  useEffect(() => {
    if (evaluatedContent && evalResult?.reviewStatus === 'complete' && evalResult.rubricVersion === CRITIC_RUBRIC_VERSION &&
        (evalResult.reviewPreferencesVersion ?? 0) === reviewPreferencesVersionRef.current) {
      try {
        localStorage.setItem(`novel_eval_${storyId}`, JSON.stringify({
          content: evaluatedContent,
          sourceId: evaluatedSourceId,
          memoryRevision,
          receipt: receipt.current,
          result: evalResult
        }))
      } catch {}
    }
  }, [evaluatedContent, evaluatedSourceId, evalResult, storyId, memoryRevision])

  useEffect(() => {
    try {
      if (round) localStorage.setItem(roundKey, JSON.stringify(round))
      else localStorage.removeItem(roundKey)
    } catch { /* Storage quota must not prevent writing. */ }
  }, [round, roundKey])

  useEffect(() => {
    try { localStorage.setItem('novel_reader_mode', readerMode) } catch {}
  }, [readerMode])

  const [isCriticOpen, setIsCriticOpen] = useState(false)
  const evaluationRequestId = useRef(0)
  const [requirementChecklist, setRequirementChecklist] = useState<{ checklist: RequirementChecklist; previous?: RequirementConfirmation } | null>(null)
  const [scopeToLocate, setScopeToLocate] = useState<{ target: DraftPatchSource; key: string; kind: 'continuation' | 'revision'; quote: string } | null>(null)
  const requirementSupplements = useRef(new Map<string, RequirementConfirmation>())
  useEffect(() => () => { evaluationRequestId.current++ }, [])
  const evaluationQueue = useRef({ tail: Promise.resolve<unknown>(null), pending: new Map<string, PendingChapterReview>() })
  const reviewAndSaveInFlight = useRef(false)
  const generating = useRef(false)
  const paused = useRef(false)
  const refillStorage = refill ? `:${refill.sequence}:${refill.segmentId}:${refill.visibilityVersion}` : ''
  const storageKey = `novel-draft:${storyId}${refillStorage}`
  const checkpoints = useMemo(() => createDraftCheckpoint(storageKey), [storageKey])
  const [generationStatus, generation] = useGenerationStatus(storyId, storageKey, initialGenerationStatus)
  const [generationRecovery, setGenerationRecovery] = useState<{ requestId: string; result: 'restored' | 'review' } | null>(null)
  const settledRecovery = useRef<string | null>(null)
  const { phase: generationPhase, notice: generationNotice, active: activeGeneration, cancellation: generationCancellation } = generationStatus
  const generationBlocked = generationStatus.phase !== 'ready'
  const tGeneration = useTranslations('GenerationStatus')
  const cancellingGeneration = generationStatus.active?.cancelRequested ||
    generationStatus.cancellation?.phase === 'sending' || generationStatus.cancellation?.phase === 'requested'
  const cancelGeneration = () => {
    paused.current = true
    void generation.cancel()
  }
  const autoStarted = useRef(false)
  const restored = useRef(false)
  const cloudSyncInFlight = useRef<Promise<boolean> | null>(null)
  const committingDraft = useRef(false)
  const discardingDraft = useRef(false)
  const withdrawalDraftInputKey = `novel-withdrawal-draft-input:${storyId}${refillStorage}`
  // Only persist after hydration. Keep pending input scoped to this tab and refill target.
  const [loadedInputKey, setLoadedInputKey] = useState<string | null>(null)
  useEffect(() => {
    setInstruction('')
    setContinueThroughEnd(null)
    setLoadedInputKey(withdrawalDraftInputKey)
    try {
      const pending = sessionStorage.getItem(withdrawalDraftInputKey)
      if (!pending) return
      const input = JSON.parse(pending)
      if (typeof input.instruction === 'string') {
        setInstruction(input.instruction)
        if (input.instruction.trim()) autoStarted.current = true
      }
      if (typeof input.continueThroughEnd === 'boolean') setContinueThroughEnd(input.continueThroughEnd)
    } catch { /* The persisted draft still loads through normal recovery. */ }
  }, [withdrawalDraftInputKey])

  useEffect(() => {
    if (loadedInputKey !== withdrawalDraftInputKey) return
    try {
      if (instruction || continueThroughEnd != null) {
        sessionStorage.setItem(loadedInputKey, JSON.stringify({ instruction, continueThroughEnd }))
      } else sessionStorage.removeItem(loadedInputKey)
    } catch { /* Storage unavailable. Keep the in-memory input. */ }
  }, [loadedInputKey, withdrawalDraftInputKey, instruction, continueThroughEnd])

  const preserveWithdrawalDraft = () => {
    try {
      if (liveDraft.current) checkpoints.write(liveDraft.current)
      if (instruction || continueThroughEnd != null) sessionStorage.setItem(withdrawalDraftInputKey, JSON.stringify({ instruction, continueThroughEnd }))
      return true
    } catch { return false }
  }

  const reloadAfterWithdrawal = (_result: { latest_sequence: number }, chapter: { sequence: number }, withdrawn: boolean) => {
    const url = new URL(window.location.href)
    url.searchParams.delete('init')
    url.searchParams.delete('refill')
    url.searchParams.delete('visibilityVersion')
    if (withdrawn) {
      url.searchParams.delete('chapter')
      url.searchParams.delete('view')
    } else {
      url.searchParams.set('chapter', String(chapter.sequence))
      url.searchParams.set('view', 'chapter')
    }
    window.location.replace(url)
  }
  const deviceId = useRef('')
  const proseRef = useRef<HTMLDivElement | null>(null)

  const activeCandidateIndex = round?.index ?? 0
  const activeChoice = round?.choices[activeCandidateIndex]
  const currentRound = draft && round && activeChoice && draft.id === round.base.id &&
    draft.sequence === round.base.sequence && draft.content === round.base.content + activeChoice.content &&
    draft.prompt === activeChoice.prompt && samePromptRequests(draft.prompt_request_ids, activeChoice.prompt_request_ids) &&
    sameInstructionState(draft.instruction_state, activeChoice.instruction_state) ? round : null
  const lastLength = currentRound ? activeChoice?.content.trim().length ?? 0 : 0
  const canStyleLast = lastLength >= 2 && lastLength <= 3000
  const draftCandidates = currentRound?.choices ?? []
  const draftText = draft?.content || ''
  const draftSequence = draft?.sequence
  const chapterHeadings = useMemo(() => draftSequence ? nextChapterHeadings(draftText, draftSequence) : [], [draftText, draftSequence])
  useEffect(() => {
    if (!selectedId && draft?.content.trim()) markBrowserGeneration(draft.prompt_request_ids.at(-1), 'render')
  }, [draft, selectedId])
  const draftStage = draft ? stageProgress(draft.prompt, draft.instruction_state) : undefined
  const targetChapterSequence = activeWritingSequence ?? draft?.sequence ?? (allocatedSequence + 1)
  const planEndpoint = `/api/stories/${storyId}/chapter-plan?${refill ? refillQuery(refill) : `sequence=${targetChapterSequence}`}`

  useEffect(() => {
    if (activeChapterPlan && activeChapterPlan.chapter !== targetChapterSequence) {
      setActiveChapterPlan(null)
    }
  }, [activeChapterPlan, targetChapterSequence])

  const loadConstraintsSummary = useCallback(async () => {
    setConstraintsLoading(true)
    try {
      const currentDraft = draft
      const planPromise = !advanced
        ? fetch(planEndpoint, { cache: 'no-store' })
            .then(async res => res.ok ? (await res.json() as { chapterPlan?: ChapterPlanSummary | null; editable?: boolean }) : null)
            .catch(() => null)
        : Promise.resolve(null)
      const missingPromptIds = currentDraft?.prompt_request_ids.some(id => !continuationTextByRequestId[id])
        || (currentDraft && !legacyPromptInstruction(currentDraft.prompt) && !recoveredGoalByDraftId[currentDraft.id])
      const promptsPromise = currentDraft && currentDraft.prompt_request_ids.length > 0 && missingPromptIds
        ? fetch(`/api/stories/${storyId}/draft/prompts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftId: currentDraft.id,
              sequence: currentDraft.sequence,
              requestIds: currentDraft.prompt_request_ids,
            }),
          })
            .then(async res => res.ok ? await res.json() as { history?: ChapterPromptHistory } : null)
            .catch(() => null)
        : Promise.resolve(null)
      const [planData, promptData] = await Promise.all([planPromise, promptsPromise])
      if (!advanced) {
        setActiveChapterPlan(planData?.chapterPlan ?? null)
        setChapterPlanEditable(typeof planData?.editable === 'boolean' ? planData.editable : true)
      }
      if (currentDraft && promptData?.history?.requests) {
        const nextContinuations: Record<string, string> = {}
        for (const req of promptData.history.requests) {
          if (req.supplemental_instruction?.trim()) nextContinuations[req.request_id] = req.supplemental_instruction.trim()
        }
        if (Object.keys(nextContinuations).length) {
          setContinuationTextByRequestId(current => ({ ...current, ...nextContinuations }))
        }
        const { requestPositions, requests } = promptData.history
        const firstReq = !requestPositions || requestPositions[0] === 1 ? requests[0] : undefined
        const firstWasStaged = firstReq?.mode === 'stage' || firstReq?.mode === 'stage_continuation'
        const recovered = promptData.history.legacyInstruction?.trim()
          || (firstReq?.chapter_instruction || (!firstWasStaged && !firstReq?.is_default ? firstReq?.author_instruction : '') || '').trim()
        if (recovered) {
          setRecoveredGoalByDraftId(current => ({ ...current, [currentDraft.id]: recovered }))
        }
      }
    } finally {
      setConstraintsLoading(false)
    }
  }, [advanced, continuationTextByRequestId, draft, recoveredGoalByDraftId, storyId, planEndpoint])

  const resetCurrentChapterPlan = useCallback(async () => {
    if (advanced || refreshingPlanBusy) return
    setRefreshingPlanBusy(true)
    try {
      const response = await fetch(planEndpoint, { method: 'DELETE' })
      if (!response.ok) throw new Error('CHAPTER_PLAN_CLEAR_FAILED')
      setActiveChapterPlan(null)
      {
        receipt.current = null
        saveReviewedVersion.current = null
        setImmersiveReviewPending(null)
        evaluationRequestId.current += 1
        setIsEvaluating(false)
        setEvalResult(null)
      }
      setNotice(t('chapterPlanCleared'))
    } catch {
      setNotice(t('chapterPlanClearFailed'))
    } finally {
      setRefreshingPlanBusy(false)
    }
  }, [advanced, refreshingPlanBusy, planEndpoint, t])

  const saveChapterDisciplineSpec = useCallback(async (nextSpec: DisciplineSpec | null): Promise<boolean> => {
    if (advanced || savingDisciplineSpec) return false
    setSavingDisciplineSpec(true)
    try {
      const response = await fetch(planEndpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          disciplineSpec: nextSpec,
          disciplineBeat: nextSpec === null ? 'none' : 'scene',
        }),
      })
      if (!response.ok) throw new Error('DISCIPLINE_SPEC_SAVE_FAILED')
      const data = await response.json() as { chapterPlan?: ChapterPlanSummary | null }
      if (data.chapterPlan) setActiveChapterPlan(data.chapterPlan)
      receipt.current = null
      saveReviewedVersion.current = null
      setImmersiveReviewPending(null)
      evaluationRequestId.current += 1
      setIsEvaluating(false)
      setEvalResult(null)
      setNotice(t(nextSpec === null ? 'disciplineSpecCleared' : 'disciplineSpecSaved'))
      return true
    } catch {
      setNotice(t('disciplineSpecSaveFailed'))
      return false
    } finally {
      setSavingDisciplineSpec(false)
    }
  }, [advanced, savingDisciplineSpec, planEndpoint, t])
  const liveDraft = useRef<Draft | null>(null)
  const draftVersion = useRef(0)
  const receipt = useRef<{ key: string; until: number; context: number; result: EvalResult } | null>(null)
  const completionRequest = useRef<AbortController | null>(null)
  const suggestionRequest = useRef<AbortController | null>(null)
  const pageLeaving = useRef(false)
  useEffect(() => {
    const onPageHide = () => {
      pageLeaving.current = true
      suggestionRequest.current?.abort()
    }
    const onPageShow = () => { pageLeaving.current = false }
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      completionRequest.current?.abort()
      suggestionRequest.current?.abort()
    }
  }, [])
  const candidateReceipt = useRef<typeof receipt.current>(null)
  const saveReviewedVersion = useRef<number | null>(null)
  const unreviewedSaveVersion = useRef<number | null>(null)
  const updateLiveDraft = useCallback((next: Draft | null) => {
    const before = liveDraft.current
    if (before?.id !== next?.id || before?.sequence !== next?.sequence || before?.prompt !== next?.prompt || before?.content !== next?.content ||
      !samePromptRequests(before?.prompt_request_ids, next?.prompt_request_ids) ||
      !sameInstructionState(before?.instruction_state, next?.instruction_state)) {
      draftVersion.current++
      setPolish(null)
      suggestionRequest.current?.abort()
      setPlotSuggestions([])
      if (before) {
        receipt.current = null
        setRepairSession(null)
      }
      saveReviewedVersion.current = null
      unreviewedSaveVersion.current = null
      setImmersiveReviewPending(null)
    }
    liveDraft.current = next
  }, [])
  // Keep cloud acknowledgements in the live draft without overwriting a streamed chunk
  // that React has not rendered yet.
  if (draft && liveDraft.current?.id === draft.id && liveDraft.current.content === draft.content &&
    liveDraft.current.prompt === draft.prompt && liveDraft.current.sequence === draft.sequence &&
    samePromptRequests(liveDraft.current.prompt_request_ids, draft.prompt_request_ids) &&
    sameInstructionState(liveDraft.current.instruction_state, draft.instruction_state)) liveDraft.current = draft

  const getDraftSource = useCallback((): DraftPatchSource | null => {
    const current = liveDraft.current
    return current ? { id: current.id, version: draftVersion.current, content: current.content } : null
  }, [])

  const invalidateDraftReview = useCallback(() => {
    evaluationRequestId.current++
    setRequirementChecklist(null)
    receipt.current = null
    saveReviewedVersion.current = null
    setIsEvaluating(false)
    setEvalResult(null)
    setEvaluatedContent(null)
    setEvaluatedSourceId(null)
    setSaveRequiresReview(true)
    setImmersiveReviewPending(null)
    try { localStorage.removeItem(`novel_eval_${storyId}`) } catch {}
  }, [storyId])

  const syncReviewPreferencesVersion = useCallback((version: number | undefined) => {
    if (version === undefined || !Number.isSafeInteger(version) || version <= reviewPreferencesVersionRef.current) return false
    reviewPreferencesVersionRef.current = version
    setReviewPreferencesVersion(version)
    refinementController.current?.abort()
    invalidateDraftReview()
    setParagraphAssessment(null)
    setParagraphCandidate(null)
    setChapterCandidate(null)
    setRefineMessage('')
    setRefineFailed(false)
    setRewritePreview(previous => previous?.review ? { ...previous, review: undefined, reviewStatus: 'failed' } : previous)
    criticHistoryRef.current = {}
    setCriticHistories({})
    return true
  }, [invalidateDraftReview])

  const updateReviewPreferencesVersion = useCallback((version: number) => {
    if (syncReviewPreferencesVersion(version)) {
      try { localStorage.setItem(reviewPreferencesEventKey, String(version)) } catch {}
    }
  }, [reviewPreferencesEventKey, syncReviewPreferencesVersion])

  useEffect(() => {
    syncReviewPreferencesVersion(initialReviewPreferencesVersion)
    const onStorage = (event: StorageEvent) => {
      if (event.key === reviewPreferencesEventKey && event.newValue) syncReviewPreferencesVersion(Number(event.newValue))
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [initialReviewPreferencesVersion, reviewPreferencesEventKey, syncReviewPreferencesVersion])

  const installDraft = useCallback((next: Draft) => {
    const current = liveDraft.current
    if (current?.id === next.id && current.cloudRevision > next.cloudRevision) {
      next = { ...next, cloudRevision: current.cloudRevision }
    }
    if (next.localDirty && deviceId.current && next.deviceId !== deviceId.current) {
      next = { ...next, deviceId: deviceId.current }
    }
    updateLiveDraft(next)
    setDraft(previous => previous?.id === next.id
      ? { ...next, cloudRevision: Math.max(previous.cloudRevision, next.cloudRevision) } : next)
  }, [updateLiveDraft])

  const locateRequirement = (finding: RequirementFinding) => {
    const target = getDraftSource()
    if (!target || !finding.sourceKey || finding.range !== null ||
      (finding.source !== 'continuation' && finding.source !== 'revision')) return
    setScopeToLocate({ target, key: finding.sourceKey, kind: finding.source, quote: finding.quote })
  }

  const finishScopeLocation = (range?: InstructionRange) => {
    const pending = scopeToLocate
    setScopeToLocate(null)
    if (!pending || !range) return
    const current = liveDraft.current
    const source = getDraftSource()
    if (!current || source?.id !== pending.target.id || source.version !== pending.target.version) {
      setNotice(t('sourceChanged'))
      return
    }
    const state = current.instruction_state ?? {}
    const instruction_state = pending.kind === 'continuation'
      ? { ...state, ranges: { ...state.ranges, [pending.key]: range } }
      : { ...state, revisions: state.revisions?.map(revision => revision.id === pending.key ? { ...revision, range } : revision) }
    installDraft({ ...current, instruction_state, localDirty: true })
    invalidateDraftReview()
    setNotice(tChecklist('scopeUpdated'))
  }

  const commitDraftPatch = useCallback((source: DraftPatchSource, patch: DraftPatch, invalidateReview = true, revision?: NonNullable<InstructionState['revisions']>[number]) => {
    const startedAt = performance.now()
    const draft = liveDraft.current
    const current = getDraftSource()
    if (!draft || !current) throw new Error('STALE_DRAFT_PATCH')
    const updated = applyDraftPatches(current, source, [patch])
    if ((!updated.trim() && patch.ruleId !== 'next-chapter-heading') || updated.length > MAX_CHAPTER_LENGTH) throw new Error('INVALID_DRAFT_PATCH')
    if (updated === draft.content) throw new Error('NO_CHANGE')
    const stage = stageProgress(draft.prompt, draft.instruction_state)
    const wholeIssueRepair = patch.ruleId === 'model-review-issue' && patch.start === 0 && patch.end === draft.content.length
    const originalState = stage && wholeIssueRepair ? { ...draft.instruction_state, stage } : draft.instruction_state
    const instructionState = relocateInstructionState(originalState, draft.content, updated,
      patch.start === 0 && patch.end === draft.content.length ? undefined :
        { start: patch.start, end: patch.end, replacementLength: patch.replacement.length }) ?? {}
    if (stage) {
      const { offset } = stage
      if (wholeIssueRepair) {
        if (!instructionState.stage) throw new Error('DRAFT_PATCH_STAGE_BOUNDARY')
      } else {
        if (patch.start < offset && patch.end > offset) throw new Error('DRAFT_PATCH_STAGE_BOUNDARY')
        instructionState.stage = { ...stage, offset: patch.end <= offset ? offset + patch.replacement.length - patch.expected.length : offset }
      }
    }
    if (revision?.text.trim()) instructionState.revisions = [...(instructionState.revisions ?? []), revision]
    if (invalidateReview) invalidateDraftReview()
    installDraft({ ...draft, content: updated, prompt: legacyPromptInstruction(draft.prompt) ?? '', instruction_state: instructionState, localDirty: true })
    setPatchUndo({ before: { content: draft.content, prompt: draft.prompt, instruction_state: draft.instruction_state }, after: getDraftSource()! })
    console.info('[draft.patch]', { ruleId: patch.ruleId, count: 1, elapsedMs: performance.now() - startedAt })
    return updated
  }, [getDraftSource, installDraft, invalidateDraftReview])
  useEffect(() => {
    let active = true
    const refresh = async () => {
      if (document.hidden) return
      try {
      const status = await getStoryShareStatus(storyId, locale)
        if (active) setIsPublic(status.isPublic)
      } catch { /* Keep the last confirmed state; the modal shows a read error before offering a link. */ }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    window.addEventListener('focus', refresh)
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [storyId, locale])
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    deviceId.current = crypto.randomUUID()
    try {
      deviceId.current = localStorage.getItem('novel-device-id') || deviceId.current
      localStorage.setItem('novel-device-id', deviceId.current)
    } catch {}
    void restoreReaderDraft({ readCheckpoint: checkpoints.capture, deviceId: deviceId.current, refill, initialCloudDraft, latestSequence, storyId, initialSegments }).then(result => {
      if (result.notice) setNotice(t(result.notice))
      if (result.conflict) setConflictDialog(result.conflict)
      if (result.draft) {
        updateLiveDraft(result.draft)
        setDraft(result.draft)
        if (!preferInitialChapter) setSelectedId(null)
      }
      setDraftReady(true)
    })
  }, [checkpoints, initialSegments, initialCloudDraft, preferInitialChapter, storyId, latestSequence, t, updateLiveDraft, setConflictDialog, refill])

  const [localCheckpoint, setLocalCheckpoint] = useState<number | 'failed' | null>(null)
  const [cloudSaveFailed, setCloudSaveFailed] = useState(false)
  const [cloudSaving, setCloudSaving] = useState(false)
  const checkpointLocal = useCallback(() => {
    try {
      checkpoints.write(liveDraft.current)
      generation.checkpoint()
      setLocalCheckpoint(liveDraft.current ? draftVersion.current : null)
    } catch {
      setLocalCheckpoint('failed')
    }
  }, [generation, checkpoints])

  const syncCloudDraft = useCallback(async (allowFastForward = true) => {
    if (cloudSyncInFlight.current) await cloudSyncInFlight.current
    if (cloudSyncInFlight.current) return cloudSyncInFlight.current
    const pending = liveDraft.current
    if (refillClosed || !pending?.localDirty || pending.syncChoiceRequired || pending.cleanupPending ||
      (!refill && !pending.cloudRevision && !pending.content.trim()) || discardingDraft.current || committingDraft.current || pendingConflict.current) return false

    setCloudSaving(true)
    const upload = saveDraftToCloud(storyId, pending, refill).then(result => {
      const latest = liveDraft.current
      if (!latest || latest.id !== pending.id) return false
      if (result.success) {
        installDraft(applyCloudSave(latest, pending, result.revision)!)
        setCloudSaveFailed(false)
      } else if (result.conflict && result.serverDraft) {
        const server = result.serverDraft
        setCloudSaveFailed(false)
        if (sameDraftContent(latest, server)) {
          installDraft(applyCloudSave(latest, latest, server.revision)!)
        } else if (allowFastForward && canFastForwardDraft(latest, server)) {
          installDraft({ ...latest, cloudRevision: server.revision, localDirty: true })
        } else {
          setConflictDialog({
            local: conflictLocalInfo(latest),
            server,
            pendingLocal: latest,
          })
        }
      } else if ('targetChanged' in result && result.targetChanged) {
        setRefillClosed(true)
        setNotice(t('refillTargetChanged'))
      } else if ('missing' in result && result.missing) {
        installDraft({ ...latest, syncChoiceRequired: true })
        setNotice(t('cloudDraftMissing'))
      } else {
        setCloudSaveFailed(true)
        return true
      }
      return false
    }).catch(() => {
      if (liveDraft.current?.id !== pending.id) return false
      setCloudSaveFailed(true)
      return true
    }).finally(() => {
      cloudSyncInFlight.current = null
      setCloudSaving(false)
    })
    cloudSyncInFlight.current = upload
    return upload
  }, [installDraft, storyId, t, setConflictDialog, refill, refillClosed])

  useEffect(() => {
    const requestId = generationNotice?.requestId
    const output = generationNotice?.recoveredOutput
    const waiting = generationPhase === 'active'
    if (!draftReady || !requestId || settledRecovery.current === requestId || !output || (!waiting && generationPhase !== 'ready') ||
      (waiting && activeGeneration?.id !== requestId) || activeGeneration?.cancelRequested || generationCancellation ||
      ['GENERATION_CANCELLED', 'GENERATION_ALREADY_SETTLED'].includes(generationNotice.code) ||
      generating.current || isGenerating || isSaving || isRefining || reviewAndSaveInFlight.current ||
      cloudSaving || cloudSyncInFlight.current || discardingDraft.current || committingDraft.current) return
    const recovery = generation.recoveryFor(requestId, waiting)
    if (!recovery) return

    const showOutcome = (result: 'restored' | 'review') => {
      if (!waiting) setGenerationRecovery(previous => previous?.requestId === requestId && previous.result === result
        ? previous : { requestId, result })
    }
    const current = liveDraft.current
    if (!current || refillClosed || current.syncChoiceRequired || current.cleanupPending || pendingConflict.current || editingDraft) {
      showOutcome('review')
      return
    }
    let storedDraft = null
    try {
      const rawStored = localStorage.getItem(storageKey)
      // The same browser may have another tab editing this draft.
      storedDraft = rawStored ? JSON.parse(rawStored) : null
    } catch { showOutcome('review'); return }
    const merge = applyRecoveredGenerationOutput({
      currentDraft: current,
      storedDraft,
      recovery,
      requestId,
      output,
      settled: !waiting,
    })
    if (merge.status === 'review') { showOutcome('review'); return }
    if (merge.status === 'merged') {
      invalidateDraftReview()
      installDraft({ ...current, ...merge.draft, localDirty: true })
      generation.proseWritten(requestId, merge.draft)
      checkpointLocal()
      // Treat a concurrent revision as a conflict, even if it is a prefix of the recovered draft.
      void syncCloudDraft(false)
      const pendingInstruction = continuationTextByRequestId[requestId]
      if (pendingInstruction) {
        setInstruction(value => value.trim() === pendingInstruction.trim() ? '' : value)
      }
    }
    if (!waiting) settledRecovery.current = requestId
    showOutcome('restored')
  }, [activeGeneration, checkpointLocal, cloudSaving, continuationTextByRequestId, draft, draftReady, editingDraft, generation, generationCancellation, generationNotice, generationPhase, installDraft,
    invalidateDraftReview, isGenerating, isRefining, isSaving, refillClosed, storageKey, syncCloudDraft])

  const switchWritingTarget = async (target?: RefillTarget) => {
    const savedLocally = preserveWithdrawalDraft()
    if (!pendingConflict.current && !refillClosed && liveDraft.current?.localDirty) {
      await syncCloudDraft()
    }
    const latest = liveDraft.current
    if (!savedLocally && latest?.localDirty) return false
    preserveWithdrawalDraft()
    const url = new URL(window.location.href)
    url.search = target ? refillQuery(target).toString() : ''
    window.location.assign(url)
    return true
  }

  const beginRefillByHand = () => {
    if (!refill || refillClosed) return
    if (!liveDraft.current) installDraft({
      id: crypto.randomUUID(), sequence: refill.sequence, content: '', prompt: '', prompt_request_ids: [],
      cloudRevision: 0, localDirty: true, deviceId: deviceId.current || crypto.randomUUID(),
    })
    openDraftEditor()
  }

  const idleDraft = isGenerating ? null : draft
  useEffect(() => {
    if (!draftReady || isGenerating) return
    const timer = window.setTimeout(checkpointLocal, 200)
    return () => window.clearTimeout(timer)
  }, [draftReady, idleDraft, isGenerating, checkpointLocal])

  useEffect(() => {
    if (!draftReady) return
    const checkpointWhenHidden = () => { if (document.hidden) checkpointLocal() }
    window.addEventListener('pagehide', checkpointLocal)
    document.addEventListener('visibilitychange', checkpointWhenHidden)
    return () => {
      window.removeEventListener('pagehide', checkpointLocal)
      document.removeEventListener('visibilitychange', checkpointWhenHidden)
    }
  }, [draftReady, checkpointLocal])

  useEffect(() => {
    if (!draftReady || !idleDraft?.localDirty || conflictDialog || isSaving) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const sync = async (attempt: number) => {
      if (await syncCloudDraft() && !stopped && attempt < 3) {
        timer = setTimeout(() => void sync(attempt + 1), 2000 * 2 ** (attempt - 1))
      }
    }
    timer = setTimeout(() => void sync(1), 3000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [draftReady, idleDraft, conflictDialog, isSaving, syncCloudDraft])

  useEffect(() => {
    if (!draftReady || !isGenerating) return
    const localTimer = window.setInterval(checkpointLocal, 1000)
    const cloudTimer = window.setInterval(() => {
      if (!cloudSyncInFlight.current) void syncCloudDraft()
    }, 3000)
    return () => {
      window.clearInterval(localTimer)
      window.clearInterval(cloudTimer)
    }
  }, [draftReady, isGenerating, checkpointLocal, syncCloudDraft])

  const wasGenerating = useRef(false)
  useEffect(() => {
    const ended = wasGenerating.current && !isGenerating
    wasGenerating.current = isGenerating
    if (!ended) return
    checkpointLocal()
    void syncCloudDraft()
  }, [isGenerating, checkpointLocal, syncCloudDraft])

  useEffect(() => {
    if (!draftReady) return
    const retry = () => { void syncCloudDraft() }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [draftReady, syncCloudDraft])

  const draftCheckpointStatus = draft && (
    <p role="status" data-draft-checkpoint className={`text-xs text-stone-600 dark:text-stone-400 ${editingDraft ? 'not-prose sticky top-2 z-10 rounded-md bg-background px-2 py-1' : ''}`}>
      {t(localCheckpoint === 'failed' ? 'draftLocalFailed' : localCheckpoint === draftVersion.current
        ? 'draftLocalSaved' : localCheckpoint !== null ? 'draftLocalCheckpoint' : 'draftLocalPending')}
      {' · '}
      {t(conflictDialog || draft.syncChoiceRequired ? 'draftCloudConflict' : !draft.localDirty
        ? 'draftCloudSaved' : cloudSaveFailed ? 'draftCloudFailed' : cloudSaving
          ? 'draftCloudSaving' : draft.cloudRevision > 0 ? 'draftCloudCheckpoint'
            : draft.content.trim() ? 'draftCloudPending' : 'draftCloudWaitingForProse')}
    </p>
  )

  const memorySequence = memoryUpdate?.sequence
  const memoryStatus = memoryUpdate?.status
  const memoryStuck = memoryStatus === 'pending' && !!memoryUpdate?.stuckSequence
  const memoryBlockedSequence = memoryUpdate?.failedSequence ?? memoryUpdate?.stuckSequence
  const canSkipMemory = !memoryUpdate?.rebuilding && (memoryStatus === 'failed' || (memoryStuck && memoryUpdate.jobStatus !== 'running'))
  useEffect(() => {
    const prepareRefresh = (event: Event) => {
      if (!draftReady || isGenerating || isSaving || isRefining || isEvaluating) {
        event.preventDefault()
        setNotice(t('refreshBusy'))
        return
      }
      try {
        if (liveDraft.current) checkpoints.write(liveDraft.current)
      } catch {
        event.preventDefault()
        setNotice(t('refreshSaveFailed'))
      }
    }
    window.addEventListener('novel:before-refresh', prepareRefresh)
    return () => window.removeEventListener('novel:before-refresh', prepareRefresh)
  }, [draftReady, isGenerating, isSaving, isRefining, isEvaluating, checkpoints, t])

  useEffect(() => {
    if (!memorySequence || memoryStatus === 'complete') return
    const sequence = memorySequence
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const url = new URL('/api/memory', window.location.origin)
        url.searchParams.set('storyId', storyId)
        url.searchParams.set('sequence', String(sequence))
        const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
        if (!response.ok) return
        const result = await response.json() as Omit<MemoryUpdate, 'sequence' | 'status'> & { status?: MemoryUpdate['status'] | 'stuck' }
        if (stopped) return
        const status = result.status === 'stuck' ? 'pending' : result.status
        if (status) setMemoryUpdate(current => current?.sequence === sequence ? { ...result, sequence, status, rebuilding: result.rebuilding ?? current.rebuilding } : current)
      } catch { /* Retain the last confirmed state until the next check. */ }
      finally { if (!stopped) timer = setTimeout(() => void check(), 5000) }
    }
    if (memoryStatus === 'pending') void check()
    else timer = setTimeout(() => void check(), 5000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [memorySequence, memoryStatus, storyId])

  const selectChapter = useCallback((chapter: Segment) => {
    evaluationRequestId.current += 1
    setRequirementChecklist(null)
    refinementController.current?.abort()
    setIsEvaluating(false)
    setSelectedId(chapter.id)
    setShowStudioForPast(false)
    setRefineMessage('')
    setRefineFailed(false)
    const url = new URL(window.location.href)
    url.searchParams.set('chapter', String(chapter.sequence))
    url.searchParams.delete('init')
    window.history.replaceState(null, '', url)
  }, [])

  const openChapter = useCallback(async (sequence: number) => {
    if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > latestSequence) return
    if (refill) {
      const url = new URL(window.location.href)
      url.search = new URLSearchParams({ chapter: String(sequence), view: 'chapter' }).toString()
      window.open(url, '_blank', 'noopener')
      return
    }
    const known = segments.find(segment => segment.sequence === sequence)
    if (known) { selectChapter(known); return }
    setDirectoryBusy(true)
    try {
      const chapters = await fetchChapterDirectory(`/api/stories/${storyId}/chapters`, { after: sequence - 1, limit: 1 })
      const chapter = chapters[0]
      if (!chapter || chapter.sequence !== sequence) throw new Error('CHAPTER_DIRECTORY_UNAVAILABLE')
      const entry = { ...chapter, title: chapter.title || undefined, content: '' }
      setSegments(previous => [...previous.filter(item => item.id !== entry.id), entry].sort((a, b) => a.sequence - b.sequence))
      selectChapter(entry)
    } catch { setChapterLoadError(true); setNotice(t('directoryLoadFailed')) }
    finally { setDirectoryBusy(false) }
  }, [latestSequence, segments, selectChapter, storyId, t, refill])

  const loadDirectory = useCallback(async (direction: 'older' | 'newer') => {
    if (directoryBusy || !segments.length) return
    setDirectoryBusy(true)
    try {
      const options = direction === 'older' ? { before: segments[0].sequence } : { after: segments.at(-1)!.sequence }
      const chapters = await fetchChapterDirectory(`/api/stories/${storyId}/chapters`, options)
      setSegments(previous => [...previous, ...chapters.map(chapter => ({ ...chapter, title: chapter.title || undefined, content: '' }))]
        .filter((chapter, index, all) => all.findIndex(item => item.id === chapter.id) === index).sort((a, b) => a.sequence - b.sequence))
    } catch { setNotice(t('directoryLoadFailed')) }
    finally { setDirectoryBusy(false) }
  }, [directoryBusy, segments, storyId, t])

  const moveChapter = useCallback(async (direction: 'previous' | 'next', sequence: number) => {
    const adjacent = segments.find(item => item.sequence === sequence + (direction === 'previous' ? -1 : 1))
    if (adjacent) { selectChapter(adjacent); return }
    setDirectoryBusy(true)
    try {
      const chapters = await fetchChapterDirectory(`/api/stories/${storyId}/chapters`, direction === 'previous'
        ? { before: sequence, limit: 1 } : { after: sequence, limit: 1 })
      const chapter = chapters[0]
      if (!chapter) return
      const known = segments.find(item => item.id === chapter.id)
      const entry = known || { ...chapter, title: chapter.title || undefined, content: '' }
      if (!known) setSegments(previous => [...previous, entry].sort((a, b) => a.sequence - b.sequence))
      selectChapter(entry)
    } catch { setNotice(t('directoryLoadFailed')) }
    finally { setDirectoryBusy(false) }
  }, [segments, selectChapter, storyId, t])

  const fetchSuggestions = useCallback(async (segmentId: string | undefined, retryFailed = false, draftTail?: string) => {
    suggestionRequest.current?.abort()
    const controller = new AbortController()
    suggestionRequest.current = controller
    const version = draftVersion.current
    const isStaleOrBackground = () =>
      controller.signal.aborted ||
      pageLeaving.current ||
      version !== draftVersion.current ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    setFetchingSuggestions(true)
    let networkRetries = 0
    try {
      let finished = false
      let lastRequestId: string | undefined
      let lastErrorCode = 'SUGGESTION_FAILED'
      let lastStatus: number | undefined
      let contactedServer = false
      for (let attempt = 0; attempt < 70; attempt++) {
        if (controller.signal.aborted || pageLeaving.current || version !== draftVersion.current) return
        let res: Response
        try {
          res = await fetch('/api/suggest-plot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({ storyId, segmentId, draftTail, retryFailed: !contactedServer && retryFailed }),
          })
        } catch (err) {
          if (isStaleOrBackground()) return
          const online = typeof navigator === 'undefined' || navigator.onLine !== false
          if (networkRetries < 2 && attempt < 69 && online) {
            networkRetries++
            await waitAbortable(1500, controller.signal)
            continue
          }
          throw err
        }
        contactedServer = true
        if (!res.ok && res.status !== 202) {
          const info = await readApiError(res, 'SUGGESTION_FAILED')
          lastRequestId = info.requestId
          lastErrorCode = info.code
          lastStatus = info.status
          break
        }
        const data = await res.json() as { status?: string; suggestions?: string[]; error?: string; requestId?: string } | string[]
        if (controller.signal.aborted || version !== draftVersion.current) return
        if (Array.isArray(data)) {
          if (data.length) setPlotSuggestions(data)
          finished = true
          break
        }
        if (typeof data.requestId === 'string') lastRequestId = data.requestId
        if (data.status === 'complete') {
          if (Array.isArray(data.suggestions)) setPlotSuggestions(data.suggestions)
          finished = true
          break
        }
        if (data.status !== 'generating') {
          if (data.error) lastErrorCode = data.error
          lastStatus = res.status
          break
        }
        await waitAbortable(1500, controller.signal)
      }
      if (!finished) {
        const ref = lastRequestId ? t('requestRef', { id: lastRequestId }) : ''
        setNotice(`${t('suggestPlotFailed')}${ref}`)
        reportClientError({
          source: 'suggest_plot',
          errorCode: lastErrorCode,
          requestId: lastRequestId,
          storyId,
          httpStatus: lastStatus,
          details: { segmentId: segmentId ?? null },
        })
      }
    } catch (err) {
      if (isStaleOrBackground()) return
      setNotice(t('suggestPlotFailed'))
      reportClientError({
        source: 'suggest_plot',
        errorCode: 'SUGGESTION_NETWORK_FAILED',
        storyId,
        message: err instanceof Error ? err.message : undefined,
        details: {
          segmentId: segmentId ?? null,
          networkRetries,
          online: typeof navigator !== 'undefined' ? navigator.onLine : null,
        },
      })
    } finally {
      if (suggestionRequest.current === controller) {
        suggestionRequest.current = null
        setFetchingSuggestions(false)
      }
    }
  }, [storyId, t])

  const persistDraft = useCallback(async (finished: Draft, skipReview?: boolean, split?: ChapterSplitInput): Promise<boolean> => {
    if (refillClosed || !finished.content.trim() || committingDraft.current || pendingConflict.current) return false
    if (finished.content.trim().length > MAX_CHAPTER_LENGTH) {
      setNotice(t('draftOverLengthLimit'))
      return false
    }
    if (refill) {
      setIsSaving(true)
      await syncCloudDraft()
      const synced = liveDraft.current
      if (!synced || synced.id !== finished.id || synced.content !== finished.content || synced.prompt !== finished.prompt ||
        !samePromptRequests(synced.prompt_request_ids, finished.prompt_request_ids) ||
        !sameInstructionState(synced.instruction_state, finished.instruction_state) || synced.localDirty || !synced.cloudRevision) {
        setIsSaving(false)
        setNotice(t('autoSaveFailed'))
        return false
      }
    }
    committingDraft.current = true
    setIsSaving(true)
    setSaveError('')
    let saved: (Segment & { nextDraft?: CloudDraft }) | null = null
    let saveFailure: unknown
    try {
      await cloudSyncInFlight.current
      const current = liveDraft.current
      const revision = current?.id === finished.id ? current.cloudRevision : finished.cloudRevision
      const requestIds = finished.prompt_request_ids
      const state = finished.instruction_state ?? undefined
      const result = await trySaveSegment(storyId, finished.content, finished.prompt, finished.sequence, finished.id,
        undefined, skipReview ? 'confirmed-unreviewed' : undefined, requestIds, state, revision, split, refill)
      if (!result.ok) throw new Error(result.error)
      saved = result.chapter
    } catch (error) {
      saveFailure = error
      const message = error instanceof Error ? error.message : ''
      const knownFailure = [
        'SAVE_DRAFT_CONFLICT', 'REVIEW_REQUIRED', 'CONTINUITY_CONTEXT_PENDING', 'SAVE_SERVICE_UNAVAILABLE',
        'SAVE_PERMISSION_DENIED', 'STORY_NOT_FOUND', 'Invalid segment', 'SAVE_WRITE_FAILED', 'CHAPTER_BOUNDARY_REQUIRED',
        'SPLIT_REFRESH_REQUIRED', 'SPLIT_INSTRUCTION_LIMIT',
      ].includes(message) || message.startsWith('CONTINUITY_BLOCKED:') || message.startsWith('CHAPTER_SEQUENCE_CONFLICT:')
      if (!knownFailure && !refill) {
        try {
          const committed = await getCommittedChapter(storyId, finished.id, finished.content, finished.sequence, {
            prompt: finished.prompt, promptRequestIds: finished.prompt_request_ids,
            state: relocateInstructionState(finished.instruction_state, finished.content, finished.content.trim()) ?? {},
            status: skipReview ? 'skipped' : 'passed',
          })
          if (!split) saved = committed
          else if (committed) {
            const nextDraft = await getCloudDraft(storyId).catch(() => null) as CloudDraft | null
            if (nextDraft?.id === split.nextId) saved = { ...committed, nextDraft }
            else saveFailure = new Error('SPLIT_REFRESH_REQUIRED')
          }
        }
        catch { /* The original save error is still shown below. */ }
      }
    }
    if (!saved) {
      const message = saveFailure instanceof Error ? saveFailure.message : ''
      const original = split ? liveDraft.current ?? finished : finished
      if (message === 'REFILL_TARGET_CHANGED') {
        setRefillClosed(true)
        setSaveError(t('refillTargetChanged'))
        checkpointLocal()
      } else if (message === 'GENERATION_IN_PROGRESS') {
        setSaveError(t('withdrawalGenerationBusy'))
      } else if (message === 'SAVE_DRAFT_CONFLICT') {
        const cloud = await getCloudDraft(storyId, refill).catch(() => null)
        if (cloud) {
          setConflictDialog({ local: original, server: cloud, pendingLocal: original })
          setNotice(t('cloudDraftChanged'))
        } else {
          installDraft({ ...original, syncChoiceRequired: true })
          setNotice(t('cloudDraftMissing'))
        }
      } else if (message.startsWith('CHAPTER_SEQUENCE_CONFLICT:')) {
        setSaveRequiresReview(false)
        const latest = Number(message.split(':')[1] || 0)
        // Show sequence conflict dialog instead of window.confirm — local draft preserved
        setSeqConflict({ latest, draft: original })
      } else if (message === 'CHAPTER_BOUNDARY_REQUIRED' || message.startsWith('SPLIT_')) {
        setNotice(t(message === 'CHAPTER_BOUNDARY_REQUIRED' ? 'chapterBoundaryNotice'
          : message === 'SPLIT_INSTRUCTION_LIMIT' ? 'splitInstructionLimit' : 'splitRefreshRequired'))
      } else if (split) {
        setNotice(t(message === 'REVIEW_REQUIRED' ? 'reviewRequired'
          : message === 'CONTINUITY_CONTEXT_PENDING' ? 'contextPending' : 'splitSaveFailed'))
      } else if (message === 'REVIEW_REQUIRED' || message === 'CONTINUITY_CONTEXT_PENDING' || message.startsWith('CONTINUITY_BLOCKED:')) {
        receipt.current = null
        saveReviewedVersion.current = null
        setEvalResult(previous => previous && { ...previous, saveReviewReady: false })
        try { localStorage.removeItem(`novel_eval_${storyId}`) } catch {}
        setSaveRequiresReview(true)
        setSaveError(message === 'CONTINUITY_CONTEXT_PENDING' ? t('contextPending') : t('reviewRequired'))
      } else if (message === 'SAVE_SERVICE_UNAVAILABLE') {
        setSaveRequiresReview(false)
        setSaveError(t('saveServiceUnavailable'))
      } else if (message === 'STORY_NOT_FOUND') {
        setSaveRequiresReview(false)
        setSaveError(t('storyNotFound'))
      } else if (message === 'SAVE_PERMISSION_DENIED' || message === 'Not logged in') {
        setSaveRequiresReview(false)
        setSaveError(t('savePermissionDenied'))
      } else if (message === 'Invalid segment') {
        setSaveRequiresReview(false)
        setSaveError(t('invalidSegment'))
      } else if (message === 'SAVE_WRITE_FAILED') {
        setSaveRequiresReview(false)
        setSaveError(t('saveWriteFailed'))
      } else if (message === 'SAVE_UNCONFIRMED') {
        setSaveRequiresReview(false)
        setSaveError(t('saveUnconfirmed'))
      } else {
        setSaveRequiresReview(false)
        setSaveError(t('saveNotConfirmed'))
      }
      committingDraft.current = false
      setIsSaving(false)
      return false
    }
    generation.forgetDraft(finished.id)
    if (refill) {
      updateLiveDraft(null)
      checkpointLocal()
      const url = new URL(window.location.href)
      url.search = new URLSearchParams({ chapter: String(saved.sequence), view: 'chapter' }).toString()
      window.location.replace(url)
      return true
    }
    const nextDraft = saved.nextDraft ? cloudAsDraft(saved.nextDraft) : null
    discardingDraft.current = true
    let cloudCleanupOk = true
    try {
      if (cloudSyncInFlight.current) await cloudSyncInFlight.current
      const cloud = nextDraft ? null : await getCloudDraft(storyId)
      if (cloud) {
        cloudCleanupOk = sameDraftContent(finished, cloud) && await deleteCloudDraft(storyId, cloud.id, cloud.revision)
      }
    } catch (error) {
      console.error('[chapter.save.draft-cleanup]', error)
      cloudCleanupOk = false
    } finally {
      discardingDraft.current = false
    }
    setSegments(previous => previous.some(segment => segment.id === saved.id) ? previous : [...previous, saved])
    if (saved.sequence > latestSequence) {
      setLatestSequence(saved.sequence)
      setAllocatedSequence(previous => Math.max(previous, saved.sequence))
      setChapterCount(previous => previous + 1)
    }
    if (nextDraft) setSelectedId(null)
    else selectChapter(saved)
    const remainingDraft = cloudCleanupOk ? nextDraft : { ...finished, cleanupPending: true, syncChoiceRequired: true, localDirty: false }
    setRound(null)
    setDraft(remainingDraft)
    setEditingDraft(false)
    updateLiveDraft(remainingDraft)
    setSaveRequiresReview(false)
    setIsPublic(false)
    setNotice(nextDraft ? t('splitSaved', { sequence: nextDraft.sequence }) : cloudCleanupOk ? (isPublic ? t('sharePaused') : '') : t('cloudDraftChangedAfterSave'))
    setPlotSuggestions([])
    setMemoryUpdate({ sequence: saved.sequence, status: 'pending' })
    try {
      if (!remainingDraft) checkpoints.write(null)
      else checkpoints.write(liveDraft.current)
    } catch { /* Chapter is already committed. */ }
    committingDraft.current = false
    setIsSaving(false)
    if (!nextDraft) void fetchSuggestions(saved.id)
    return true
  }, [generation, installDraft, storyId, checkpoints, selectChapter, fetchSuggestions, isPublic, latestSequence, t, updateLiveDraft, setConflictDialog, refill, refillClosed, checkpointLocal, syncCloudDraft])

  const runEvaluation = useCallback(async (text: string, saved?: { id: string; sequence: number }, draftTarget?: Pick<Draft, 'id' | 'sequence' | 'content' | 'prompt' | 'prompt_request_ids' | 'instruction_state'>, signal?: AbortSignal, purpose: EvaluationPurpose = 'critique', publish = true, candidate = false, trace?: string): Promise<EvalResult | null> => {
    const requestId = publish ? ++evaluationRequestId.current : evaluationRequestId.current
    const sourceId = saved?.id || draftTarget?.id || draft?.id || null
    const sequence = saved?.sequence || draftTarget?.sequence || draft?.sequence || activeWritingSequence || allocatedSequence + 1
    const currentSource = getDraftSource()
    const followsLiveDraft = !saved && currentSource?.id === sourceId && currentSource.content === text
    // Completion state can render once more after the confirmed draft is installed.
    // Edits invalidate the request ID; compare the final source before displaying its review.
    const stale = () => signal?.aborted || requestId !== evaluationRequestId.current || (followsLiveDraft &&
      (draftVersion.current !== currentSource.version || liveDraft.current?.id !== sourceId ||
        liveDraft.current.content !== text || liveDraft.current.sequence !== sequence))
    const evaluatedText = saved ? text.trim() : text
    if (text.trim().length < 10) {
      if (publish) {
        setIsEvaluating(false)
        setEvalResult({ ...incompleteReview(t('draftTooShortForReview')), errorCode: 'DRAFT_TOO_SHORT' })
        setEvaluatedContent(evaluatedText)
        setEvaluatedSourceId(sourceId)
        setIsCriticOpen(true)
      }
      return null
    }
    if (publish) {
      setIsEvaluating(true)
      setEvalResult(null)
      setEvaluatedContent(null)
      setEvaluatedSourceId(null)
      if (!isImmersive) setIsCriticOpen(true)
    }
    const target = draftTarget ?? liveDraft.current
    const supplement = sourceId ? requirementSupplements.current.get(sourceId) : undefined
    const body = JSON.stringify({ text, storyId, locale, sequence, purpose, requirementConfirmation: supplement,
      ...(saved ? { replacementSegmentId: saved.id } : target ? {
        ...(refill && { refill }),
        draftId: target.id, chapterInstruction: target.prompt,
        instruction: target.instruction_state?.chapterGoalCleared ? undefined : target.prompt,
        promptRequestIds: target.prompt_request_ids,
        instructionState: relocateInstructionState(target.instruction_state, target.content, text),
      } : {}) })
    const cacheKey = JSON.stringify([body, memoryRevision, latestSequence, reviewPreferencesVersionRef.current,
      livePremise, liveOutline, activeChapterPlan, reviewContextVersion])
    const cached = receipt.current
    if (publish && followsLiveDraft && purpose === 'save' && cached?.key === cacheKey &&
        cached.until > Date.now() && hasSaveReceipt(cached.result)) {
      setIsEvaluating(false)
      saveReviewedVersion.current = draftVersion.current
      setEvalResult(cached.result)
      setEvaluatedContent(evaluatedText)
      setEvaluatedSourceId(sourceId)
      return cached.result
    }
    if (publish && followsLiveDraft && purpose === 'save') receipt.current = null
    const queue = evaluationQueue.current
    let job = queue.pending.get(cacheKey)
    // Manual critique and "check again" have no caller-owned controller.
    if (publish && !signal) {
      const controller = job?.controller && !job.controller.signal.aborted ? job.controller : new AbortController()
      completionRequest.current = controller
      signal = controller.signal
    }
    if (job && job.signal === signal && !signal?.aborted) {
      job.requestId = requestId
    } else {
      const queued: PendingChapterReview = {
        requestId, signal,
        controller: publish && completionRequest.current?.signal === signal ? completionRequest.current : null,
        response: queue.tail.then(async () => {
          // Only the latest queued request should start. A request already on
          // the server can still be reused when returning to the same chapter.
          const isCurrent = () => queued.requestId === evaluationRequestId.current && !signal?.aborted && (!followsLiveDraft || (
            draftVersion.current === currentSource.version && liveDraft.current?.id === sourceId))
          if (!saved && refill && liveDraft.current?.id === sourceId && !liveDraft.current?.cloudRevision) await syncCloudDraft()
          if (!isCurrent()) return null
          return requestChapterReview(body, signal, trace)
        }).finally(() => {
          if (queue.pending.get(cacheKey) === queued) queue.pending.delete(cacheKey)
        }),
      }
      queue.tail = queued.response
      queue.pending.set(cacheKey, queued)
      job = queued
    }
    try {
      const response = await job.response
      if (!response || stale() || signal?.aborted) return null
      let result: EvalResult
      if ('result' in response) {
        result = response.result
        if (sourceId && supplement && result.requirementSources?.version &&
          result.requirementSources.version !== supplement.version && requirementSupplements.current.get(sourceId) === supplement) {
          requirementSupplements.current.delete(sourceId)
        }
      } else {
        const code = response.error
        if (code === 'REFILL_TARGET_CHANGED' && refill) setRefillClosed(true)
        if (code === 'INVALID_REQUIREMENT_CONFIRMATION' && sourceId &&
          requirementSupplements.current.get(sourceId) === supplement) requirementSupplements.current.delete(sourceId)
        const message = code === 'AI_CONCURRENCY_LIMITED' ? t('evaluateConcurrent')
          : code === 'RATE_LIMITED' || code === '429' ? t('evaluateRateLimited')
          : code === 'REVIEW_TIMEOUT' ? t('evaluateTimeout')
          : code === '401' ? t('evaluateSessionExpired')
          : code === 'REFILL_TARGET_CHANGED' ? t('refillTargetChanged')
          : code === 'SAVE_DRAFT_CONFLICT' ? t('cloudDraftChanged')
          : code === 'CONTINUITY_CONTEXT_PENDING' ? t('contextPending')
          : code === 'SOURCE_CHANGED' || code === 'SEGMENT_NOT_FOUND' || code === 'INVALID_REQUIREMENT_CONFIRMATION' ? t('sourceChanged')
          : t('evaluateUnavailable')
        result = { ...incompleteReview(message), errorCode: code, requestId: response.requestId }
      }
      const preferencesVersion = 'result' in response ? result.reviewPreferencesVersion : response.reviewPreferencesVersion
      if (syncReviewPreferencesVersion(preferencesVersion) ||
        (preferencesVersion !== undefined && preferencesVersion !== reviewPreferencesVersionRef.current)) return null
      if (candidate && hasSaveReceipt(result)) {
        candidateReceipt.current = { key: cacheKey, until: Date.now() + 59 * 60_000,
          context: result.reviewContextVersion ?? reviewContextVersion, result }
      }
      if (publish && hasSaveReceipt(result) && followsLiveDraft) {
        saveReviewedVersion.current = draftVersion.current
        receipt.current = { key: cacheKey, until: Date.now() + 59 * 60_000,
          context: result.reviewContextVersion ?? reviewContextVersion, result }
      }
      if (publish) {
        setEvalResult(result)
        setEvaluatedContent(evaluatedText)
        setEvaluatedSourceId(sourceId)
        if (sourceId && result.reviewStatus === 'complete' && !result.coreReview && !result.rubricIncomplete) {
          updateCriticHistory(sourceId, history => recordChapterReview(history, saved ? text : evaluatedText, result, saved ? undefined : draftTarget?.prompt ?? draft?.prompt))
        }
      }
      return result
    } finally {
      if (publish && requestId === evaluationRequestId.current) {
        if (completionRequest.current?.signal === signal) completionRequest.current = null
        setIsEvaluating(false)
      }
    }
  }, [isImmersive, memoryRevision, latestSequence, livePremise, liveOutline, activeChapterPlan, reviewContextVersion, storyId, draft?.id, draft?.sequence, draft?.prompt, getDraftSource, allocatedSequence, locale, t, updateCriticHistory, syncReviewPreferencesVersion, activeWritingSequence, refill, syncCloudDraft])

  const handleExportCritic = async () => {
    if (!currentEvalResult) return
    try {
      await navigator.clipboard.writeText(reviewReportText(currentEvalResult, locale))
      setNotice(t('copied'))
    } catch { setNotice(t('copyFailed')) }
  }

  const handleAcceptAndSave = useCallback(async () => {
    if (refillClosed || !draft || isEvaluating || isSaving || isRefining || isGenerating || refinementController.current || reviewAndSaveInFlight.current) return
    if (chapterHeadings.length) { setNotice(t('chapterBoundaryNotice')); return }
    if (memoryUpdate && memoryUpdate.status !== 'complete') { setNotice(t('contextPending')); return }
    if (draftText.length > MAX_CHAPTER_LENGTH) {
      setNotice(t('draftOverLengthLimit'))
      return
    }

    unreviewedSaveVersion.current = null
    reviewAndSaveInFlight.current = true
    const controller = new AbortController()
    completionRequest.current = controller
    setImmersiveReviewPending(null)
    const current = { ...draft, content: draftText }
    const version = draftVersion.current
    try {
      const wasReviewed = saveReviewedVersion.current === version && hasSaveReceipt(evalResult)
      const review = await runEvaluation(draftText, undefined, current, controller.signal, 'save')
      if (controller.signal.aborted) return
      if (refill && !wasReviewed) return
      const latest = liveDraft.current
      if (draftVersion.current !== version || !latest || latest.id !== current.id || latest.sequence !== current.sequence || latest.content !== current.content) {
        setNotice(t('draftChangedDuringReview'))
        return
      }
      if (!hasSaveReceipt(review)) {
        if (isImmersive) setImmersiveReviewPending({ draft: current, result: review ?? incompleteReview(t('immersiveQcWarning')), version })
        return
      }
      if (await persistDraft(current)) {
        setEvalResult(null)
        setEvaluatedContent(null)
        setEvaluatedSourceId(null)
      }
    } finally {
      completionRequest.current = null
      reviewAndSaveInFlight.current = false
    }
  }, [chapterHeadings, draft, draftText, evalResult, isEvaluating, isGenerating, isImmersive, isRefining, isSaving, memoryUpdate, persistDraft, runEvaluation, t, refill, refillClosed])

  const handleDirectSave = useCallback(() => {
    if (refillClosed || isSaving || isGenerating || refinementController.current || reviewAndSaveInFlight.current) return
    if (chapterHeadings.length) { setNotice(t('chapterBoundaryNotice')); return }
    if (memoryUpdate && memoryUpdate.status !== 'complete') { setNotice(t('contextPending')); return }
    const current = getDraftSource()
    if (current?.content.trim()) setConfirmUnreviewed(current)
  }, [chapterHeadings, getDraftSource, isGenerating, isSaving, memoryUpdate, t, refillClosed])

  const immersiveReviewShowDetails = useCallback(() => {
    if (!immersiveReviewPending || immersiveReviewPending.version !== draftVersion.current) return
    setReaderMode('professional')
    setEvalResult(immersiveReviewPending.result)
    setEvaluatedContent(immersiveReviewPending.draft.content)
    setEvaluatedSourceId(immersiveReviewPending.draft.id)
    setImmersiveReviewPending(null)
    openCriticPanel()
  }, [immersiveReviewPending])

  const confirmDirectSave = () => {
    const current = liveDraft.current
    const confirmation = confirmUnreviewed
    setConfirmUnreviewed(null)
    if (!current || !confirmation || current.id !== confirmation.id || draftVersion.current !== confirmation.version ||
      isSaving || isGenerating || refinementController.current || reviewAndSaveInFlight.current) return
    unreviewedSaveVersion.current = confirmation.version
    void persistDraft(current, true)
  }

  const retryNeedsReview = saveRequiresReview && unreviewedSaveVersion.current !== draftVersion.current
  const retryDraftSave = () => {
    const current = liveDraft.current
    if (!current) return
    if (retryNeedsReview) return handleAcceptAndSave()
    return persistDraft(current, unreviewedSaveVersion.current === draftVersion.current)
  }

  const openSplit = (offset: number) => {
    const current = liveDraft.current
    const source = getDraftSource()
    if (!current || !source || current.sequence !== allocatedSequence + 1 || current.sequence >= 1000000 ||
      current.syncChoiceRequired || current.cleanupPending ||
      (memoryUpdate && memoryUpdate.status !== 'complete')) return
    const partition = partitionChapter(current.content, current.sequence, offset, current.prompt_request_ids, current.instruction_state)
    if (!partition) { setNotice(t('splitNeedsBothParts')); return }
    if (nextChapterHeadings(partition.first, current.sequence).length) { setNotice(t('chapterBoundaryNotice')); return }
    setSplitPreview({ source, partition, input: {
      nextId: crypto.randomUUID(), offset, content: current.content, deviceId: current.deviceId,
      promptRequestIds: current.prompt_request_ids, state: current.instruction_state,
    } })
  }

  const confirmSplit = async () => {
    const current = liveDraft.current
    const preview = splitPreview
    if (!preview || !current || reviewAndSaveInFlight.current || isGenerating || isSaving || isEvaluating || isRefining || rewriteBusy || conflictDialog) return
    if (draftVersion.current !== preview.source.version || current.id !== preview.source.id) {
      setSplitPreview(null)
      setNotice(t('sourceChanged'))
      return
    }
    reviewAndSaveInFlight.current = true
    setIsSplitting(true)
    setSplitPreview(null)
    const { first, requestIds, state } = preview.partition
    const finished = { ...current, content: first, prompt_request_ids: requestIds, instruction_state: state }
    try {
      const review = preview.confirmUnreviewed ? null : await runEvaluation(first, undefined, finished, undefined, 'save', false)
      if (draftVersion.current !== preview.source.version || liveDraft.current?.id !== preview.source.id) {
        setNotice(t('sourceChanged'))
        return
      }
      if (!preview.confirmUnreviewed && !hasSaveReceipt(review)) {
        setSplitPreview({ ...preview, feedback: review?.feedback || t('incompleteReview'), issues: review ? [
          ...(review.requirementConflict ? [review.requirementConflict.question] : []),
          ...(review.requirementFindings ?? []).filter(item => item.status !== 'met').map(item => `“${item.quote}” ${item.detail}`),
          ...(review.continuityIssues ?? []).filter(issue => issue.blocking).map(issue => issue.detail),
          ...(review.paragraphComments ?? []).filter(comment => comment.severity === 'blocking').map(comment => comment.suggestion),
        ] : undefined })
        return
      }
      if (await persistDraft(finished, preview.confirmUnreviewed, preview.input)) {
        setChoosingSplit(false)
        setEvalResult(null)
        setEvaluatedContent(null)
        setEvaluatedSourceId(null)
      }
    } finally {
      setIsSplitting(false)
      reviewAndSaveInFlight.current = false
    }
  }

  const removeChapterHeading = (heading: { start: number; end: number }) => {
    const source = getDraftSource()
    if (!source || isGenerating || isSaving || reviewAndSaveInFlight.current) return
    try {
      commitDraftPatch(source, {
        ...heading, ruleId: 'next-chapter-heading', expected: source.content.slice(heading.start, heading.end), replacement: '',
      })
    } catch { setNotice(t('sourceChanged')) }
  }

  const handleGenerate = useCallback(async (resume = false, customInstruction?: string, overrideGoal = false, retryRound?: CandidateRound) => {
    const clicked = performance.now()
    if (refillClosed || !generation.canGenerate() || generating.current || pendingConflict.current || refinementController.current || reviewAndSaveInFlight.current || isSaving || saveError || chapterHeadings.length || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed' || (draft && !resume)) return
    const original = liveDraft.current
    if (retryRound && (!original || original.content !== draft?.content || original.id !== retryRound.base.id)) return
    const activeDraft = retryRound && original
      ? { ...original, content: retryRound.base.content, prompt: retryRound.base.prompt,
          instruction_state: retryRound.base.instruction_state, prompt_request_ids: retryRound.base.prompt_request_ids }
      : resume ? (original ?? draft) : draft
    if (resume && activeDraft && activeDraft.content.length >= MAX_CHAPTER_LENGTH) {
      setNotice(t(activeDraft.content.length > MAX_CHAPTER_LENGTH ? 'draftOverLengthLimit' : 'chapterLengthLimit'))
      return
    }
    evaluationRequestId.current += 1
    setIsEvaluating(false)
    setRefineMessage('')
    setRefineFailed(false)
    generating.current = true
    paused.current = false
    setIsGenerating(true)
    setGenerationStage(null)
    setMemoryUpdate(null)
    setNotice('')
    setSelectedId(null)
    setCopied(false)
    const requestedInstruction = (customInstruction || instruction).trim()
    const continuing = Boolean(activeDraft && (activeDraft.content.trim() || activeDraft.prompt_request_ids.length > 0))
    const defaultInstruction = advanced ? '' : t('defaultPrompt')
    const previousPrompt = legacyPromptInstruction(activeDraft?.prompt ?? null)
    const basePrompt = (continuing ? previousPrompt : requestedInstruction || previousPrompt) || ''
    const supplementalInstruction = continuing ? requestedInstruction : ''
    const newChapterGoal = !continuing && Boolean(requestedInstruction)
    const goalCleared = !newChapterGoal && (activeDraft?.instruction_state?.chapterGoalCleared || (continuing && overrideGoal))
    const effectiveGoal = goalCleared ? '' : basePrompt
    const prompt = supplementalInstruction || effectiveGoal || defaultInstruction
    const requestDraft: Draft = activeDraft ? { ...activeDraft, prompt: basePrompt, localDirty: activeDraft.localDirty || basePrompt !== activeDraft.prompt } : {
      id: crypto.randomUUID(), sequence: activeWritingSequence ?? allocatedSequence + 1, prompt: basePrompt, content: '',
      prompt_request_ids: [], cloudRevision: 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true,
    }
    let nextInstructionState = requestDraft.instruction_state
    if (supplementalInstruction && nextInstructionState?.unfinishedContinuation) {
      nextInstructionState = finishContinuation(nextInstructionState)
    }
    if (newChapterGoal && nextInstructionState?.chapterGoalCleared) {
      nextInstructionState = { ...nextInstructionState, chapterGoalCleared: undefined }
    }
    if (overrideGoal && continuing) {
      nextInstructionState = { ...nextInstructionState, chapterGoalCleared: true, planRefreshPending: true }
    }
    if (!retryRound) installDraft(requestDraft)
    if (refill) {
      checkpointLocal()
      await syncCloudDraft()
      const synced = liveDraft.current
      if (!synced?.cloudRevision || synced.id !== requestDraft.id || pendingConflict.current) {
        generating.current = false
        setIsGenerating(false)
        setNotice(t('autoSaveFailed'))
        return
      }
      requestDraft.cloudRevision = synced.cloudRevision
      requestDraft.localDirty = synced.localDirty
    }
    const requestId = crypto.randomUUID()
    if (supplementalInstruction) {
      setContinuationTextByRequestId(current => ({ ...current, [requestId]: supplementalInstruction }))
    }
    let replaced = false
    const previousRequestId = requestDraft.prompt_request_ids[0]
    const appendedRequests = [...requestDraft.prompt_request_ids, requestId]
    const controller = new AbortController()
    const base = snapshotGenerationDraft(requestDraft)
    const throughEnd = supplementalInstruction || nextWritingReferences.length
      ? Boolean(supplementalInstruction) && (overrideGoal || (continueThroughEnd ?? requestsChapterRemainder(supplementalInstruction))) : undefined
    startBrowserGeneration(requestId, clicked)
    generation.begin(requestId, controller, { base, expected: base, startedAt: Date.now(), instructionState: nextInstructionState, throughEnd })
    checkpointLocal()
    notifyCredits('reserved')
    try {
      const candidate = await requestChapter({
        requestId, storyId, draftId: requestDraft.id, previousRequestId, instruction: prompt, refill,
        recovery: { revision: requestDraft.cloudRevision, throughEnd, baseState: base.instruction_state },
        isDefaultInstruction: !supplementalInstruction && !effectiveGoal,
        supplementalInstruction: supplementalInstruction || undefined,
        referenceIds: nextWritingReferences.map(item => item.id),
        refreshPlan: overrideGoal || undefined,
        legacyInstruction: basePrompt, promptRequestIds: requestDraft.prompt_request_ids, instructionState: nextInstructionState,
        length: lengthTier, sequence: requestDraft.sequence, continuation: resume ? requestDraft.content : undefined,
      }, controller.signal, text => {
        if (!generation.isReading(requestId) || !text.trim() || liveDraft.current?.id !== requestDraft.id) return
        const start = requestDraft.content.length
        const accepted = chapterTextWithinLimit(text, MAX_CHAPTER_LENGTH - start)
        if (accepted.trim()) {
          const content = appendChapterProse(requestDraft.content, accepted, requestDraft.sequence)
          const instructionState = recordContinuationOutput(nextInstructionState,
            { start: content.length - accepted.length, end: content.length },
            throughEnd === undefined ? undefined : { id: requestId, throughEnd })
          const next = { ...requestDraft, content, instruction_state: instructionState, prompt_request_ids: appendedRequests, localDirty: true }
          installDraft(next)
          generation.proseWritten(requestId, next)
        }
        if (accepted.length < text.length) {
          controller.abort()
          throw new ChapterGenerationError(chapterLengthLimit, 200)
        }
      }, stage => setGenerationStage(stage))
      let rawDraft = liveDraft.current
      if (rawDraft?.prompt_request_ids.includes(requestId) && generation.finish(requestId)) {
        if (rawDraft.instruction_state?.unfinishedContinuation) {
          rawDraft = { ...rawDraft, instruction_state: finishContinuation(rawDraft.instruction_state), localDirty: true }
          installDraft(rawDraft)
        }
        if (paused.current) return
        const echo = continuationEchoPatch(rawDraft.content, requestDraft.content.length, requestDraft.content)
        if (echo) {
          commitDraftPatch(getDraftSource()!, echo)
          setPatchUndo({ before: { content: rawDraft.content, prompt: rawDraft.prompt, instruction_state: rawDraft.instruction_state }, after: getDraftSource()!, echo })
        }
        const result = liveDraft.current
        if (result && result.content.startsWith(requestDraft.content) && result.content.length > requestDraft.content.length) {
          setPolish(polishPreview(getDraftSource(), candidate))
          const choice: DraftCandidate = {
            content: result.content.slice(requestDraft.content.length), prompt: result.prompt,
            instruction: requestedInstruction, prompt_request_ids: result.prompt_request_ids, instruction_state: result.instruction_state,
          }
          const choices = [...(retryRound?.choices ?? []), choice]
          setRound({ base: retryRound?.base ?? requestDraft, choices, index: choices.length - 1 })
          replaced = true
        }
        return
      }
      generation.fail(requestId, 'GENERATION_CONNECTION_INTERRUPTED', false, 'browser_disconnected')
    } catch (error) {
      if (!generation.isReading(requestId)) return
      const failure = error instanceof ChapterGenerationError ? error : null
      const cause = failure?.transport?.cause ?? error
      if (failure?.code === 'REFILL_TARGET_CHANGED' && refill) setRefillClosed(true)
      if (!paused.current && !(failure?.status === 409 && failure.code === 'REQUEST_ALREADY_RUNNING')) {
        reportClientError({
          source: 'chapter_generation',
          errorCode: failure?.code ?? 'GENERATION_CONNECTION_INTERRUPTED',
          requestId,
          storyId,
          httpStatus: failure?.status,
          message: cause instanceof Error ? cause.message : undefined,
          details: { ...failure?.transport?.timing, transportPhase: failure?.transport?.phase ?? null, hasProse: Boolean(liveDraft.current?.prompt_request_ids.includes(requestId)) },
        })
      }
      checkpointLocal()
      if (paused.current) {
        generation.fail(requestId, failure?.code === 'GENERATION_CANCELLED' ? 'GENERATION_CANCELLED' : 'GENERATION_STOPPED', false,
          failure?.receivedError ? 'browser_error' : 'browser_stopped')
      } else if (shouldTakeOverAfterDisconnect(failure)) {
        generation.reconnect(requestId, failure!.code, true)
      } else {
        generation.fail(requestId, failure?.code ?? 'GENERATION_CONNECTION_INTERRUPTED', Boolean(failure?.transport) || !failure?.status,
          failure?.receivedError ? 'browser_error' : failure?.transport || !failure?.status || failure.status === 200 ? 'browser_disconnected' : undefined)
      }
    } finally {
      // An interrupted alternate is rolled back below. Its direction hasn't been used.
      if ((!retryRound || replaced) && liveDraft.current?.prompt_request_ids.includes(requestId)) {
        setInstruction(current => current === instruction ? '' : current)
        setContinueThroughEnd(null)
        setNextWritingReferences([])
      }
      notifyCredits('settled')
      if (retryRound && !replaced && original && liveDraft.current?.prompt_request_ids.includes(requestId)) {
        installDraft({ ...original, localDirty: true })
        checkpointLocal()
      }
      generating.current = false
      setIsGenerating(false)
      setGenerationStage(null)
    }
  }, [advanced, chapterHeadings, continueThroughEnd, commitDraftPatch, draft, generation, getDraftSource, installDraft, instruction, isSaving, lengthTier, memoryUpdate?.status, nextWritingReferences, saveError, allocatedSequence, storyId, t, activeWritingSequence, checkpointLocal, refill, refillClosed, syncCloudDraft])

  const handleRegenerate = () => {
    if (!currentRound || !activeChoice || busy || draft?.syncChoiceRequired) return
    void handleGenerate(true, instruction.trim() || activeChoice.instruction, false, currentRound)
  }

  const undoContinuation = () => {
    if (!draft || !currentRound || !currentRound.base.content || busy || draft.syncChoiceRequired) return
    const { content, prompt, instruction_state, prompt_request_ids } = currentRound.base
    installDraft({ ...draft, content, prompt, instruction_state, prompt_request_ids, localDirty: true })
    setRound(null)
    checkpointLocal()
  }

  const switchCandidate = (index: number) => {
    const choice = currentRound?.choices[index]
    if (!choice || !draft || !currentRound || busy || draft.syncChoiceRequired) return
    installDraft({ ...draft, content: currentRound.base.content + choice.content, prompt: choice.prompt,
      instruction_state: choice.instruction_state, prompt_request_ids: choice.prompt_request_ids, localDirty: true })
    setRound({ ...currentRound, index })
  }

  const handleMultiStage = useCallback(async (resume?: Draft, overrideGoal = false) => {
    if (!generation.canGenerate() || generating.current || pendingConflict.current || reviewAndSaveInFlight.current || isSaving || saveError || chapterHeadings.length) return
    const clicked = performance.now()
    const marker = resume && stageProgress(resume.prompt, resume.instruction_state)
    if (resume && !marker) return
    if (allocatedSequence > 0 || (memoryUpdate && memoryUpdate.status !== 'complete')) return
    if (resume && resume.content.length >= MAX_CHAPTER_LENGTH) {
      setNotice(t(resume.content.length > MAX_CHAPTER_LENGTH ? 'draftOverLengthLimit' : 'chapterLengthLimit'))
      return
    }
    evaluationRequestId.current += 1
    setIsEvaluating(false)
    generating.current = true
    paused.current = false
    setIsGenerating(true)
    setGenerationStage(null)
    setNotice('')
    setSelectedId(null)
    const initialInput = instruction.trim()
    const isResumed = Boolean(resume)
    const replacingEmptyGoal = Boolean(resume && !resume.content.trim() && resume.prompt_request_ids.length === 0 && initialInput)
    const resumedSupplement = isResumed && !replacingEmptyGoal ? initialInput : ''
    const startStage = marker?.number ?? 1
    const initialRequestCount = resume?.prompt_request_ids.length ?? 0
    let workingDraft: Draft = resume ? {
      ...resume, prompt: replacingEmptyGoal ? initialInput : legacyPromptInstruction(resume.prompt) ?? '',
      instruction_state: { ...resume.instruction_state, stage: marker },
      localDirty: resume.localDirty || replacingEmptyGoal,
    } : {
      id: crypto.randomUUID(), sequence: 1, prompt: initialInput, content: '', prompt_request_ids: [],
      instruction_state: { stage: { number: 1, offset: 0 } },
      cloudRevision: 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true,
    }
    installDraft(workingDraft)
    let echo: DraftPatch | null = null
    const rememberEchoUndo = () => {
      const after = getDraftSource()
      if (!echo || !after || after.id !== workingDraft.id || after.content !== workingDraft.content) return
      const { start, expected } = echo
      const current = liveDraft.current ?? workingDraft
      const state = current.instruction_state
      const stage = state?.stage
      const before = after.content.slice(0, start) + expected + after.content.slice(start)
      setPatchUndo({ after, echo, before: {
        content: before, prompt: current.prompt,
        instruction_state: { ...state, stage: stage && start < stage.offset ? { ...stage, offset: stage.offset + expected.length } : stage },
      } })
    }
    let stage = startStage
    let offset = marker?.offset ?? 0
    if (offset > workingDraft.content.length) { setNotice(t('invalidStageDraft')); generating.current = false; setIsGenerating(false); return }
    let currentRequestId: string | undefined
    let stageTiming = transportTiming()
    let stageController: AbortController | undefined
    notifyCredits('reserved')
    try {
      for (; stage <= 3; stage = (stage + 1) as 1 | 2 | 3) {
        if (paused.current) throw new Error(t('stopped'))
        setCurrentStage(stage)
        setGenerationStage(null)
        const controller = new AbortController()
        stageController = controller
        const stagePartial = workingDraft.content.slice(offset)
        const stageBase = workingDraft.content
        const preStreamLength = stageBase.length
        const stageSupplement = isResumed && stage === startStage ? resumedSupplement : ''
        let stageInstructionState = stageSupplement && workingDraft.instruction_state?.unfinishedContinuation
          ? finishContinuation(workingDraft.instruction_state)
          : workingDraft.instruction_state
        if (stage === startStage && (replacingEmptyGoal || overrideGoal)) {
          stageInstructionState = {
            ...stageInstructionState,
            ...(replacingEmptyGoal ? { chapterGoalCleared: undefined } : { chapterGoalCleared: true, planRefreshPending: true }),
          }
        }
        const requestId = crypto.randomUUID()
        startBrowserGeneration(requestId, stage === startStage ? clicked : performance.now())
        stageTiming = transportTiming()
        currentRequestId = requestId
        const base = snapshotGenerationDraft(workingDraft)
        const throughEnd = stageSupplement || nextWritingReferences.length
          ? Boolean(stageSupplement) && (overrideGoal || (continueThroughEnd ?? (startStage >= 2 ? isChapterScopeStageRedirect(stageSupplement) : requestsChapterRemainder(stageSupplement)))) : undefined
        const nextStage = !advanced && stage < 3 ? stage === 1 ? 2 : 3 : undefined
        generation.begin(requestId, controller, { base, expected: base, startedAt: Date.now(), instructionState: stageInstructionState,
          throughEnd, stage: { next: nextStage } })
        checkpointLocal()
        if (stageSupplement) {
          setContinuationTextByRequestId(current => ({ ...current, [requestId]: stageSupplement }))
        }
        const response = await fetch('/api/generate/stage', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Generation-Request-Id': requestId, 'X-Request-Id': requestId }, signal: controller.signal,
          body: JSON.stringify({ requestId, storyId, draftId: workingDraft.id, stage,
            previousRequestId: workingDraft.prompt_request_ids[0],
            recovery: { revision: workingDraft.cloudRevision, throughEnd, next: nextStage, baseState: base.instruction_state },
            referenceIds: nextWritingReferences.map(item => item.id),
            instruction: workingDraft.prompt, length: lengthTier,
            ...(overrideGoal && stage === startStage ? { refreshPlan: true } : {}),
            ...(stageSupplement ? { supplementalInstruction: stageSupplement } : {}),
            promptRequestIds: workingDraft.prompt_request_ids, instructionState: stageInstructionState, context: workingDraft.content.slice(0, offset), partial: stagePartial }),
        }).catch((error: unknown) => {
          if (controller.signal.aborted) throw error
          throw generationTransportError(requestId, 'response_headers', error)
        })
        markBrowserGeneration(requestId, 'headers')
        await requireGenerationResponse(response)
        notifyCredits('reserved')
        const reader = response.body?.getReader()
        if (!reader) throw generationTransportError(requestId, 'stream_eof', undefined, response.status)
        const decoder = new TextDecoder()
        let buffer = ''
        let finished = false
        let stageOutput = ''
        const consumeLine = (line: string, atEnd = false) => {
          if (!generation.isReading(requestId) || !line.trim()) return
          let event: { type: 'delta' | 'stage' | 'finish' | 'error' | 'ping'; stage?: string; text?: string; code?: string; message?: string }
          try { event = JSON.parse(line) }
          catch (error) { throw generationTransportError(requestId, atEnd ? 'stream_eof' : 'stream_read', error, response.status) }
          if (event.type === 'ping') { stageTiming.ping(); return }
          if (event.type === 'stage') {
            stageTiming.ping()
            if (event.stage === 'planning' || event.stage === 'writing' || event.stage === 'polishing') {
              setGenerationStage(event.stage)
            }
            return
          }
          if (event.type === 'delta' && event.text) {
            let requests = workingDraft.prompt_request_ids
            stageOutput += event.text
            if (requests.at(-1) !== requestId) {
              if (!stageOutput.trim()) return
              markBrowserGeneration(requestId, 'prose')
              requests = [...requests, requestId]
            }
            const accepted = chapterTextWithinLimit(stageOutput, MAX_CHAPTER_LENGTH - preStreamLength)
            if (accepted && (requests === workingDraft.prompt_request_ids || accepted.trim())) {
              const nextContent = appendChapterProse(stageBase, accepted, workingDraft.sequence)
              const instructionState = recordContinuationOutput(stageInstructionState,
                { start: nextContent.length - accepted.length, end: nextContent.length },
                throughEnd === undefined ? undefined : { id: requestId, throughEnd })
              workingDraft = {
                ...workingDraft, content: nextContent,
                instruction_state: instructionState, prompt_request_ids: requests, localDirty: true,
              }
              installDraft(workingDraft)
              generation.proseWritten(requestId, workingDraft)
            }
            if (accepted.length < stageOutput.length) throw new ChapterGenerationError(chapterLengthLimit, 200, false, requestId)
          } else if (event.type === 'finish') finished = true
          else if (event.type === 'error') throw new ChapterGenerationError(event.code ?? event.message ?? 'GENERATION_INCOMPLETE', 200, true, requestId)
        }
        let idle = false
        try {
          while (!finished) {
            const { done, value } = await readWithIdleTimeout(
              () => reader.read(),
              CLIENT_STREAM_IDLE_MS,
              () => { idle = true; controller.abort() },
              controller.signal,
            ).catch((error: unknown) => {
              if (controller.signal.aborted && !idle) throw error
              throw generationTransportError(requestId, idle ? 'stream_idle' : 'stream_read', error, response.status)
            })
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() || ''
            for (const line of lines) {
              consumeLine(line)
              if (finished) break
            }
          }
          if (!finished) {
            buffer += decoder.decode()
            if (buffer.trim()) consumeLine(buffer, true)
          }
        } finally {
          void reader.cancel().catch(() => {})
          reader.releaseLock()
        }
        if (!finished) throw generationTransportError(requestId, 'stream_eof', undefined, response.status)
        if (!stageOutput.trim() || !workingDraft.prompt_request_ids.includes(requestId)) throw new ChapterGenerationError('GENERATION_NO_PROSE', 200, false, requestId)
        if (!generation.finish(requestId)) return
        currentRequestId = undefined
        if (workingDraft.instruction_state?.unfinishedContinuation) {
          workingDraft = { ...workingDraft, instruction_state: finishContinuation(workingDraft.instruction_state), localDirty: true }
          installDraft(workingDraft)
        }
        const stageEcho = continuationEchoPatch(workingDraft.content, preStreamLength, stagePartial)
        if (stageEcho) {
          echo = stageEcho
          commitDraftPatch(getDraftSource()!, stageEcho)
          workingDraft = liveDraft.current!
        }
        stageController = undefined
        if (advanced) break
        if (stage < 3) {
          if (workingDraft.content.length + 2 >= MAX_CHAPTER_LENGTH) throw new Error(t('chapterLengthLimit'))
          workingDraft = { ...workingDraft, content: workingDraft.content + '\n\n', instruction_state: { ...workingDraft.instruction_state, stage: { number: (stage + 1) as 2 | 3, offset: workingDraft.content.length + 2 } }, localDirty: true }
          offset = workingDraft.content.length
          installDraft(workingDraft)
          if (paused.current || nextChapterHeadings(workingDraft.content, workingDraft.sequence).length) {
            rememberEchoUndo()
            return
          }
        }
      }
      workingDraft = { ...workingDraft, instruction_state: { ...workingDraft.instruction_state, stage: undefined } }
      installDraft(workingDraft)
      rememberEchoUndo()
      setInstruction(current => current.trim() === initialInput ? '' : current)
    } catch (cause) {
      rememberEchoUndo()
      stageController?.abort()
      if (currentRequestId && !generation.isReading(currentRequestId)) return
      const failure = cause instanceof ChapterGenerationError ? cause : null
      const transportCause = failure?.transport?.cause ?? cause
      if (!paused.current && !(failure?.status === 409 && failure.code === 'REQUEST_ALREADY_RUNNING')) {
        reportClientError({
          source: 'stage_generation',
          errorCode: failure?.code ?? 'GENERATION_CONNECTION_INTERRUPTED',
          requestId: failure?.requestId ?? currentRequestId,
          storyId,
          httpStatus: failure?.status,
          message: transportCause instanceof Error ? transportCause.message : undefined,
          details: { ...stageTiming.snapshot(), transportPhase: failure?.transport?.phase ?? null, hasProse: Boolean(currentRequestId && workingDraft.prompt_request_ids.includes(currentRequestId)) },
        })
      }
      if (currentRequestId) {
        checkpointLocal()
        if (paused.current) {
          generation.fail(currentRequestId, failure?.code === 'GENERATION_CANCELLED' ? 'GENERATION_CANCELLED' : 'GENERATION_STOPPED', false,
            failure?.receivedError ? 'browser_error' : 'browser_stopped')
        } else if (shouldTakeOverAfterDisconnect(failure)) {
          generation.reconnect(currentRequestId, failure!.code, true)
        } else {
          generation.fail(currentRequestId, failure?.code ?? 'GENERATION_CONNECTION_INTERRUPTED', Boolean(failure?.transport) || !failure?.status,
            failure?.receivedError ? 'browser_error' : failure?.transport || !failure?.status || failure.status === 200 ? 'browser_disconnected' : undefined)
        }
      } else if (!paused.current) {
        setNotice(cause instanceof Error ? cause.message : t('generationInterrupted'))
      }
    } finally {
      if (liveDraft.current?.id === workingDraft.id && liveDraft.current.prompt_request_ids.length > initialRequestCount) {
        setInstruction(current => current.trim() === initialInput ? '' : current)
        setContinueThroughEnd(null)
        setNextWritingReferences([])
      }
      notifyCredits('settled')
      setCurrentStage(null)
      setGenerationStage(null)
      generating.current = false
      setIsGenerating(false)
    }
  }, [advanced, chapterHeadings, checkpointLocal, commitDraftPatch, continueThroughEnd, generation, getDraftSource, installDraft, instruction, isSaving, lengthTier, nextWritingReferences, saveError, allocatedSequence, memoryUpdate, storyId, t])

  const handleFetchSuggestions = useCallback(() => {
    if (fetchingSuggestions) return
    const tail = liveDraft.current?.content.trim().slice(-3000)
    if (tail || latestSequence === 0) {
      void fetchSuggestions(undefined, true, tail || '')
      return
    }
    const latest = segments.find(segment => segment.sequence === latestSequence)
    if (latest) { void fetchSuggestions(latest.id, true); return }
    void fetchChapterDirectory(`/api/stories/${storyId}/chapters`, { after: latestSequence - 1, limit: 1 })
      .then(chapters => { if (chapters[0]?.sequence === latestSequence) void fetchSuggestions(chapters[0].id, true) })
      .catch(() => setNotice(t('directoryLoadFailed')))
  }, [segments, fetchSuggestions, fetchingSuggestions, latestSequence, storyId, t])

  const handleEnhanceInstruction = useCallback(async () => {
    if (enhancingInstruction || !instruction.trim()) return
    setEnhancingInstruction(true)
    try {
      const draftTail = liveDraft.current?.content.trim().slice(-3000) || undefined
      const res = await fetch('/api/enhance-instruction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyId, instruction: instruction.trim(), draftTail }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error || 'ENHANCE_FAILED')
      }
      const { enhanced } = await res.json() as { enhanced: string }
      if (enhanced) setInstruction(enhanced)
    } catch {
      setNotice(t('enhanceFailed'))
    } finally {
      setEnhancingInstruction(false)
    }
  }, [enhancingInstruction, instruction, storyId, t])

  const resolutionAttempt = useRef<{ conflict: PendingConflict; draft: Draft; keepLocal: boolean; id: string }>()
  const handleResolveConflict = useCallback(async (keepLocal: boolean) => {
    if (!conflictDialog || conflictSaving || generating.current) return
    setConflictSaving(true)
    setConflictSaveError(false)
    const latest = liveDraft.current
    const local = !conflictDialog.restoreFromArchive && latest?.id === conflictDialog.pendingLocal.id
      ? latest : conflictDialog.pendingLocal
    const previous = resolutionAttempt.current
    const operationId = previous?.conflict === conflictDialog && previous.draft === local &&
      previous.keepLocal === keepLocal ? previous.id : crypto.randomUUID()
    resolutionAttempt.current = { conflict: conflictDialog, draft: local, keepLocal, id: operationId }
    try {
      const result = await resolveDraftConflict(storyId, conflictDialog.server.id, conflictDialog.server.revision,
        operationId, local, keepLocal ? local.cleanupPending ? 'clear' : 'local' : 'cloud', refill)
      if (result.success) {
        const next = result.draft ? cloudAsDraft(result.draft) : null
        if (next && (!keepLocal || conflictDialog.restoreFromArchive)) invalidateDraftReview()
        updateLiveDraft(next)
        setDraft(next)
        if (next && (!keepLocal || conflictDialog.restoreFromArchive)) setSelectedId(null)
        setConflictDialog(null)
        resolutionAttempt.current = undefined
        setCloudSaveFailed(false)
        setNotice(t('draftConflictArchived'))
        checkpointLocal()
      } else if (result.draft) {
        setConflictDialog({
          local: conflictLocalInfo(local), server: result.draft, pendingLocal: local,
          restoreFromArchive: conflictDialog.restoreFromArchive,
        })
      } else {
        if (!conflictDialog.restoreFromArchive) installDraft({ ...local, syncChoiceRequired: true })
        setConflictDialog(null)
        setNotice(t('cloudDraftMissing'))
        checkpointLocal()
      }
    } catch {
      setConflictSaveError(true)
      checkpointLocal()
    } finally {
      setConflictSaving(false)
    }
  }, [checkpointLocal, conflictDialog, conflictSaving, installDraft, invalidateDraftReview, setConflictDialog, storyId, t, updateLiveDraft, refill])

  const resaveCloudDraft = async () => {
    const current = liveDraft.current || draft
    if (!current) return
    try {
      const cloud = await getCloudDraft(storyId, refill)
      if (cloud) {
        if (current.cleanupPending && sameDraftContent(current, cloud)) {
          if (!await deleteCloudDraft(storyId, cloud.id, cloud.revision, refill)) throw new Error('cloud draft changed')
          setDraft(null); updateLiveDraft(null); setNotice('')
          try { checkpoints.write(null) } catch { /* Keep saved chapter. */ }
        } else {
          setConflictDialog({ local: conflictLocalInfo(current), server: cloud,
            pendingLocal: current })
        }
        return
      }
      if (current.cleanupPending) {
        setDraft(null); updateLiveDraft(null); setNotice('')
        try { checkpoints.write(null) } catch { /* Keep saved chapter. */ }
        return
      }
      const result = await saveDraftToCloud(storyId, { ...current, cloudRevision: 0 }, refill)
      if (result.success) {
        const latest = liveDraft.current
        if (latest?.id === current.id) {
          installDraft({ ...applyCloudSave(latest, current, result.revision)!, syncChoiceRequired: false })
          setCloudSaveFailed(false)
          setNotice('')
        }
      } else if (result.conflict && result.serverDraft) {
        setConflictDialog({ local: conflictLocalInfo(current), server: result.serverDraft,
          pendingLocal: current })
      } else setNotice(t('autoSaveFailed'))
    } catch { setNotice(t('autoSaveFailed')) }
  }

  const restoreConflictVersion = async (version: CloudDraft) => {
    const current = liveDraft.current
    if (version.sequence !== targetChapterSequence || refillClosed || current?.localDirty || current?.syncChoiceRequired ||
      generating.current || committingDraft.current || pendingConflict.current) return false
    const baseVersion = draftVersion.current
    const cloud = await getCloudDraft(storyId, refill)
    if (draftVersion.current !== baseVersion || generating.current || committingDraft.current || pendingConflict.current) return false
    const candidate = { ...cloudAsDraft(version), localDirty: true, deviceId: deviceId.current, cloudRevision: 0 }
    if (cloud) {
      if (cloud.sequence !== version.sequence) return false
      setConflictDialog({ local: conflictLocalInfo(candidate), server: cloud, pendingLocal: candidate, restoreFromArchive: true })
    } else {
      if (current) return false
      invalidateDraftReview()
      installDraft(candidate)
      checkpointLocal()
      setSelectedId(null)
    }
    setConflictHistoryOpen(false)
    return true
  }

  const handleGachaMode = useCallback(async () => {
    if (!generation.canGenerate() || gachaStartInFlight.current || gachaMode || generating.current || isSaving || saveError || draft || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed') return
    gachaStartInFlight.current = true
    setGachaStarting(true)
    const requestIds = pendingGachaStart.current || { batchId: crypto.randomUUID(), requests: { psychology: crypto.randomUUID(), action: crypto.randomUUID(), plot: crypto.randomUUID() } }
    pendingGachaStart.current = requestIds
    const requestPrompt = instruction.trim() || (advanced ? '' : t('defaultPrompt'))
    try {
      const response = await fetch('/api/gacha/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storyId, ...requestIds, onDemand: true }) })
      if (!response.ok) {
        const info = await readApiError(response, 'RESERVATION_FAILED')
        if (response.status === 409) generation.check()
        if (response.status === 402 || response.status === 400 || response.status === 409) pendingGachaStart.current = null
        const ref = info.requestId ? t('requestRef', { id: info.requestId }) : ''
        const message = response.status === 401 ? t('gachaLoginExpired')
          : response.status === 402 ? t('insufficientGacha')
          : info.code === 'INVITE_REQUIRED' ? t('gachaInviteRequired')
          : info.code === 'TERMS_ACCEPTANCE_REQUIRED' || response.status === 403 ? t('gachaTermsRequired')
          : info.code === 'GENERATION_IN_PROGRESS' ? t('gachaInProgress')
          : info.code === 'AI_NOT_CONFIGURED' ? t('gachaNotConfigured')
          : t('gachaReserveFailed')
        setNotice(`${message}${ref}`)
        reportClientError({ source: 'gacha_start', errorCode: info.code, requestId: info.requestId, storyId, httpStatus: info.status })
        return
      }
      const reservation = await response.json() as GachaReservation
      pendingGachaStart.current = null
      notifyCredits('reserved')
      setGachaPrompt(requestPrompt); setGachaReservation({ ...reservation, isDefaultInstruction: !instruction.trim() }); setGachaMode(true)
    } catch (cause) {
      setNotice(t('gachaReserveFailed'))
      reportClientError({ source: 'gacha_start', errorCode: 'GACHA_NETWORK_FAILED', storyId, message: cause instanceof Error ? cause.message : undefined })
    }
    finally { gachaStartInFlight.current = false; setGachaStarting(false) }
  }, [advanced, draft, gachaMode, generation, instruction, isSaving, memoryUpdate?.status, saveError, storyId, t])

  const closeGacha = useCallback((batchId: string) => {
    setGachaMode(false)
    setGachaReservation(null)
    watchBatchCredits(batchId)
    // A sibling may still be reserved when the panel closes and aborts its request.
    void fetch(`/api/gacha/${batchId}/cancel`, { method: 'POST' }).then(response => {
      if (!response.ok) setNotice(t('refundPending'))
    }).catch(() => setNotice(t('cancelGachaPending')))
  }, [t])

  const acceptGachaResult = useCallback(async (content: string, requestId: string) => {
    if (!content.trim() || !gachaReservation) return
    closeGacha(gachaReservation.batchId)
    setSelectedId(null)
    const sequence = allocatedSequence + 1
    const newDraft: Draft = { id: gachaReservation.batchId, sequence, prompt: gachaReservation.isDefaultInstruction ? '' : gachaPrompt, content, prompt_request_ids: [requestId], cloudRevision: 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true }
    installDraft(newDraft)
  }, [closeGacha, gachaPrompt, gachaReservation, allocatedSequence, installDraft])



  useEffect(() => {
    if (draftReady && !generationBlocked && !generationStatus.notice && !draft && (initAutoStart || initMultiStage) && allocatedSequence === 0 && !autoStarted.current) {
      autoStarted.current = true
      if (initQuickStart || advanced) void handleGenerate()
      else void handleMultiStage()
    }
  }, [advanced, initQuickStart, draftReady, draft, generationBlocked, generationStatus.notice, initAutoStart, initMultiStage, allocatedSequence, handleGenerate, handleMultiStage])

  const busy = isGenerating || isSaving || isSplitting
  const nextSequence = activeWritingSequence ?? allocatedSequence + 1
  const selectedIndex = segments.findIndex(segment => segment.id === selectedId)
  const selectedChapter = segments[selectedIndex]
  useEffect(() => {
    if (selectedId || !draft?.id) return
    const url = new URL(window.location.href)
    if (url.searchParams.get('view') !== 'chapter') return
    url.searchParams.delete('chapter')
    url.searchParams.delete('view')
    window.history.replaceState(null, '', url)
  }, [selectedId, draft?.id])
  useEffect(() => {
    if (!selectedChapter || selectedChapter.content) return
    let active = true
    setChapterLoadError(false)
    fetchChapterBatch(`/api/stories/${storyId}/chapters`, selectedChapter.sequence - 1, 1)
      .then(chapters => {
        if (!active || chapters[0]?.id !== selectedChapter.id) throw new Error('CHAPTERS_UNAVAILABLE')
        setSegments(previous => previous.map(segment => segment.id === selectedChapter.id ? { ...segment, ...chapters[0], title: chapters[0].title || undefined } : segment))
      }).catch((cause) => {
        if (active) {
          setChapterLoadError(true)
          reportClientError({ source: 'chapter_load', errorCode: 'CHAPTERS_UNAVAILABLE', storyId, message: cause instanceof Error ? cause.message : undefined, details: { sequence: selectedChapter.sequence } })
        }
      })
    return () => { active = false }
  }, [selectedChapter, storyId, chapterRetryNonce])
  const prefetchedChapterIds = useRef(new Set<string>())
  useEffect(() => {
    if (!selectedChapter?.content || isGenerating || refill) return
    const candidates = [
      segments.find(segment => segment.sequence === selectedChapter.sequence + 1),
      segments.find(segment => segment.sequence === selectedChapter.sequence - 1),
    ].filter((segment): segment is Segment =>
      Boolean(segment && !segment.content && !prefetchedChapterIds.current.has(segment.id))
    )
    if (!candidates.length) return
    let active = true
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const candidate of candidates) {
          if (!active) return
          prefetchedChapterIds.current.add(candidate.id)
          try {
            const chapters = await fetchChapterBatch(`/api/stories/${storyId}/chapters`, candidate.sequence - 1, 1)
            if (!active) return
            const loaded = chapters[0]
            if (loaded?.id === candidate.id && loaded.content) {
              setSegments(previous => previous.map(segment =>
                segment.id === candidate.id && !segment.content
                  ? { ...segment, ...loaded, title: loaded.title || undefined }
                  : segment
              ))
            }
          } catch {
            // Speculative prefetch failure is silent.
          }
        }
      })()
    }, 300)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [selectedChapter, segments, isGenerating, refill, storyId])
  const isLatestChapter = !selectedChapter || selectedChapter.sequence === latestSequence
  const visibleText = selectedChapter?.content || draftText
  const currentEvalResult = evaluatedContent === (selectedChapter ? visibleText.trim() : visibleText) && evaluatedSourceId === (selectedChapter?.id || draft?.id || null) ? evalResult : null
  const visibleSourceId = selectedChapter?.id || draft?.id || null
  const visibleRevision = useRef({ id: visibleSourceId, content: visibleText })
  visibleRevision.current = { id: visibleSourceId, content: visibleText }
  const activeCriticHistory = visibleSourceId ? criticHistories[visibleSourceId] : undefined
  const currentParagraphVersions = useMemo(() => activeCriticHistory ? paragraphVersionsFor(activeCriticHistory, visibleText) : {}, [activeCriticHistory, visibleText])
  useEffect(() => {
    if (!visibleSourceId) return
    const history = readCriticHistory(visibleSourceId)
    setCriticHistories(current => ({ ...current, [visibleSourceId]: history }))
  }, [readCriticHistory, reviewPreferencesVersion, visibleSourceId])
  const priorDraftContent = draft ? segments.find(segment => segment.sequence === draft.sequence - 1)?.content : undefined
  const ruleSuggestions = useMemo(() => {
    const byParagraph = new Map<number, ProseMatch[]>()
    if (!draftText || selectedChapter || busy) return byParagraph
    for (const suggestion of filterProse(draftText, locale as ProseLocale, priorDraftContent).matches) {
      const list = byParagraph.get(suggestion.paragraph) || []
      list.push(suggestion)
      byParagraph.set(suggestion.paragraph, list)
    }
    return byParagraph
  }, [busy, draftText, locale, priorDraftContent, selectedChapter])
  const paragraphCommentsList = useMemo(() => currentEvalResult?.paragraphComments || [], [currentEvalResult?.paragraphComments])
  const commentsByParagraph = useMemo(() => {
    const map = new Map<number, ParagraphComment[]>()
    for (const comment of paragraphCommentsList) {
      const list = map.get(comment.paragraph) || []
      list.push(comment)
      map.set(comment.paragraph, list)
    }
    return map
  }, [paragraphCommentsList])

  const openParagraphEditor = (number: number, comment?: ParagraphComment) => {
    if (!visibleSourceId) return
    if (paragraphEditor?.id !== visibleSourceId || paragraphEditor.number !== number) setParagraphInstruction('')
    setParagraphEditor({ id: visibleSourceId, number, comment })
    setSuggestionError('')
  }

  const getParagraphTarget = (number: number): ParagraphTarget | null => {
    if (selectedChapter?.content) return { ...selectedChapter, number }
    const source = getDraftSource()
    const current = liveDraft.current
    if (selectedChapter || !source || !current || source.content !== visibleText) return null
    return { id: source.id, content: source.content, sequence: current.sequence, number, draft: source, draftContext: draftInstructionContext(current) }
  }

  const paragraphTargetIsCurrent = (target: ParagraphTarget) => visibleRevision.current.id === target.id &&
    visibleRevision.current.content === target.content && (!target.draft || draftVersion.current === target.draft.version)

  const paragraphError = (error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    switch (code) {
      case 'TARGET_NOT_UNIQUE': return t('refineTargetMissing')
      case 'PATCH_TOO_LARGE': return t('refineTooLarge')
      case 'STALE_DRAFT_PATCH': case 'OVERLAPPING_DRAFT_PATCH': case 'DRAFT_PATCH_STAGE_BOUNDARY': return t('draftPatchRelocate')
      case 'SOURCE_CHANGED': return t('sourceChanged')
      case 'RATE_LIMITED': case 'AI_CONCURRENCY_LIMITED': return t('refineRateLimited')
      case 'SERVER_BUSY': case 'RATE_LIMIT_UNAVAILABLE': return t('refineServerBusy')
      case 'NO_CHANGE': return t('refineNoChange')
      case 'REVIEW_TIMEOUT': return t('evaluateTimeout')
      case 'REVIEW_INCOMPLETE': return t('suggestionReviewIncomplete')
      case 'REVIEW_REQUIRED': return t('reviewRequired')
      case 'CONTINUITY_CONTEXT_PENDING': return t('contextPending')
      case 'MEMORY_UPDATE_IN_PROGRESS': return t('suggestionMemoryBusy')
      case 'VERSION_ARCHIVE_UNAVAILABLE': return t('versionArchiveUnavailable')
      case 'SAVE_PERMISSION_DENIED': return t('savePermissionDenied')
      case 'INVALID_SEGMENT': return t('invalidSegment')
      case 'SAVE_WRITE_FAILED': return t('suggestionSaveFailed')
      default: return tCritic('applyFailed')
    }
  }

  const runParagraphOperation = async (target: ParagraphTarget | null,
    work: (signal: AbortSignal, checkActive: () => void) => Promise<void>, inline = false) => {
    if (!target || refinementController.current || busy || rewriteBusy || isEvaluating || reviewAndSaveInFlight.current || conflictDialog) {
      const message = t(!target ? 'sourceChanged' : 'suggestionInProgress')
      if (inline) throw new Error(message)
      setSuggestionError(message)
      return
    }
    const controller = new AbortController()
    const epoch = evaluationRequestId.current
    refinementController.current = controller
    const checkActive = () => {
      controller.signal.throwIfAborted()
      if (epoch !== evaluationRequestId.current || !paragraphTargetIsCurrent(target)) throw new Error('SOURCE_CHANGED')
    }
    setSuggestionStatus('')
    setSuggestionError('')
    setIsRefining(true)
    setParagraphPending(true)
    try {
      checkActive()
      await work(controller.signal, checkActive)
    } catch (error) {
      if (visibleRevision.current.id !== target.id) return
      const message = controller.signal.aborted ? t('refineCancelled') : paragraphError(error)
      setSuggestionStatus('')
      if (inline) throw new Error(message)
      setSuggestionError(message)
    } finally {
      refinementController.current = null
      setParagraphPending(false)
      setIsRefining(false)
    }
  }

  const requestParagraphReview = async (target: ParagraphTarget, signal: AbortSignal, replacement?: string, prompt?: string, trace?: string) => {
    const response = await fetch('/api/evaluate', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(trace && { 'X-Revision-Trace': trace }) },
      signal: AbortSignal.any([signal, AbortSignal.timeout(140000)]),
      body: JSON.stringify({ purpose: 'paragraph', text: target.content, storyId, sequence: target.sequence, locale,
        ...(target.draft ? { ...target.draftContext, refill } : { replacementSegmentId: target.id }),
        paragraph: { number: target.number, replacement, revisionInstruction: prompt || undefined },
      }),
    }).catch(() => null)
    const data = await response?.json().catch(() => null) as (ParagraphReview & { error?: string }) | null
    if (!signal.aborted && syncReviewPreferencesVersion(data?.reviewPreferencesVersion)) throw new Error('REVIEW_INCOMPLETE')
    if (!response?.ok || data?.rubricVersion !== CRITIC_RUBRIC_VERSION || !data.before || (replacement !== undefined && !data.after)) {
      throw new Error(data?.error ?? 'REVIEW_INCOMPLETE')
    }
    if (signal.aborted || (data.reviewPreferencesVersion ?? 0) !== reviewPreferencesVersionRef.current) throw new Error('REVIEW_INCOMPLETE')
    return data
  }

  const scoreParagraph = (number: number) => {
    const target = getParagraphTarget(number)
    return runParagraphOperation(target, async (signal, checkActive) => {
      const result = await requestParagraphReview(target!, signal)
      checkActive()
      setParagraphAssessment({ target: target!, assessment: result.before })
      if (!result.before.scorePending) updateCriticHistory(target!.id, history => recordParagraphVersion(history, target!.content, number, result.before.score))
    })
  }

  const applyParagraphRevision = async (candidate: ParagraphCandidate, signal: AbortSignal, checkActive: () => void) => {
    const { target, content, patch } = candidate
    let written = content
    const revision = candidate.revisionId && candidate.instruction ? { id: candidate.revisionId, text: candidate.instruction } : undefined
    const span = refineParagraphSpan(target.content, target.number)
    if (!span) throw new Error('SOURCE_CHANGED')
    let fullReview: EvalResult | undefined
    const epoch = evaluationRequestId.current
    checkActive()
    if (target.draft) {
      written = commitDraftPatch(target.draft, patch, true, revision && {
        ...revision, range: { start: span.start, end: span.start + candidate.replacement.length },
      })
    } else {
      setSuggestionStatus(t('suggestionCheckingDraft'))
      const quote = candidate.comment?.quote ?? normalizeProseNewlines(candidate.before).slice(0, 240)
      const response = await requestChapterReview(JSON.stringify({ storyId, locale, sequence: target.sequence,
        requirementConfirmation: requirementSupplements.current.get(target.id),
        replacementSegmentId: target.id, text: content, revisionId: revision?.id,
        revisionSuggestion: { paragraph: target.number, quote, issue: tCritic('paragraphEdit'),
          suggestion: candidate.instruction.slice(0, 2000) || tCritic('restoreBest'),
          revisionInstruction: candidate.instruction || undefined },
      }), signal)
      checkActive()
      if (!response) { setSuggestionStatus(''); return }
      if ('error' in response) throw new Error(response.error)
      const reviewed = response.result
      if (reviewed.reviewStatus !== 'complete') throw new Error('REVIEW_INCOMPLETE')
      if (syncReviewPreferencesVersion(reviewed.reviewPreferencesVersion) ||
          (reviewed.reviewPreferencesVersion ?? 0) !== reviewPreferencesVersionRef.current) throw new Error('REVIEW_INCOMPLETE')
      if (reviewed.errorCode || reviewed.requirementConflict || reviewed.requirementFindings?.some(row => row.status === 'unverified')) {
        throw new Error('REVIEW_INCOMPLETE')
      }
      const result = await tryReplaceSavedSegment(storyId, target.id, target.content, content, {
        paragraph: target.number, quote, reviewed: true,
      }, undefined, revision)
      if (!result.ok) throw new Error(result.error)
      written = result.segment.content
      fullReview = reviewed
      setSegments(previous => previous.map(segment => segment.id === target.id ? { ...segment, content: written, review_status: result.segment.review_status } : segment))
      setIsPublic(false)
      setMemoryUpdate({ sequence: latestSequence, status: 'pending', rebuilding: memoryRevision > 0 })
    }
    updateCriticHistory(target.id, history => {
      const updated = candidate.assessment?.scorePending ? history : recordParagraphVersion(history, target.content, target.number, candidate.beforeScore, { content: written, score: candidate.score })
      return fullReview ? recordChapterReview(updated, written, fullReview) : updated
    })
    // Once a saved write has started, keep the chapter list in sync even when the reader navigates away.
    if (!target.draft && epoch !== evaluationRequestId.current) return
    const updatedTarget = { ...target, content: written, draft: target.draft ? getDraftSource() ?? undefined : undefined }
    setParagraphEditor(current => current?.id === target.id && current.number === target.number
      ? { ...current, comment: fullReview?.paragraphComments?.find(comment => comment.paragraph === target.number) } : current)
    removeParkedRevision(candidate.parkedId)
    setParagraphCandidate({ ...candidate, target: updatedTarget, applied: true })
    setParagraphAssessment(candidate.assessment ? { target: updatedTarget, assessment: candidate.assessment } : null)
    setSuggestionStatus(target.draft ? t('suggestionApplied') : t('suggestionSaved'))
    if (!target.draft && candidate.comment && !fullReview) void runEvaluation(written, { id: target.id, sequence: target.sequence })
    if (fullReview) {
      setEvalResult(fullReview)
      setEvaluatedContent(written.trim())
      setEvaluatedSourceId(target.id)
    }
  }

  const refineParagraph = async (number: number, instruction: string, comment?: ParagraphComment, inline = false) => {
    const target = getParagraphTarget(number)
    await runParagraphOperation(target, async (signal, checkActive) => {
      if (!target) return
      const span = refineParagraphSpan(target.content, number)
      if (!span) throw new Error('TARGET_NOT_UNIQUE')
      const before = target.content.slice(span.start, span.end)
      if (comment && !normalizeProseNewlines(before).includes(normalizeProseNewlines(comment.quote))) throw new Error('SOURCE_CHANGED')
      const matchedAssessment = paragraphAssessment?.target.number === number && paragraphTargetIsCurrent(paragraphAssessment.target) ? paragraphAssessment.assessment : null
      const trace = crypto.randomUUID()
      const response = await fetch('/api/refine', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Revision-Trace': trace },
        signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
        body: JSON.stringify({ scope: 'passage', originalText: target.content, paragraph: number, locale, premise: livePremise,
          storyId, sequence: target.sequence, ...(target.draft ? { ...target.draftContext, refill } : { replacementSegmentId: target.id }),
          revisionInstruction: instruction,
          feedback: comment ? paragraphRefinementFeedback(comment) : matchedAssessment?.feedback || tCritic('paragraphEdit'),
        }),
      })
      const fix = await response.json().catch(() => null) as (RefinePatch & { error?: string }) | null
      checkActive()
      if (!response.ok || typeof fix?.old !== 'string' || typeof fix.replacement !== 'string') {
        throw new Error(fix?.error || (response.status === 429 ? 'RATE_LIMITED' : 'REFINE_INCOMPLETE'))
      }
      const located = resolveRefinePatch(target.content, fix, number)
      if (located?.start == null || located.end == null) throw new Error('TARGET_NOT_UNIQUE')
      const replacement = target.content.slice(span.start, located.start) + located.replacement + target.content.slice(located.end, span.end)
      const patched = paragraphReplacement(target.content, number, replacement)
      if (!patched) throw new Error('INVALID_SUGGESTION_PATCH')
      const revisionId = instruction ? crypto.randomUUID() : undefined
      const parkedId = storeCandidate({ selection: wholeChapterSelection(), wholeChapter: true,
        replacement: patched.content, trace, instruction, revisionId, reviewRepair: !instruction })
      const candidate: ParagraphCandidate = { trace, target, content: patched.content, before, replacement, instruction, revisionId, comment,
        beforeScore: 0, score: 0, reviewPending: true, parkedId,
        patch: { ruleId: 'model-paragraph-revision', start: located.start, end: located.end, expected: located.old, replacement: located.replacement },
      }
      openParagraphEditor(number, comment)
      setParagraphCandidate(candidate)
      await recheckParagraph(candidate, signal, checkActive)
    }, inline)
  }

  const recheckParagraph = async (candidate: ParagraphCandidate, signal: AbortSignal, checkActive: () => void) => {
    const { target, replacement, instruction } = candidate
    const review = await requestParagraphReview(target, signal, replacement, instruction, candidate.trace)
    checkActive()
    if (!review.before.scorePending) updateCriticHistory(target.id, history => recordParagraphVersion(history, target.content, target.number, review.before.score))
    setParagraphAssessment({ target, assessment: review.before })
    setParagraphCandidate({ ...candidate, reviewPending: false,
      beforeScore: review.before.score, score: review.after!.score, detail: review.comparison,
      introducedBlocking: review.introducedBlocking, instructionMissed: review.instructionMet === false, assessment: review.after,
      requirementFindings: review.after?.requirementFindings })
  }

  const previewBestParagraph = (number: number) => {
    const target = getParagraphTarget(number)
    const versions = currentParagraphVersions[number]
    if (!target || !versions) return
    const replacement = versions.best.text
    const patched = paragraphReplacement(target.content, number, replacement)
    if (!patched) return
    setSuggestionError('')
    setParagraphCandidate({ target, before: patched.before, replacement, score: versions.best.score,
      beforeScore: versions.current.score, detail: tCritic('historicalScore'), instruction: '', content: patched.content,
      patch: { ruleId: 'restore-paragraph-version', ...patched.span, expected: patched.before, replacement },
    })
  }

  const batchApplyAllSuggestions = (onlyImportant: boolean) => {
    const issues = currentEvalResult?.paragraphComments?.filter(item => !onlyImportant || item.severity !== 'minor')
      .map(comment => ({ paragraph: comment.paragraph, evidence: comment.quote, feedback: paragraphRefinementFeedback(comment) }))
    if (issues?.length) void repairReviewIssue(issues)
  }

  const chapterBest = activeCriticHistory?.chapter
  const canPreviewBestChapter = !!chapterBest && (selectedChapter ? chapterBest.content.trim() !== visibleText.trim() : chapterBest.content !== visibleText)
  const activeChapterCandidate = chapterCandidate && !selectedChapter && chapterCandidate.source.id === draft?.id &&
    chapterCandidate.source.content === draftText && chapterCandidate.source.version === draftVersion.current ? chapterCandidate : null

  const previewBestChapter = () => {
    if (!chapterBest || !canPreviewBestChapter || rewriteBusy || refinementController.current || conflictDialog) return
    setRefineMessage('')
    setRefineFailed(false)
    if (selectedChapter?.content) {
      const selection = { text: visibleText, source: visibleText, span: { start: 0, end: visibleText.length }, segmentId: selectedChapter.id,
        draftId: null, draftVersion: 0, x: 0, y: 0 }
      void reviewRewrite({ selection, replacement: chapterBest.content, instruction: '', wholeChapter: true, historicalScore: chapterBest.score })
      setIsCriticOpen(false)
      return
    }
    const source = getDraftSource()
    if (source) setChapterCandidate({ source, ...chapterBest, beforeScore: currentEvalResult?.reviewStatus === 'complete' ? currentEvalResult.final_score : undefined })
  }

  const applyChapterCandidate = () => {
    if (!activeChapterCandidate || busy || isRefining || isEvaluating || rewriteBusy || reviewAndSaveInFlight.current || conflictDialog) return
    const { source, content, review, prompt } = activeChapterCandidate
    try {
      const current = liveDraft.current
      if (!current || draftVersion.current !== source.version || current.id !== source.id || current.content !== source.content) throw new Error('SOURCE_CHANGED')
      const currentStage = stageProgress(current.prompt, current.instruction_state)
      const restoredStage = prompt ? stageProgress(prompt) : undefined
      if (!review && currentStage && restoredStage?.number === currentStage.number && restoredStage.offset <= content.length) {
        invalidateDraftReview()
        installDraft({ ...current, content, instruction_state: { ...current.instruction_state, stage: restoredStage }, localDirty: true })
        setPatchUndo({ before: { content: current.content, prompt: current.prompt, instruction_state: current.instruction_state }, after: getDraftSource()! })
      } else {
        commitDraftPatch(source, { ruleId: 'adopt-chapter-version', start: 0, end: source.content.length, expected: source.content, replacement: content })
      }
      if (review) {
        if (review.saveReviewReady === true) saveReviewedVersion.current = draftVersion.current
        setEvalResult(review)
        setEvaluatedSourceId(source.id)
        setEvaluatedContent(content)
        updateCriticHistory(source.id, history => recordChapterReview(history, content, review, liveDraft.current?.prompt))
      }
      setRefineMessage(tCritic('comparisonApplied'))
      setRefineFailed(false)
      setChapterCandidate(null)
    } catch (error) {
      setRefineFailed(true)
      setRefineMessage(paragraphError(error))
    }
  }

  const proseParagraphs = useMemo(() => proseMarkdownParagraphs(visibleText), [visibleText])
  const paragraphSpans = useMemo(() => proseParagraphSpans(visibleText), [visibleText])
  const smoothingActive = isGenerating && !selectedChapter && !editingDraft
  const renderedVisibleText = useSmoothedStream(visibleText, smoothingActive)
  const renderedParagraphs = useMemo(
    () => renderedVisibleText === visibleText ? proseParagraphs : proseMarkdownParagraphs(renderedVisibleText),
    [proseParagraphs, renderedVisibleText, visibleText],
  )
  const memoryReady = !refillClosed && (!memoryUpdate || memoryUpdate.status === 'complete')
  const hasDraftProse = !!draftText.trim()
  const writingContinuation = hasDraftProse && !draftStage
  const targetLength = generationTarget(instruction, draftText.length, locale, lengthTier)
  const writingActionLabel = (() => {
    if (isSaving) return t('saving')
    if (saveError) return t(retryNeedsReview ? 'reviewAndSave' : 'retrySave')
    if (memoryUpdate?.status === 'pending') return t(memoryStuck ? 'memoryStuck' : 'memoryUpdating')
    if (memoryUpdate?.status === 'failed') return t('memoryUpdateFailed')
    if (refill && !draftText.trim()) return t('refillAiDraft', { chapter: refill.sequence })
    if (!draft) return chapterCount ? t('createChapter', { sequence: nextSequence.toLocaleString(locale) }) : t(isImmersive ? 'startShort' : 'startFirst')
    if (draftStage) return t(advanced ? 'continueChapter' : 'resumeStage')
    return hasDraftProse ? t('continueNumberedChapter', { sequence: draft.sequence.toLocaleString(locale) }) : t('retryChapterAction')
  })()
  const draftCanSplit = !refill && !!draft && !selectedChapter && !draft.syncChoiceRequired && !draft.cleanupPending &&
    draft.sequence === nextSequence && draft.sequence < 1000000 && memoryReady

  const openDraftPatch = (patch: DraftPatch, source = getDraftSource()) => {
    if (!source) return
    setPatchError('')
    setPatchPreview({ patch, source })
  }

  const openCommentPatch = (comment: ParagraphComment) => {
    const source = getDraftSource()
    if (!source || source.content !== evaluatedContent) {
      setPatchError(t('draftPatchRelocate'))
      return
    }
    const located = resolveRefinePatch(source.content, { old: comment.quote, replacement: '' }, comment.paragraph)
    if (located?.start == null || located.end == null) {
      setPatchError(t('draftPatchRelocate'))
      return
    }
    openDraftPatch({ ruleId: 'author-comment-replacement', start: located.start, end: located.end, expected: located.old, replacement: located.old }, source)
  }

  const confirmDraftPatch = () => {
    if (!patchPreview || busy || isRefining || conflictDialog) return
    try {
      commitDraftPatch(patchPreview.source, patchPreview.patch)
      setPatchPreview(null)
      setPatchError('')
      setSuggestionStatus(t('draftPatchApplied'))
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      setPatchError(code === 'NO_CHANGE' ? t('refineNoChange') : code === 'INVALID_DRAFT_PATCH' ? t('rewriteTooLong') : t('draftPatchRelocate'))
    }
  }

  const undoDraftPatch = () => {
    const current = getDraftSource()
    if (busy || isRefining || conflictDialog) return
    if (!patchUndo || !current || !liveDraft.current || current.id !== patchUndo.after.id ||
      current.version !== patchUndo.after.version || current.content !== patchUndo.after.content) {
      setPatchError(t('draftPatchRelocate'))
      return
    }
    invalidateDraftReview()
    installDraft({ ...liveDraft.current, ...patchUndo.before, localDirty: true })
    setPatchUndo(null)
    setPatchPreview(null)
    setPatchError('')
    setSuggestionStatus(t('draftPatchUndone'))
  }
  const stageLabel = currentStage ? t(currentStage === 1 ? 'stageDaily' : currentStage === 2 ? 'stagePsychological' : 'stageResolution') : ''
  const isReconnectingTakeover = !isGenerating && !cancellingGeneration &&
    (generationPhase === 'checking' || generationPhase === 'active') &&
    Boolean(generationNotice?.reconnecting)
  const statusLabel = isSaving
    ? t('savingCurrent')
    : currentStage
      ? generationStage === 'planning'
        ? `${stageLabel} (${currentStage}/3) · ${t('statusPlanning')}`
        : `${stageLabel} (${currentStage}/3)`
      : generationStage === 'planning'
        ? t('statusPlanning')
        : generationStage === 'polishing'
          ? t('statusPolishing')
          : generationStage === 'writing' && !draftText
            ? t('statusWriting')
            : draftText ? t('statusStreaming') : t('statusWaiting')
  const statusHint = isSaving
    ? t('savingCurrent')
    : generationStage === 'planning'
      ? t('planningHint')
      : generationStage === 'polishing'
        ? t('polishingHint')
        : generationStage === 'writing' && !draftText
          ? t('writingHint')
          : draftText ? t('streamingHint') : t('connectingHint')

  useEffect(() => {
    setEditSelection(null)
    setRepairSession(null)
    setRewritePreview(null)
    setRewriteError('')
    setSuggestionStatus('')
    setSuggestionError('')
    setParagraphEditor(null)
    setParagraphAssessment(null)
    setParagraphCandidate(null)
    setParagraphInstruction('')
    return () => {
      rewriteRequest.current?.abort()
      rewriteReviewRequest.current?.abort()
    }
  }, [selectedId, draft?.id])

  const hasRewritePreview = rewritePreview !== null
  useEffect(() => {
    if (hasRewritePreview) {
      rewritePreviewRef.current?.focus()
    } else if (returnToRevisionInstruction.current) {
      returnToRevisionInstruction.current = false
      document.getElementById('revision-instruction')?.focus()
    }
  }, [hasRewritePreview])

  const isCurrentDraftSelection = (selection: EditSelection) =>
    !!selection.draftId && liveDraft.current?.id === selection.draftId &&
    liveDraft.current.content === selection.source && draftVersion.current === selection.draftVersion

  const captureSelection = useCallback(() => {
    if (busy || rewriteBusy || rewritePreview) return
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!proseRef.current?.contains(range.commonAncestorContainer)) return
    if (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE) {
      if ((range.commonAncestorContainer as Element).closest('.not-prose')) return
    } else if (range.commonAncestorContainer.parentElement?.closest('.not-prose')) {
      return
    }
    const text = selection.toString().trim()
    if (text.length < 2) return
    if (text.length > 2000) { setRewriteError(t('maxSelection')); return }
    const rect = range.getBoundingClientRect()
    const span = findUniqueSelectedSpan(visibleText, text)
    setEditSelection({
      text, source: visibleText, span,
      segmentId: selectedChapter?.id || null, draftId: selectedChapter ? null : draft?.id || null,
      draftVersion: draftVersion.current,
      x: Math.min(Math.max(rect.left + rect.width / 2, 170), window.innerWidth - 170),
      y: Math.max(8, rect.top - 48),
    })
    setRewriteStatus('')
    setRewriteError(span ? '' : t('spanUnavailable'))
  }, [busy, rewriteBusy, rewritePreview, visibleText, selectedChapter, draft, t])

  useEffect(() => {
    document.addEventListener('selectionchange', captureSelection)
    return () => document.removeEventListener('selectionchange', captureSelection)
  }, [captureSelection])

  const wholeChapterSelection = (): EditSelection => ({
    text: visibleText, source: visibleText, span: { start: 0, end: visibleText.length },
    segmentId: selectedChapter?.id || null, draftId: selectedChapter ? null : draft?.id || null,
    draftVersion: draftVersion.current, x: 0, y: 0,
  })

  const revisionStorageKey = visibleSourceId ? `novel-revision:${storyId}:${visibleSourceId}` : null
  const parkedRevision = storedRevision?.key === revisionStorageKey ? storedRevision.revision : null
  useEffect(() => {
    try {
      setRevisionInstruction(revisionStorageKey && localStorage.getItem(revisionStorageKey + ':input') || '')
    } catch { /* Keep current input available if storage is unavailable. */ }
    const readParked = () => {
      let revision: ParkedRevision | null = null
      try {
        const raw = revisionStorageKey && localStorage.getItem(revisionStorageKey)
        if (raw) {
          const value = JSON.parse(raw) as ParkedRevision
          if (value.version === 1 && typeof value.id === 'string' && typeof value.source === 'string' &&
            typeof value.replacement === 'string' && typeof value.instruction === 'string') revision = value
        }
      } catch { /* Storage may be unavailable. */ }
      setStoredRevision(revision && revisionStorageKey ? { key: revisionStorageKey, revision } : null)
    }
    readParked()
    const onStorage = (event: StorageEvent) => {
      if (event.key === revisionStorageKey || event.key === null) readParked()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [revisionStorageKey])

  const closeRewrite = () => {
    rewriteReviewRequest.current?.abort()
    setRewritePreview(null)
    setRepairSession(null)
  }

  const removeParkedRevision = (id: string | undefined) => {
    if (!revisionStorageKey || !id) return
    try {
      const raw = localStorage.getItem(revisionStorageKey)
      if (raw && (JSON.parse(raw) as ParkedRevision).id === id) localStorage.removeItem(revisionStorageKey)
    } catch {}
    setStoredRevision(current => current?.key === revisionStorageKey && current.revision.id === id ? null : current)
  }

  const storeCandidate = (preview: RewritePreview) => {
    if (!revisionStorageKey) return
    const stored: ParkedRevision = { ...revisionCandidate(preview), version: 1, id: crypto.randomUUID(),
      previous: preview.previous, source: preview.selection.source }
    setStoredRevision({ key: revisionStorageKey, revision: stored })
    try {
      localStorage.setItem(revisionStorageKey, JSON.stringify(stored))
      return stored.id
    } catch { setRewriteError(t('revisionParkFailed')) }
  }

  const parkRewrite = (preview: RewritePreview, editingInstructions = false) => {
    if (preview.parkedId || storeCandidate(preview) || editingInstructions) closeRewrite()
  }

  const sourceStillCurrent = (selection: EditSelection) => selection.segmentId
    ? visibleRevision.current.id === selection.segmentId && visibleRevision.current.content === selection.source
    : visibleRevision.current.id === selection.draftId && isCurrentDraftSelection(selection)

  const startSelectionRewrite = async (mode: RewriteMode, wholeChapter = false, instructionOverride?: string, target?: EditSelection) => {
    const effectiveInstruction = instructionOverride ?? revisionInstruction
    const selection = wholeChapter && (selectedChapter || draft) ? wholeChapterSelection() : target ?? editSelection
    if (!selection?.span || !selection.source.trim() || (selectedChapter && !selectedChapter.content) ||
      rewriteRequest.current || rewriteBusy || (mode === 'custom' && !effectiveInstruction.trim())) return
    if (selection.segmentId
      ? selectedChapter?.id !== selection.segmentId || selectedChapter.content !== selection.source
      : !isCurrentDraftSelection(selection)) {
      setEditSelection(null)
      setRewriteError(t('sourceChanged'))
      return
    }
    const controller = new AbortController()
    rewriteRequest.current = controller
    const timeout = AbortSignal.timeout(65000)
    const timedOut = wholeChapter ? 'revisionTimedOut' : 'selectionRewriteTimedOut'
    const incomplete = wholeChapter ? 'revisionConnectionLost' : 'rewriteFailed'
    const sourceChanged = wholeChapter ? 'revisionRefreshSource' : 'sourceChanged'
    setRewriteBusy(true)
    setRepairSession(null)
    setRewritePreview(null)
    setRewriteError('')
    setRewriteStatus(t(wholeChapter ? 'revisionGenerating' : 'selectionRewriteGenerating'))
    try {
      const trace = crypto.randomUUID()
      const response = wholeChapter ? await requestRevision({
          trace,
          storyId, sequence: selectedChapter?.sequence || draft?.sequence, replacementSegmentId: selection.segmentId || undefined,
          originalText: selection.source, feedback: '无额外质检建议',
          ...(!selection.segmentId && { ...draftInstructionContext(draft), refill }),
          revisionInstruction: effectiveInstruction, locale,
        }, controller.signal, (step, total, saved) => {
          setRewriteStatus(t('revisionPart', { step, total }))
          if (!saved) setRewriteError(t('revisionParkFailed'))
        }) : await fetch('/api/rewrite-selection', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([controller.signal, timeout]),
        body: JSON.stringify({
          storyId, mode, instruction: effectiveInstruction, selectedText: selection.text,
          sequence: selectedChapter?.sequence || draft?.sequence, replacementSegmentId: selection.segmentId || undefined,
          ...(!selection.segmentId && { ...draftInstructionContext(draft), refill, content: selection.source }),
          selectionStart: selection.span.start, selectionEnd: selection.span.end,
          before: selection.source.slice(Math.max(0, selection.span.start - 300), selection.span.start),
          after: selection.source.slice(selection.span.end, selection.span.end + 300),
        }),
      })
      const result = (response.ok ? await response.json() : await response.json().catch(() => null)) as
        { replacement?: string; content?: string; error?: string; requestId?: string } | null
      if (controller.signal.aborted) return
      if (!sourceStillCurrent(selection)) {
        setEditSelection(null)
        setRewriteError(t(sourceChanged))
        return
      }
      if (!response.ok || result?.error) {
        const requestId = typeof result?.requestId === 'string'
          ? result.requestId
          : response.headers.get('X-Request-Id') || undefined
        const code = typeof result?.error === 'string' && result.error
          ? result.error
          : response.status === 429
            ? 'RATE_LIMITED'
            : response.status === 401
              ? 'UNAUTHORIZED'
              : response.status === 503
                ? 'SERVER_BUSY'
                : 'REWRITE_FAILED'
        const ref = requestId ? t('requestRef', { id: requestId }) : ''
        const message = (() => {
          switch (result?.error ?? String(response.status)) {
            case '429':
            case 'RATE_LIMITED': return t('rewriteRateLimit')
            case '401': return t('evaluateSessionExpired')
            case '504':
            case 'REFINE_TIMEOUT': return t(timedOut)
            case '404':
            case 'STORY_NOT_FOUND':
            case 'SEGMENT_NOT_FOUND':
            case 'SOURCE_CHANGED': return t(sourceChanged)
            case 'AI_CONCURRENCY_LIMITED':
            case 'SERVER_BUSY':
            case 'RATE_LIMIT_UNAVAILABLE': return t('revisionServerBusy')
            case 'PATCH_TOO_LARGE': return t('rewriteTooLong')
            case 'REFINE_TRUNCATED': return t('revisionTruncated')
            case 'EMPTY_RESULT': return t('rewriteEmpty')
            case 'INVALID_REQUEST': return t(wholeChapter ? 'revisionInvalidInput' : 'selectionRewriteInvalidInput')
            case 'AI_UNAVAILABLE':
            case 'REFINE_PROVIDER_FAILED':
            case 'REWRITE_FAILED': return t('revisionModelUnavailable')
            case 'NO_CHANGE': return t('revisionNoChange')
            case 'REFINE_CONTEXT_PENDING': return t('contextPending')
            default: return t(incomplete)
          }
        })()
        setRewriteError(`${message}${ref}`)
        if (response.status >= 500) {
          reportClientError({ source: 'selection_rewrite', errorCode: code, requestId, storyId, httpStatus: response.status })
        }
        return
      }
      const replacement = (result?.replacement || result?.content)?.trim()
      if (!replacement) { setRewriteError(t('rewriteEmpty')); return }
      if (replacement === selection.source.slice(selection.span.start, selection.span.end)) {
        setRewriteError(t('revisionNoChange'))
        return
      }
      const parked = parkedRevision?.source === selection.source && wholeChapter ? parkedRevision : undefined
      const preview = { trace, selection, replacement, instruction: effectiveInstruction.trim(), wholeChapter,
        parkedId: parked?.id, previous: parked && revisionCandidate(parked),
        revisionId: effectiveInstruction.trim() ? crypto.randomUUID() : undefined }
      if (wholeChapter) void reviewRewrite(preview)
      else setRewritePreview(preview)
      setEditSelection(null)
      window.getSelection()?.removeAllRanges()
    } catch (cause) {
      if (!controller.signal.aborted) {
        setRewriteError(t((!wholeChapter && timeout.aborted) || (cause instanceof Error && cause.name === 'TimeoutError') ? timedOut : incomplete))
        reportClientError({ source: 'selection_rewrite', errorCode: (!wholeChapter && timeout.aborted) || (cause instanceof Error && cause.name === 'TimeoutError') ? 'REWRITE_TIMEOUT' : 'REWRITE_NETWORK_FAILED', storyId, message: cause instanceof Error ? cause.message : undefined })
      }
    } finally {
      if (rewriteRequest.current === controller) {
        rewriteRequest.current = null
        setRewriteBusy(false)
        setRewriteStatus('')
      }
    }
  }

  const reviewRewrite = async (candidate: RewritePreview) => {
    const { selection, instruction, replacement } = candidate
    const chapter = selection.segmentId ? selectedChapter : draft
    if (!selection.span || !chapter || !sourceStillCurrent(selection)) {
      setRewriteError(t('revisionSourceChanged'))
      return
    }
    rewriteReviewRequest.current?.abort()
    const controller = new AbortController()
    rewriteReviewRequest.current = controller
    const epoch = evaluationRequestId.current
    const preview: RewritePreview = { ...candidate, review: undefined, reviewError: undefined, reviewStatus: 'checking' }
    setRewriteError('')
    preview.parkedId = storeCandidate(preview)
    setRewritePreview(preview)
    const isCurrent = () => !controller.signal.aborted && rewriteReviewRequest.current === controller &&
      epoch === evaluationRequestId.current && sourceStillCurrent(selection)
    let review: EvalResult | undefined
    let error: string | undefined
    try {
      const updated = replaceSourceSpan(selection.source, selection.span, replacement)
      if (draft && !selection.segmentId && preview.reviewRepair && !instruction) {
        const next = { ...draft, content: updated, prompt: legacyPromptInstruction(draft.prompt) ?? '',
          instruction_state: relocateInstructionState(draft.instruction_state, draft.content, updated) ?? {} }
        const result = await runEvaluation(updated, undefined, next, controller.signal, 'save', false, true, preview.trace)
        if (result && isCurrent()) review = result
        return
      }
      const response = await requestChapterReview(JSON.stringify({
        storyId, locale, sequence: chapter.sequence, text: updated,
        requirementConfirmation: requirementSupplements.current.get(chapter.id),
        instruction, revisionId: preview.revisionId, restoreVersionId: preview.restoreVersionId,
        ...(selection.segmentId ? { replacementSegmentId: selection.segmentId } : {
          revisionOriginal: selection.source, refill, ...draftInstructionContext(draft, updated),
        }),
        revisionScope: 'chapter',
      }), controller.signal, preview.trace)
      if (!response || !isCurrent()) return
      if ('error' in response) {
        syncReviewPreferencesVersion(response.reviewPreferencesVersion)
        error = response.error === '401' ? t('evaluateSessionExpired')
          : response.error === 'REVIEW_TIMEOUT' ? t('evaluateTimeout')
          : ['LORE_CONTEXT_PENDING', 'CONTINUITY_CONTEXT_PENDING'].includes(response.error) ? t('contextPending')
          : t('reviewFailed')
        if (response.requestId) error += t('requestRef', { id: response.requestId })
        return
      }
      syncReviewPreferencesVersion(response.result.reviewPreferencesVersion)
      if (response.result.reviewPreferencesVersion === undefined ||
        response.result.reviewPreferencesVersion === reviewPreferencesVersionRef.current) review = response.result
    } catch {
      error = t('reviewFailed')
    } finally {
      if (rewriteReviewRequest.current === controller) {
        rewriteReviewRequest.current = null
        if (!controller.signal.aborted) setRewritePreview(current => current === preview ? {
          ...preview, review, reviewError: error, reviewStatus: review ? 'finished' : 'failed',
        } : current)
      }
    }
  }

  const replaceRevisionCandidate = (preview: RewritePreview, replacement: string, instruction = preview.instruction) => {
    if (!sourceStillCurrent(preview.selection)) {
      setRewriteError(t('revisionSourceChanged'))
      return false
    }
    if (instruction.length > 4000) {
      setRewriteError(t('revisionInstructionTooLong'))
      return false
    }
    if (!replacement.trim() || replacement.length > 50000) {
      setRewriteError(t('rewriteTooLong'))
      return false
    }
    if (replacement === preview.selection.source || (instruction === preview.instruction && replacement === preview.replacement)) {
      setRewriteError(t('revisionNoEdit'))
      return false
    }
    setRepairSession(null)
    void reviewRewrite({ ...preview, replacement, instruction, historicalScore: undefined,
      revisionId: instruction !== preview.instruction ? crypto.randomUUID() : preview.revisionId,
      previous: revisionCandidate(preview),
    })
    return true
  }

  const repairReviewIssue = async (repairs: ReviewRepair[], preview?: RewritePreview, only?: number) => {
    if (rewriteRequest.current || rewriteBusy || busy || isEvaluating || refinementController.current ||
      rewriteReviewRequest.current || reviewAndSaveInFlight.current || conflictDialog || (!preview && (!currentEvalResult || rewritePreview))) return
    const selection = preview?.selection ?? wholeChapterSelection()
    const chapter = selection.segmentId ? selectedChapter : draft
    if (!chapter || !sourceStillCurrent(selection)) return
    const previous = only === undefined ? null : repairSession
    const content = previous?.content ?? preview?.replacement ?? selection.source
    const rows = previous?.rows ?? repairs.map(issue => preview && issue.paragraph
      ? { issue, first: issue.paragraph } : locateRepair(content, issue))
    if (!rows.length) return
    if (previous && mergeRepairs(content, rows) !== (preview?.replacement ?? selection.source)) {
      setRewriteError(t('revisionSourceChanged'))
      setRepairSession(null)
      return
    }
    const controller = new AbortController()
    rewriteRequest.current = controller
    const epoch = evaluationRequestId.current
    const valid = () => sourceStillCurrent(selection) && epoch === evaluationRequestId.current
    setIssueRepairPending(true)
    setRewriteBusy(true)
    setIsCriticOpen(false)
    setRewriteError('')
    setRewriteStatus('')
    setRefineMessage('')
    setRefineFailed(false)
    setRepairSession({ content, rows })
    requestAnimationFrame(() => document.getElementById('repair-steps')?.focus())
    const trace = crypto.randomUUID()
    let latest = preview?.replacement ?? selection.source
    let candidate: RewritePreview | undefined
    try {
      await repairOnce(content, rows, {
        signal: controller.signal, only,
        request: async ({ first, last, issue }) => {
          if (!valid()) throw new Error('SOURCE_CHANGED')
          const response = await fetch('/api/refine', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Revision-Trace': trace },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65000)]),
            body: JSON.stringify({
              storyId, sequence: chapter.sequence, scope: 'passage', originalText: content, singleIssue: true,
              ...(selection.segmentId ? { replacementSegmentId: selection.segmentId, revisionBase: preview && selection.source }
                : { ...draftInstructionContext(draft, content), refill }),
              feedback: issue.feedback.slice(0, 100000), paragraph: first, lastParagraph: last, issueCode: issue.issueCode,
              evidence: issue.evidence?.slice(0, 300), revisionInstruction: preview?.instruction || undefined, locale,
            }),
          })
          const result = await response.json().catch(() => null)
          if (!valid()) throw new Error('SOURCE_CHANGED')
          if (!response.ok || !result || result.error) {
            const code = result?.error || 'REFINE_FAILED'
            const requestId = result?.requestId ?? response.headers.get('X-Request-Id') ?? undefined
            if (response.status >= 500) reportClientError({ source: 'revision_repair', errorCode: code, requestId, storyId, httpStatus: response.status })
            throw new Error(code + (requestId ? '|' + requestId : ''))
          }
          return result
        },
        publish: (items, replacement) => {
          if (!valid()) return
          setRepairSession({ content, rows: items })
          if (replacement === latest) return
          latest = replacement
          candidate = { ...preview, trace, selection, replacement, instruction: preview?.instruction ?? '', wholeChapter: true,
            reviewRepair: preview?.reviewRepair ?? true, previous: preview ? revisionCandidate(preview) :
              parkedRevision?.source === selection.source ? revisionCandidate(parkedRevision) : undefined,
            review: undefined, reviewStatus: 'failed', reviewError: undefined }
          candidate.parkedId = storeCandidate(candidate)
          setRewritePreview(candidate)
        },
      })
      if (!valid()) setRewriteError(t('revisionSourceChanged'))
      else if (candidate && !controller.signal.aborted) void reviewRewrite(candidate)
    } finally {
      if (rewriteRequest.current === controller) {
        rewriteRequest.current = null
        setIssueRepairPending(false)
        setRewriteBusy(false)
      }
    }
  }

  const handleRefine = () => {
    if (currentEvalResult && currentEvalResult.rubricVersion === CRITIC_RUBRIC_VERSION) {
      void repairReviewIssue(batchIssues(currentEvalResult))
    }
  }

  const revisionReview = rewritePreview?.review
  const revisionGoalMet = revisionReview?.revisionGoal
    ? revisionReview.revisionGoal.status === 'met'
    : revisionReview?.requestAdherence?.followed
  const canApplyRewrite = !!rewritePreview && !revisionReview?.errorCode && !revisionReview?.requirementConflict &&
    !revisionReview?.requirementFindings?.some(item => item.status === 'unverified') && sourceStillCurrent(rewritePreview.selection) &&
    (!rewritePreview.wholeChapter || (
      (!rewritePreview.reviewRepair || !!rewritePreview.selection.segmentId || !!rewritePreview.instruction || hasSaveReceipt(revisionReview)) &&
      (!rewritePreview.instruction || (revisionReview?.revisionAdoptionReady ?? revisionGoalMet) === true) &&
      (!rewritePreview.selection.segmentId || (revisionReview?.reviewStatus === 'complete' && !revisionReview.needsRevision))))

  const applySelectionRewrite = async (asDraft = false) => {
    if (!rewritePreview || (!canApplyRewrite && (!asDraft || rewritePreview.selection.segmentId || !rewritePreview.wholeChapter)) ||
      refinementController.current || rewriteBusy || busy || reviewAndSaveInFlight.current || conflictDialog) return
    const { selection, replacement } = rewritePreview
    const revision = rewritePreview.revisionId && rewritePreview.instruction ? { id: rewritePreview.revisionId, text: rewritePreview.instruction } : undefined
    if (!selection.span) return
    if (!sourceStillCurrent(selection)) {
      setRewriteError(t(rewritePreview.wholeChapter ? 'revisionSourceChanged' : 'sourceChanged'))
      return
    }
    const updated = replaceSourceSpan(selection.source, selection.span, replacement)
    if (!updated.trim() || updated.length > 50000) { setRewriteError(t('rewriteTooLong')); return }
    const reviewEpoch = evaluationRequestId.current
    setRewriteBusy(true)
    setRewriteError('')
    try {
      if (selection.segmentId) {
        const result = await tryReplaceSavedSegment(storyId, selection.segmentId, selection.source, updated, undefined,
          rewritePreview.wholeChapter ? undefined : {
            prefix: selection.source.slice(0, selection.span.start),
            suffix: selection.source.slice(selection.span.end),
          }, revision, rewritePreview.restoreVersionId)
        if (!result.ok) {
          if (['REVIEW_REQUIRED', 'SOURCE_CHANGED', 'CONTINUITY_CONTEXT_PENDING'].includes(result.error)) {
            setRewritePreview(current => current === rewritePreview ? { ...current, review: undefined, reviewStatus: 'failed' } : current)
          }
          setRewriteError(t(result.error === 'SOURCE_CHANGED' ? (rewritePreview.wholeChapter ? 'revisionSourceChanged' : 'sourceChanged')
            : result.error === 'REVIEW_REQUIRED' ? 'reviewRequired'
            : result.error === 'CONTINUITY_CONTEXT_PENDING' ? 'contextPending'
            : result.error === 'MEMORY_UPDATE_IN_PROGRESS' ? 'suggestionMemoryBusy'
            : result.error === 'VERSION_ARCHIVE_UNAVAILABLE' ? 'versionArchiveUnavailable' : 'suggestionSaveFailed'))
          return
        }
        const saved = result.segment
        setSegments(previous => previous.map(segment => segment.id === saved.id ? { ...segment, content: saved.content, review_status: saved.review_status } : segment))
        const review = rewritePreview.review
        if (reviewEpoch === evaluationRequestId.current) {
          setEvalResult(review ?? null)
          setEvaluatedContent(review ? saved.content.trim() : null)
          setEvaluatedSourceId(review ? saved.id : null)
        }
        if (review) updateCriticHistory(saved.id, history => recordChapterReview(history, saved.content, review))
        setIsPublic(false)
        // Editing a saved chapter rewinds and rebuilds this and all later memory.
        setMemoryUpdate({ sequence: latestSequence, status: 'pending', rebuilding: memoryRevision > 0 })
        setNotice(t('rewriteSaved'))
      } else {
        const committed = commitDraftPatch({ id: selection.draftId!, version: selection.draftVersion, content: selection.source },
          { ...selection.span, ruleId: rewritePreview.reviewRepair ? 'model-review-issue' : 'model-selection-revision',
            expected: selection.source.slice(selection.span.start, selection.span.end), replacement }, true, revision && {
            ...revision, range: rewritePreview.wholeChapter ? 'chapter' : { start: selection.span.start, end: selection.span.start + replacement.length },
          })
        if (rewritePreview.reviewRepair && rewritePreview.review) {
          const verified = candidateReceipt.current?.result === rewritePreview.review && candidateReceipt.current.until > Date.now()
          if (verified) {
            receipt.current = candidateReceipt.current
            saveReviewedVersion.current = draftVersion.current
          }
          const review = verified ? rewritePreview.review : { ...rewritePreview.review, saveReviewReady: false }
          setEvalResult(review)
          setEvaluatedContent(committed)
          setEvaluatedSourceId(selection.draftId)
          if (review.reviewStatus === 'complete' && !review.coreReview && !review.rubricIncomplete) {
            updateCriticHistory(selection.draftId!, history => recordChapterReview(history, committed, review, liveDraft.current?.prompt))
          }
          if (!asDraft && !isImmersive) openCriticPanel()
        }
      }
      closeRewrite()
      removeParkedRevision(rewritePreview.parkedId)
      setEditSelection(null)
      setRewriteStatus(t('replaced'))
      if (asDraft) openDraftEditor()
    } catch {
      setRewriteError(t('replaceFailed'))
    } finally { setRewriteBusy(false) }
  }

  const updateAfterStoryRevision = useCallback((saved: Segment) => {
    setSegments(previous => previous.map(segment => segment.id === saved.id
      ? { ...segment, content: saved.content, review_status: saved.review_status } : segment))
    invalidateDraftReview()
    setIsPublic(false)
    setMemoryUpdate({ sequence: latestSequence, status: 'pending', rebuilding: memoryRevision > 0 })
    setNotice(t('rewriteSaved'))
  }, [invalidateDraftReview, latestSequence, memoryRevision, t])
  const discardDraft = async () => {
    if (draftText && !confirmDiscard) { setConfirmDiscard(true); return }
    setConfirmDiscard(false)
    discardingDraft.current = true
    try {
      if (cloudSyncInFlight.current) await cloudSyncInFlight.current
      const current = liveDraft.current || draft
      if (current?.cloudRevision) {
        const deleted = await deleteCloudDraft(storyId, current.id, current.cloudRevision, refill)
        if (!deleted && !current.syncChoiceRequired) {
          setNotice(t('cloudDraftChangedAfterSave'))
          discardingDraft.current = false
          return
        }
      }
      if (current) generation.forgetDraft(current.id)
    } catch {
      setNotice(t('draftDeleteFailed'))
      discardingDraft.current = false
      return
    }
    autoStarted.current = true
    setConflictDialog(null)
    setContinueThroughEnd(null)
    setRound(null)
    setDraft(null); setNotice(''); setSaveError('')
    updateLiveDraft(null)
    if (!refill) void openChapter(latestSequence)
    try { checkpoints.write(null) } catch { /* No stored draft. */ }
    discardingDraft.current = false
  }
  const copyDraft = async () => {
    try { await navigator.clipboard.writeText(draftText); setCopied(true) }
    catch { setNotice(t('copyFailed')) }
  }

  const retryMemory = async () => {
    if (memoryUpdate?.status !== 'failed' || memoryActionInFlight.current) return
    memoryActionInFlight.current = true
    try {
      const target = memoryUpdate.failedSequence || memoryUpdate.sequence
      const result = await retryMemoryUpdate(storyId, target)
      setMemoryUpdate(current => current?.sequence === memoryUpdate.sequence
        ? { sequence: current.sequence, rebuilding: current.rebuilding, status: target < current.sequence ? 'pending' : result.status } : current)
    } catch {
      setNotice(t('memoryRetryFailed'))
    } finally { memoryActionInFlight.current = false }
  }

  const wakeMemory = async () => {
    if (!memoryUpdate || !memoryStuck || memoryActionInFlight.current) return
    memoryActionInFlight.current = true
    try {
      const result = await wakeStuckMemoryJob(storyId, memoryUpdate.sequence)
      setMemoryUpdate(current => current?.sequence === memoryUpdate.sequence && current.stuckSequence === memoryUpdate.stuckSequence
        ? { sequence: current.sequence, rebuilding: current.rebuilding, ...result } : current)
    } catch {
      setNotice(t('memoryRetryFailed'))
    } finally { memoryActionInFlight.current = false }
  }

  const skipMemory = async () => {
    if (!memoryUpdate || !canSkipMemory || memoryActionInFlight.current) return
    memoryActionInFlight.current = true
    try {
      const target = memoryUpdate.failedSequence ?? memoryUpdate.stuckSequence ?? memoryUpdate.sequence
      await forceSkipMemory(storyId, target)
      setMemoryUpdate(current => current?.sequence === memoryUpdate.sequence
        ? { sequence: current.sequence, status: target < current.sequence ? 'pending' : 'complete' } : current)
      setNotice(t(target < memoryUpdate.sequence ? 'memoryPending' : 'forceSkipSuccess'))
    } catch {
      setNotice(t('forceSkipFailed'))
    } finally { memoryActionInFlight.current = false; setSkipMemoryOpen(false) }
  }

  useEffect(() => {
    const dialog = skipMemoryDialog.current
    if (skipMemoryOpen && canSkipMemory) dialog?.showModal()
    else dialog?.close()
  }, [skipMemoryOpen, canSkipMemory])

  const openCriticPanel = () => {
    setIsCriticOpen(true)
    if (window.innerWidth < 1024) {
      window.requestAnimationFrame(() => document.getElementById('critic-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
    }
  }

  const rewriteFeedback = <>
    {isImmersive && parkedRevision && !rewritePreview && parkedRevision.source === visibleText && <Button type="button" variant="outline" disabled={busy || rewriteBusy} onClick={() => {
      void reviewRewrite({ ...revisionCandidate(parkedRevision), parkedId: parkedRevision.id,
        previous: parkedRevision.previous, selection: wholeChapterSelection(), wholeChapter: true })
    }}>{t('revisionResume')}</Button>}
    {isImmersive && rewriteBusy && rewriteRequest.current && !issueRepairPending && <Button variant="outline" onClick={() => {
      rewriteRequest.current?.abort()
      setRewriteError(t('revisionCancelled'))
    }}>{t('refineStop')}</Button>}
    {rewriteStatus && <p role="status" className="text-sm text-emerald-700">{rewriteStatus}</p>}
    {rewriteError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{rewriteError}</p>}
  </>
  const showRevisionForm = (selectedChapter || draft) && !rewritePreview

  return (
    <>
    <div className={isCriticOpen && !readingMode && !isImmersive ? 'grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,48rem)_21rem] xl:grid-cols-[minmax(0,48rem)_24rem] lg:items-start lg:justify-center lg:gap-6' : ''}>
    <div className={isCriticOpen && !isImmersive ? 'mx-auto w-full max-w-3xl space-y-5 pb-6 lg:pb-24' : 'mx-auto w-full max-w-3xl space-y-5 pb-16 sm:pb-24'}>
      {!readingMode && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-500">
        {!isImmersive && <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5"><BookOpen aria-hidden="true" className="h-4 w-4" /> {t('savedCount', { count: chapterCount.toLocaleString(locale) })}</span>
          <span className="text-stone-300">·</span>
          <span>{visibleText.length.toLocaleString(locale)} {locale === 'en' ? 'characters' : locale === 'zh-TW' ? '字元' : locale === 'ja' ? '文字' : '字符'} · {draft && !selectedChapter ? t('draftUnsaved') : t('savedText')}</span>
        </div>}

        <div className="flex flex-wrap items-center gap-2">
          {/* 阅读器背景色切换 */}
          <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setTheme('paper')}
              title={t('themePaper')}
              className={`h-5 w-5 rounded-full bg-[#fffdf9] border ${theme === 'paper' ? 'border-amber-600 ring-1 ring-amber-600' : 'border-stone-300'}`}
            />
            <button
              type="button"
              onClick={() => setTheme('eye')}
              title={t('themeEye')}
              className={`h-5 w-5 rounded-full bg-[#e8f3e6] border ${theme === 'eye' ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-emerald-200'}`}
            />
            <button
              type="button"
              onClick={() => setTheme('night')}
              title={t('themeNight')}
              className={`h-5 w-5 rounded-full bg-[#1c1917] border ${theme === 'night' ? 'border-amber-400 ring-1 ring-amber-400' : 'border-stone-700'}`}
            />
          </div>

          {/* 字号调节 */}
          <div className="flex items-center rounded-lg border border-stone-200 bg-white p-0.5 text-xs text-stone-600 shadow-2xs">
            <button
              type="button"
              onClick={() => setFontSize('sm')}
              className={`px-1.5 py-0.5 rounded ${fontSize === 'sm' ? 'bg-stone-100 font-bold text-stone-950' : 'hover:text-stone-900'}`}
            >
              A-
            </button>
            <button
              type="button"
              onClick={() => setFontSize('base')}
              className={`px-1.5 py-0.5 rounded ${fontSize === 'base' ? 'bg-stone-100 font-bold text-stone-950' : 'hover:text-stone-900'}`}
            >
              A
            </button>
            <button
              type="button"
              onClick={() => setFontSize('lg')}
              className={`px-1.5 py-0.5 rounded ${fontSize === 'lg' ? 'bg-stone-100 font-bold text-stone-950' : 'hover:text-stone-900'}`}
            >
              A+
            </button>
          </div>

          {/* Immersive mode: compact ... menu for professional features */}
          {isImmersive && (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={t('storyMenu')} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-500 hover:text-stone-700 shadow-2xs">
                <Ellipsis className="h-4 w-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setIsSettingsOpen(true)}>{t('mySettings')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setIsLorebookOpen(true)}>{t('lorebook')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setIsExportOpen(true)}>{t('export')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setIsShareOpen(true)}>{isPublic ? t('publicShared') : t('share')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setReaderMode('professional')}>{t('professionalMode')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {/* Professional mode: full toolbar */}
          {!isImmersive && <>
          <Button
            id="story-settings-btn"
            variant="outline"
            size="sm"
            onClick={() => setIsSettingsOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700"
          >
            <BookOpen className="h-3.5 w-3.5" /> {t('mySettings')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsLorebookOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700"
          >
            <BookOpen className="h-3.5 w-3.5" /> {t('lorebook')}
          </Button>
          {chapterCount > 0 && <Button
            variant="outline"
            size="sm"
            onClick={() => setIsStoryRevisionOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700"
          >
            <Sparkles className="h-3.5 w-3.5" /> {t('storyWideRevision')}
          </Button>}
          <Button
            id="critic-toggle-btn"
            variant="outline"
            size="sm"
            onClick={() => {
              if (isCriticOpen) { setIsCriticOpen(false); return }
              openCriticPanel()
              if (!currentEvalResult && visibleText.trim() && !isEvaluating && !refinementController.current) {
                void runEvaluation(visibleText, selectedChapter, undefined, undefined, 'critique')
              }
            }}
            className={`h-8 gap-1.5 text-xs ${
              currentEvalResult?.needsRevision
                ? 'border-rose-300 text-rose-600 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40'
                : 'text-stone-700'
            }`}
          >
            <Flame className="h-3.5 w-3.5 text-rose-500" />
            {currentEvalResult?.reviewStatus === 'incomplete' ? t('reviewIncomplete') : currentEvalResult?.coreReview ? t('critic') : currentEvalResult?.scorePending ? tCritic('scorePending') : currentEvalResult?.rubricIncomplete ? tCritic('partialScoring') : currentEvalResult ? t('criticScore', { score: currentEvalResult.final_score }) : selectedChapter ? t('generateParagraphComments') : t('critic')}
          </Button>
          {!!visibleText.trim() && <Button type="button" variant={showParagraphTools ? 'secondary' : 'outline'} size="sm" aria-pressed={showParagraphTools}
            onClick={() => setShowParagraphTools(value => !value)} className="h-8 gap-1.5 text-xs">
            <MessageSquareQuote className="h-3.5 w-3.5" /> {tCritic('paragraphTools')}
          </Button>}
          {paragraphCommentsList.length > 0 && (
            <Button
              id="inline-cr-toggle-btn"
              variant={showInlineComments ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => setShowInlineComments(prev => !prev)}
              className="h-8 gap-1.5 text-xs text-stone-700"
              title={showInlineComments ? tCritic('hideInlineComments') : tCritic('showInlineComments')}
            >
              <MessageSquareQuote className="h-3.5 w-3.5 text-amber-500" />
              <span>
                {tCritic('toggleInlineComments')} ({paragraphCommentsList.length})
                <span className="ml-1 text-[11px] opacity-75">
                  [{showInlineComments ? tCritic('hideInlineComments') : tCritic('showInlineComments')}]
                </span>
              </span>
            </Button>
          )}
          {paragraphCommentsList.length > 0 && showInlineComments && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setInlineCommentsCollapsed(prev => !prev)}
              className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-900"
              title={inlineCommentsCollapsed ? t('expandNotes') : t('collapseNotes')}
            >
              {inlineCommentsCollapsed ? <UnfoldVertical className="h-3.5 w-3.5" /> : <FoldVertical className="h-3.5 w-3.5" />}
              {inlineCommentsCollapsed ? t('expandNotes') : t('collapseNotes')}
            </Button>
          )}
          {paragraphCommentsList.length > 0 && showInlineComments && (
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={busy || isRefining || rewriteBusy}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-700 hover:text-amber-900 disabled:opacity-50 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-300"
              >
                <Sparkles className="h-3.5 w-3.5" /> {tCritic('applyAllSuggestions')}
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onClick={() => void batchApplyAllSuggestions(false)}>{tCritic('applyAllSuggestions')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void batchApplyAllSuggestions(true)}>{tCritic('applyAllOnlyImportant')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {currentEvalResult && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCritic}
              className="h-8 gap-1.5 text-xs text-emerald-700 hover:text-emerald-900 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-200"
              title={t('exportNotes')}
            >
              <Copy className="h-3.5 w-3.5" /> {t('exportNotes')}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsExportOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-900"
          >
            <Download className="h-3.5 w-3.5" /> {t('export')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsShareOpen(true)}
            className={`h-8 gap-1.5 text-xs ${isPublic ? 'border-emerald-300 text-emerald-800 bg-emerald-50/50 hover:bg-emerald-100/50' : 'text-stone-700 hover:text-stone-900'}`}
          >
          <Share2 className="h-3.5 w-3.5" /> {isPublic ? t('publicShared') : t('share')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReaderMode('immersive')}
            className="h-8 gap-1.5 text-xs text-stone-700"
          >
            {t('immersiveMode')}
          </Button>
          </>}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReadingMode(true)}
            className="reading-mode-entry gap-1.5 rounded-full bg-background px-3 text-xs shadow-md"
            title={t('enterReadingMode')}
          >
            <Maximize2 className="h-3.5 w-3.5" /> {t('readingMode')}
          </Button>
        </div>
      </div>}

      {!readingMode && <GenerationHistory storyId={storyId} refill={refill} openChapter={openChapter}
        disabled={!draftReady || busy || editingDraft || cloudSaving || isEvaluating || isRefining || rewriteBusy || refillClosed ||
          !!(conflictDialog || seqConflict || currentRound || paragraphCandidate || chapterCandidate || draft?.localDirty || draft?.syncChoiceRequired ||
          draft?.cleanupPending || rewritePreview || draft?.sequence && draft.sequence !== (refill?.sequence ?? allocatedSequence + 1))}
        device={cloud => {
          const current = liveDraft.current
          if (!generation.canGenerate() || generating.current || pendingConflict.current || refinementController.current ||
            reviewAndSaveInFlight.current || committingDraft.current || discardingDraft.current || cloudSyncInFlight.current ||
            current?.localDirty || (current ? !cloud || current.cloudRevision !== cloud.revision ||
              !sameDraftContent(current, cloud) : !!cloud)) return null
          const stored = localStorage.getItem(storageKey)
          let storedDraft: unknown = null
          if (stored) {
            try { storedDraft = JSON.parse(stored) } catch { return null }
          }
          if (sessionStorage.getItem(storageKey + ':tab') || (stored && (!current || !storedDraft || typeof storedDraft !== 'object' || (storedDraft as { cloudRevision?: unknown }).cloudRevision !== current.cloudRevision || !matchesGenerationDraft(storedDraft as Draft, current)))) return null
          return deviceId.current || crypto.randomUUID()
        }}
        install={cloud => {
          invalidateDraftReview()
          installDraft(cloudAsDraft(cloud))
          setSelectedId(null)
          checkpointLocal()
        }} />}
      {!readingMode && refill && <section className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-3" aria-label={t('refillChapter', { chapter: refill.sequence })}>
        <h2 className="w-full text-base font-semibold sm:w-auto sm:mr-auto">{t('refillChapter', { chapter: refill.sequence })}</h2>
        <Button variant="outline" size="sm" disabled={!draftReady || busy || isEvaluating || isRefining}
          onClick={() => void switchWritingTarget().then(ok => { if (!ok) setNotice(t('refreshSaveFailed')) })}>{t('refillBackToEnd')}</Button>
        <Button variant="outline" size="sm" disabled={!draftReady || busy || isEvaluating || isRefining}
          onClick={() => setWithdrawnOpen(true)}>{t('withdrawnChapters')}</Button>
        {draftReady && !draft && !refillClosed && <Button variant="outline" size="sm" disabled={busy}
          onClick={beginRefillByHand}>{t('refillByHand')}</Button>}
        {draft && <ChapterPromptPanel key={storyId} storyId={storyId} chapters={segments} selectedChapterId={null}
          chapterCount={chapterCount} latestSequence={latestSequence} theme={theme}
          draft={{ id: draft.id, sequence: draft.sequence, requestIds: draft.prompt_request_ids, legacyPrompt: draft.prompt }} />}
        {refillClosed && <p role="alert" className="w-full text-sm text-amber-800">{t('refillTargetChanged')}</p>}
      </section>}
      {!readingMode && !refill && !chapterCount && !draft && (
        <ChapterPromptPanel key={storyId} storyId={storyId} chapters={segments} selectedChapterId={null}
          chapterCount={chapterCount} latestSequence={latestSequence} theme={theme} draft={null}
          referencePicker={{ sequence: nextSequence, selected: nextWritingReferences, onSelect: setNextWritingReferences, disabled: busy }} />
      )}
      {!readingMode && !refill && (chapterCount > 0 || draft) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white p-3">
          {segments.length > 0 && segments.length < chapterCount && segments[0].sequence > 1 && <Button variant="outline" size="sm" disabled={directoryBusy || busy} onClick={() => void loadDirectory('older')}>{t('loadOlder')}</Button>}
          <label htmlFor="chapter-select" className="shrink-0 text-sm font-medium">{t('chapterDirectory')}</label>
          <select id="chapter-select" value={selectedChapter?.id || ''} disabled={busy}
            onChange={event => { const chapter = segments.find(segment => segment.id === event.target.value); if (chapter) selectChapter(chapter); else { evaluationRequestId.current += 1; setIsEvaluating(false); setSelectedId(null) } }}
            className="min-w-0 w-full rounded-lg border border-stone-200 bg-stone-50 p-2 text-sm disabled:opacity-60 sm:w-auto sm:flex-1">
            {segments.map(segment => <option key={segment.id} value={segment.id}>{t('chapterOption', { sequence: segment.sequence.toLocaleString(locale) })} {segment.title ? `- ${segment.title}` : ''}</option>)}
            {draft && <option value="">{t('draftOption', { sequence: draft.sequence.toLocaleString(locale), status: busy ? t('generating') : t('draft') })}</option>}
          </select>
          {(selectedChapter || draft) && (
            <ChapterPromptPanel key={storyId} storyId={storyId} chapters={segments} selectedChapterId={selectedChapter?.id ?? null}
              chapterCount={chapterCount} latestSequence={latestSequence} theme={theme}
              referencePicker={{ sequence: draft?.sequence ?? allocatedSequence + 1, selected: nextWritingReferences,
                onSelect: setNextWritingReferences, disabled: busy }}
              draft={draft && { id: draft.id, sequence: draft.sequence, requestIds: draft.prompt_request_ids, legacyPrompt: draft.content.trim() ? draft.prompt : null }} />
          )}
          {memoryRevision > 0 && <Button variant="outline" size="sm" disabled={!draftReady || busy} onClick={() => setWithdrawnOpen(true)}>{t('withdrawnChapters')}</Button>}
          {segments.length > 0 && segments.at(-1)!.sequence < latestSequence && <Button variant="outline" size="sm" disabled={directoryBusy || busy} onClick={() => void loadDirectory('newer')}>{t('loadNewer')}</Button>}
          <input type="number" min={1} max={latestSequence} value={jumpSequence} onChange={event => setJumpSequence(event.target.value)} aria-label={t('jumpChapter')} className="w-20 rounded-lg border border-stone-200 p-2 text-sm" />
          <Button variant="outline" size="sm" disabled={directoryBusy || busy || !Number.isSafeInteger(Number(jumpSequence)) || Number(jumpSequence) < 1 || Number(jumpSequence) > latestSequence} onClick={() => void openChapter(Number(jumpSequence))}>{t('jump')}</Button>
        </div>
      )}

      {!readingMode && !refill && !chapterCount && !draft && memoryRevision > 0 && <Button variant="outline" size="sm" disabled={!draftReady || busy} onClick={() => setWithdrawnOpen(true)}>{t('withdrawnChapters')}</Button>}
      {withdrawalTarget && <WithdrawChapterDialog storyId={storyId} chapter={withdrawalTarget}
        saveLocalDraft={preserveWithdrawalDraft} onChanged={reloadAfterWithdrawal} onClose={() => setWithdrawalTarget(null)} />}
      {withdrawnOpen && <WithdrawnChaptersDialog storyId={storyId} onRefill={switchWritingTarget}
        saveLocalDraft={preserveWithdrawalDraft} onChanged={reloadAfterWithdrawal} onClose={() => setWithdrawnOpen(false)} />}
      {!readingMode && !selectedChapter && targetLength.nearLimit && <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        {t('spaceRemaining', { count: targetLength.remaining })}
        {draftCanSplit && paragraphSpans.length > 1 && !chapterHeadings.length && (
          <Button size="sm" variant="outline" disabled={busy || isRefining || isEvaluating}
            onClick={() => setChoosingSplit(value => !value)}>{t(choosingSplit ? 'cancelSplitSelection' : 'chooseSplit')}</Button>
        )}
      </div>}
      {!readingMode && isSplitting && <p role="status" className="text-sm">{t('reviewingSplit')}</p>}
      {!readingMode && busy && !isSplitting && <ProgressStatus compact label={statusLabel} activeText={!!draftText && !isSaving}
        hint={statusHint} />}
      {!readingMode && !busy && !isSplitting && isReconnectingTakeover && <ProgressStatus compact label={tGeneration('reconnecting')} activeText={!!draftText}
        hint={t('streamingHint')} />}
      {(selectedChapter?.review_status === 'skipped' || selectedChapter?.review_status === 'unverified') &&
        <p role="status" className="py-2 text-sm text-amber-700 dark:text-amber-300">{t('savedWithoutReview')}</p>}
      {requirementChecklist && <RequirementChecklistDialog key={requirementChecklist.checklist.version} {...requirementChecklist} onFinish={supplement => {
        setRequirementChecklist(null)
        if (!supplement || !visibleSourceId) return
        if (supplement.items.length) requirementSupplements.current.set(visibleSourceId, supplement)
        else requirementSupplements.current.delete(visibleSourceId)
        void runEvaluation(visibleText, selectedChapter, undefined, undefined, selectedChapter ? 'critique' : 'save')
      }} />}
      {scopeToLocate && <InstructionScopeDialog content={scopeToLocate.target.content} quote={scopeToLocate.quote} onFinish={finishScopeLocation} />}
      {splitPreview && draft && <AlertDialog open onOpenChange={open => { if (!open) setSplitPreview(null) }}>
        <AlertDialogContent className="max-h-[90dvh] overflow-auto sm:max-w-2xl">
          <AlertDialogTitle>{t('splitPreview')}</AlertDialogTitle>
          <AlertDialogDescription>{t(splitPreview.confirmUnreviewed ? 'confirmUnreviewedSave' : 'splitDescription')}{splitPreview.partition.removedHeading && ` ${t('splitDropsHeading')}`}</AlertDialogDescription>
          <div className="grid gap-3 sm:grid-cols-2">
            {[splitPreview.partition.first, splitPreview.partition.next].map((part, index) => (
              <section key={index} className="min-w-0 rounded-lg border p-3">
                <h3 className="mb-2 text-sm font-medium">{t(index ? 'splitNextDraft' : 'chapterSequence', { sequence: (draft.sequence + index).toLocaleString(locale) })}</h3>
                <div tabIndex={0} className="max-h-[24dvh] overflow-auto whitespace-pre-wrap break-words text-sm">{part}</div>
              </section>
            ))}
          </div>
          {splitPreview.feedback && <p role="alert" className="whitespace-pre-wrap text-sm text-rose-700 dark:text-rose-300">{splitPreview.feedback}</p>}
          {!!splitPreview.issues?.length && <ul className="list-disc space-y-1 pl-5 text-sm">
            {[...new Set(splitPreview.issues)].map(issue => <li key={issue}>{issue}</li>)}
          </ul>}
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setSplitPreview(splitPreview.confirmUnreviewed ? { ...splitPreview, confirmUnreviewed: false } : null)}>{t('cancel')}</Button>
            {splitPreview.feedback && !splitPreview.confirmUnreviewed && <>
              <Button variant="outline" onClick={() => { setSplitPreview(null); setChoosingSplit(false); openDraftEditor() }}>{t('editDraft')}</Button>
              <Button variant="outline" onClick={() => setSplitPreview({ ...splitPreview, confirmUnreviewed: true })}>{t('directSave')}</Button>
            </>}
            <Button variant={splitPreview.confirmUnreviewed ? 'destructive' : 'default'} disabled={busy || isEvaluating || isRefining || !!conflictDialog}
              onClick={() => void confirmSplit()}>{t(splitPreview.confirmUnreviewed ? 'confirmSaveWithoutReview' : 'confirmSplit')}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}
      <AlertDialog open={confirmUnreviewed !== null} onOpenChange={open => { if (!open) setConfirmUnreviewed(null) }}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('directSave')}</AlertDialogTitle>
          <AlertDialogDescription>{t('confirmUnreviewedSave')}</AlertDialogDescription>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirmUnreviewed(null)}>{t('cancel')}</Button>
            <Button variant="destructive" onClick={confirmDirectSave}>{t('confirmSaveWithoutReview')}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {currentStage && <div role="status" className="space-y-1 text-xs text-amber-800">
        <span>{t('stageProgress', { completed: currentStage - 1, stage: currentStage })}</span>
        <div className="h-1.5 overflow-hidden rounded-full bg-amber-100"><div className="h-full bg-amber-600 transition-all" style={{ width: `${((currentStage - 1) / 3) * 100}%` }} /></div>
      </div>}
      {!busy && memoryUpdate && (
        <div role="status" className={`flex flex-wrap items-center gap-2 text-sm ${memoryUpdate.status === 'complete' ? 'text-emerald-700' : 'text-amber-800'}`}>
          {memoryUpdate.status === 'complete' ? <Check aria-hidden="true" className="h-4 w-4" /> : <Loader2 aria-hidden="true" className={`h-4 w-4 ${memoryUpdate.status === 'pending' ? 'animate-spin' : ''}`} />}
          <span>{memoryUpdate.status === 'complete' ? t('memorySaved') : memoryUpdate.status === 'failed' ? t('memoryFailed') : memoryStuck ? t('memoryStuck') : memoryUpdate.rebuilding ? t(refill ? 'refillMemoryRebuilding' : 'withdrawalRebuilding') : t('memoryPending')}</span>
          {memoryUpdate.pendingSequence && !memoryStuck && (
            <span>{t(memoryUpdate.jobStatus === 'running' ? 'memoryProcessingChapter'
              : memoryUpdate.jobStatus === 'retry' ? 'memoryRetryingChapter' : 'memoryQueuedChapter',
            { chapter: memoryUpdate.pendingSequence, total: memoryUpdate.sequence })}</span>
          )}
          {memoryBlockedSequence && (
            <span>{t('memoryBlockedChapter', { chapter: memoryBlockedSequence })}</span>
          )}
          {memoryUpdate.status === 'failed' && memoryUpdate.errorSummary && (
            <span className="basis-full text-xs text-amber-700">
              {memoryUpdate.failureCategory === 'conflict'
                ? t('memoryConflictDetail', { detail: memoryUpdate.errorSummary })
                : t('memoryTransientDetail', { detail: memoryUpdate.errorSummary })}
            </span>
          )}
          {memoryUpdate.status === 'failed' && <><Button size="sm" variant="outline" onClick={() => void retryMemory()}>{t('retryMemory')}</Button>
            {canSkipMemory && <Button size="sm" variant="ghost" onClick={() => setSkipMemoryOpen(true)}>{t('forceSkipMemory')}</Button>}
            {memoryUpdate.rebuilding && memoryUpdate.failedSequence && <Button size="sm" variant="outline" onClick={async () => {
              await openChapter(memoryUpdate.failedSequence!)
              requestAnimationFrame(() => document.getElementById('revision-instruction')?.focus())
            }}>{t('withdrawalOpenFailedChapter')}</Button>}</>}
          {memoryStuck && <Button size="sm" variant="outline" onClick={() => void wakeMemory()}>{t('wakeMemory')}</Button>}
          {memoryStuck && canSkipMemory && <Button size="sm" variant="ghost" onClick={() => setSkipMemoryOpen(true)}>{t('forceSkipMemory')}</Button>}
        </div>
      )}
      {!busy && !draft && notice && <p role="alert" className="text-sm text-amber-800">{notice}</p>}

      {!busy && draft && (saveError || notice) && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <p role="alert" className="text-sm leading-relaxed text-amber-900">
            {(() => {
              const msg = saveError || notice
              if (msg.includes('https://atang-sp.run.place')) {
                const parts = msg.split('https://atang-sp.run.place')
                return (
                  <>
                    {parts[0]}
                    <a
                      href="https://atang-sp.run.place"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium underline underline-offset-2 hover:text-amber-950"
                    >
                      https://atang-sp.run.place
                    </a>
                    {parts[1]}
                  </>
                )
              }
              return msg
            })()}
          </p>
          <div className="flex flex-wrap gap-2">
            {draft.syncChoiceRequired ? <Button onClick={() => void resaveCloudDraft()}>{t('retrySave')}</Button> : saveError ? <>
              <Button onClick={() => void retryDraftSave()}>{retryNeedsReview ? t('reviewAndSave') : t('retrySave')}</Button>
              {retryNeedsReview && <Button variant="outline" onClick={() => void handleDirectSave()}><Save className="h-4 w-4" />{t('directSave')}</Button>}
            </> : <Button disabled={generationBlocked || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed'} onClick={() => void (stageProgress(draft.prompt, draft.instruction_state) ? handleMultiStage(draft) : handleGenerate(true))}><RotateCcw aria-hidden="true" className="h-4 w-4" />{stageProgress(draft.prompt, draft.instruction_state) && !advanced ? t('resumeStage') : draftText.trim() ? t('continueChapter') : t('retryChapter')}</Button>}
            {!!draftText && <Button variant="outline" onClick={() => void copyDraft()}><Copy aria-hidden="true" className="h-4 w-4" />{copied ? t('copied') : t('copyText')}</Button>}
            {!saveError && !confirmDiscard && <Button variant="ghost" onClick={() => void discardDraft()}>{t('discardDraft')}</Button>}
            {!saveError && confirmDiscard && (
              <span className="flex items-center gap-2 text-sm">
                <span className="text-stone-500">{t('confirmDiscard')}</span>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDiscard(false)}>{t('cancel')}</Button>
                <Button variant="destructive" size="sm" onClick={() => void discardDraft()}>{t('discard')}</Button>
              </span>
            )}
          </div>
        </section>
      )}

      {(selectedChapter || draft) && (
        <article
          key={selectedChapter?.id || 'draft'}
          className={`chapter-enter min-h-72 rounded-2xl border px-5 py-8 shadow-sm sm:px-10 sm:py-10 transition-colors ${
            theme === 'night'
              ? 'bg-[#181615] border-stone-800 text-stone-200 shadow-stone-950/40'
              : theme === 'eye'
              ? 'bg-[#f4f8f3] border-emerald-200/50 text-stone-900 shadow-emerald-950/5'
              : 'bg-[#fffdf9] border-stone-200/60 text-stone-900 shadow-stone-900/5'
          }`}
        >
          <div className={`mb-8 border-b pb-5 text-center ${theme === 'night' ? 'border-stone-800' : 'border-stone-200/70'}`}>
            <p className={`mb-2 text-xs tracking-[0.25em] ${theme === 'night' ? 'text-stone-500' : 'text-stone-400'}`}>
              {t('chapterLabel', { sequence: (selectedChapter?.sequence || draft?.sequence || 0).toLocaleString(locale) })}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-3">
              <h2 className={`min-w-0 break-words text-xl font-semibold ${theme === 'night' ? 'text-stone-100' : 'text-stone-800'}`}>
                {selectedChapter?.title || t('chapterSequence', { sequence: (selectedChapter?.sequence || draft?.sequence || 0).toLocaleString(locale) })}
              </h2>
              {selectedChapter && <DropdownMenu modal={false}>
                <DropdownMenuTrigger aria-label={t('withdrawalChapterMenu')} disabled={!draftReady || busy || !selectedChapter.content}
                  className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-stone-200/50 focus-visible:ring-2 disabled:opacity-50">
                  <Ellipsis aria-hidden="true" className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto">
                  <DropdownMenuItem variant="destructive" onClick={() => setWithdrawalTarget(selectedChapter)}>{t('withdrawChapter')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>}
            </div>
            {paragraphCommentsList.length > 0 && (
              <div className="mt-3 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => setShowInlineComments(prev => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                    showInlineComments
                      ? 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200'
                      : 'bg-stone-100 border-stone-200 text-stone-600 dark:bg-stone-800 dark:border-stone-700 dark:text-stone-400'
                  }`}
                >
                  <MessageSquareQuote className="w-3.5 h-3.5 text-amber-500" />
                  <span>{tCritic('toggleInlineComments')} ({paragraphCommentsList.length})</span>
                  <span className="text-[11px] opacity-75">
                    {showInlineComments ? `· ${tCritic('hideInlineComments')}` : `· ${tCritic('showInlineComments')}`}
                  </span>
                </button>
                {showInlineComments && (
                  <button
                    type="button"
                    onClick={() => setInlineCommentsCollapsed(prev => !prev)}
                    className="ml-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300 transition-colors"
                  >
                    {inlineCommentsCollapsed ? <UnfoldVertical className="w-3.5 h-3.5" /> : <FoldVertical className="w-3.5 h-3.5" />}
                    <span>{inlineCommentsCollapsed ? t('expandNotes') : t('collapseNotes')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          {suggestionStatus && <p role="status" className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">{suggestionStatus}</p>}
          {suggestionError && paragraphEditor?.id !== visibleSourceId && <p role="alert" className="mb-4 text-sm text-rose-700 dark:text-rose-300">{suggestionError}</p>}
          {!selectedChapter && draft && patchError && <p role="alert" className="mb-3 text-sm text-rose-700 dark:text-rose-300">{patchError}</p>}
          {!selectedChapter && draft && patchUndo?.after.id === draft.id && (
            <div className="mb-4 space-y-2 rounded-lg border p-3 text-sm">
              {patchUndo.echo && <details>
                <summary className="cursor-pointer">{t('draftEchoRemoved')}</summary>
                <blockquote className="mt-2 whitespace-pre-wrap break-words">{patchUndo.echo.expected}</blockquote>
              </details>}
              <Button type="button" variant="outline" size="sm" disabled={busy || isRefining || !!conflictDialog} onClick={undoDraftPatch}>{t('draftPatchUndo')}</Button>
            </div>
          )}
          {!selectedChapter && draft && patchPreview?.source.id === draft.id && (
            <section aria-label={t('draftPatchPreview')} className="mb-4 space-y-3 rounded-lg border p-3 text-sm">
              <h3 className="font-semibold">{t('draftPatchPreview')}</h3>
              <div><p className="text-xs">{t('original')}</p><blockquote className="whitespace-pre-wrap break-words">{patchPreview.patch.expected}</blockquote></div>
              <label htmlFor="draft-patch-replacement">{t('suggestedReplacement')}</label>
              <Textarea id="draft-patch-replacement" rows={3} maxLength={50000} value={patchPreview.patch.replacement}
                onChange={event => {
                  const replacement = event.target.value
                  setPatchPreview(current => current && { ...current, patch: { ...current.patch, replacement } })
                }} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy || isRefining || !!conflictDialog || patchPreview.patch.expected === patchPreview.patch.replacement}
                  onClick={confirmDraftPatch}>{t('replaceSelection')}</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => { setPatchPreview(null); setPatchError('') }}>{t('cancel')}</Button>
              </div>
            </section>
          )}
          <div ref={proseRef} className={`prose max-w-none prose-p:indent-8 ${
            theme === 'night' ? 'prose-invert text-stone-300' : 'prose-stone'
          } ${
            fontSize === 'sm'
              ? 'prose-p:text-base prose-p:leading-relaxed'
              : fontSize === 'lg'
              ? 'prose-p:text-xl prose-p:leading-loose'
              : 'prose-p:text-lg prose-p:leading-loose'
          }`}>
            {selectedChapter && !selectedChapter.content ? (chapterLoadError ? (
              <div role="alert" className="not-prose flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <span>{t('chapterLoadFailed')}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => setChapterRetryNonce(n => n + 1)}>{t('retryLoadChapter')}</Button>
              </div>
            ) : <p role="status">…</p>) : !selectedChapter && draft && editingDraft ? <>{draftCheckpointStatus}<Textarea
              id="draft-editor"
              aria-label={t('editDraftAria')}
              value={draftText}
              disabled={isSaving || isGenerating}
              onChange={event => {
                invalidateDraftReview()
                const content = event.target.value
                const current = liveDraft.current
                if (current) {
                  setRound(null)
                  const stage = stageProgress(current.prompt, current.instruction_state)
                  const instructionState = stage ? { ...current.instruction_state, stage } : current.instruction_state
                  installDraft({ ...current, content, prompt: legacyPromptInstruction(current.prompt) ?? '',
                    instruction_state: relocateInstructionState(instructionState, current.content, content), localDirty: true })
                }
                setNotice(t('draftEdited'))
              }}
              rows={18} maxLength={MAX_CHAPTER_LENGTH} className="min-h-96 w-full bg-white text-base leading-relaxed text-stone-900"
            /></> : renderedParagraphs.length === 0 ? (
              <MemoizedMarkdown content={renderedVisibleText} />
            ) : (
              renderedParagraphs.map((paragraph, index) => {
                const pNum = index + 1
                const pComments = commentsByParagraph.get(pNum) || []
                const pRules = ruleSuggestions.get(pNum)
                const hasComments = pComments.length > 0
                const hasBlocking = pComments.some(c => c.severity === 'blocking')
                const hasMajor = pComments.some(c => c.severity === 'major')
                const scores = currentParagraphVersions[pNum]
                const editor = paragraphEditor?.id === visibleSourceId && paragraphEditor?.number === pNum ? paragraphEditor : null
                const assessment = paragraphAssessment?.target.number === pNum && paragraphTargetIsCurrent(paragraphAssessment.target) ? paragraphAssessment.assessment : undefined
                const comparison = paragraphCandidate?.target.number === pNum && paragraphTargetIsCurrent(paragraphCandidate.target) ? paragraphCandidate : undefined
                const paragraphDisabled = busy || isEvaluating || rewriteBusy || !!conflictDialog
                const span = paragraphSpans[index]
                const firstHeading = !selectedChapter ? chapterHeadings[0] : undefined
                const heading = firstHeading && span && firstHeading.start >= span.start && firstHeading.start < span.end ? firstHeading : undefined

                return (
                  <div key={pNum} className="relative group/paragraph my-3" data-paragraph-block={pNum}>
                    {choosingSplit && draftCanSplit && span && index > 0 && !chapterHeadings.length && (
                      <Button type="button" variant="outline" size="sm" className="not-prose mb-2" disabled={paragraphDisabled || isRefining}
                        onClick={() => openSplit(span.start)}>{t('splitAtParagraph')}</Button>
                    )}
                    <div
                      id={`novel-paragraph-${pNum}`}
                      data-paragraph={pNum}
                      className={`transition-colors duration-300 rounded ${
                        hasComments && showInlineComments
                          ? hasBlocking
                            ? 'border-l-2 border-rose-500 pl-3 bg-rose-500/5'
                            : hasMajor
                            ? 'border-l-2 border-amber-500 pl-3 bg-amber-500/5'
                            : 'border-l-2 border-sky-400 pl-3 bg-sky-500/5'
                          : ''
                      }`}
                    >
                      <MemoizedMarkdown content={paragraph} />
                    </div>

                    {heading && draft && <aside className="not-prose mt-2 space-y-2 rounded-lg border border-amber-300 p-3 text-sm" aria-label={t('chapterBoundaryNotice')}>
                      <p>{t('chapterBoundaryNotice')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={paragraphDisabled || isRefining}
                          onClick={() => removeChapterHeading(heading)}>{t('keepInChapter', { sequence: draft.sequence.toLocaleString(locale) })}</Button>
                        {draftCanSplit && <Button type="button" variant="outline" size="sm" disabled={paragraphDisabled || isRefining}
                          onClick={() => openSplit(heading.start)}>{t('moveToNextChapter', { sequence: (draft.sequence + 1).toLocaleString(locale) })}</Button>}
                      </div>
                    </aside>}
                    {(showParagraphTools || scores || hasComments || editor) && <div className="not-prose mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-600 dark:text-stone-400">
                      <span>{scores ? tCritic('currentScore', { score: scores.current.score }) : tCritic('unscored')}</span>
                      {scores && scores.best.text !== scores.current.text && <span>{tCritic('bestScore', { score: scores.best.score })}</span>}
                      {!editor && <button type="button" disabled={paragraphDisabled || isRefining} className="underline underline-offset-2 disabled:opacity-50"
                        onClick={() => openParagraphEditor(pNum, pComments[0])}>{tCritic('openParagraph', { number: pNum })}</button>}
                    </div>}

                    {editor && <ParagraphRevisionPanel number={pNum} score={scores?.current.score} bestScore={scores?.best.score}
                      canRestore={!!scores && scores.best.text !== scores.current.text} assessment={assessment} comparison={comparison}
                      instruction={paragraphInstruction} error={suggestionError} pending={paragraphPending} disabled={paragraphDisabled || (isRefining && !paragraphPending)}
                      hasSuggestion={!!editor.comment} onInstruction={setParagraphInstruction}
                      onScore={() => void scoreParagraph(pNum)} onRefine={() => void refineParagraph(pNum, paragraphInstruction.trim(), editor.comment)}
                      onRecheck={() => { if (comparison) void runParagraphOperation(comparison.target, (signal, checkActive) => recheckParagraph(comparison, signal, checkActive)) }}
                      onAdopt={() => { if (comparison && !comparison.applied) void runParagraphOperation(comparison.target, (signal, checkActive) => applyParagraphRevision(comparison, signal, checkActive)) }}
                      onRestore={() => previewBestParagraph(pNum)} onCancel={() => refinementController.current?.abort()}
                      onClose={() => { setParagraphEditor(null); setParagraphCandidate(null); setSuggestionError('') }} />}

                    {!!pRules?.length && <details className="not-prose mt-2 rounded-lg border px-3 py-2 text-xs">
                      <summary className="cursor-pointer font-medium">{t('draftRuleSuggestions', { count: pRules.length })}</summary>
                      <ul className="mt-2 space-y-2">
                        {pRules.map(({ kind, description, patch }) => <li key={`${patch.ruleId}-${patch.start}`} className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p>{kind === 'duplicate' ? t('draftRuleDuplicate') : kind === 'date' ? t('draftRuleDate') : locale.startsWith('zh') ? description : t('draftRuleStyle')}</p>
                            <blockquote className="whitespace-pre-wrap break-words">{patch.expected}</blockquote>
                          </div>
                          <Button type="button" variant="outline" size="sm" disabled={isRefining || !!conflictDialog}
                            onClick={() => openDraftPatch(patch)}>{t('draftPatchPreview')}</Button>
                        </li>)}
                      </ul>
                    </details>}

                    {showInlineComments && hasComments && (
                      <div className="not-prose my-3 space-y-2.5">
                        {pComments.map((comment, cIdx) => (
                          <InlineReviewCard
                            key={`inline-cr-${pNum}-${cIdx}`}
                            comment={comment}
                            commentIndex={cIdx}
                            isCollapsedAll={inlineCommentsCollapsed}
                            theme={theme}
                            disabled={paragraphDisabled || isRefining}
                            onApplySuggestion={comment => refineParagraph(comment.paragraph, '', comment, true)}
                            onEditParagraph={comment => openParagraphEditor(comment.paragraph, comment)}
                            onPreviewReplacement={!selectedChapter && draft ? openCommentPatch : undefined}
                            onLocateQuote={(p) => {
                              const target = document.getElementById(`novel-paragraph-${p}`)
                              if (target) {
                                target.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                target.classList.add('bg-amber-200/60', 'dark:bg-amber-800/60')
                                window.setTimeout(() => target.classList.remove('bg-amber-200/60', 'dark:bg-amber-800/60'), 2500)
                              }
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
          {!selectedChapter && draft && !busy && <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => setEditingDraft(value => !value)}>{editingDraft ? t('finishEditing') : t('editDraft')}</Button>}
          {editSelection && !rewritePreview && !busy && <div role="toolbar" aria-label={t('selectionToolbar')}
            onMouseDown={event => event.preventDefault()}
            className="fixed z-40 flex max-w-[calc(100vw-16px)] items-center gap-1 rounded-xl border border-amber-200 bg-white p-1.5 shadow-xl"
            style={{ left: editSelection.x, top: editSelection.y, transform: 'translateX(-50%)' }}>
            <button type="button" disabled={!editSelection.span || rewriteBusy} onClick={() => void startSelectionRewrite('pressure')} className="rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-amber-50 disabled:opacity-40">{t('increasePressure')}</button>
            <button type="button" disabled={!editSelection.span || rewriteBusy} onClick={() => void startSelectionRewrite('sensory')} className="rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-amber-50 disabled:opacity-40">{t('addSensory')}</button>
            <button type="button" disabled={!editSelection.span || rewriteBusy} onClick={() => void startSelectionRewrite('show')} className="rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-amber-50 disabled:opacity-40">{t('showNotTell')}</button>
            <button type="button" aria-label={t('closeToolbar')} onClick={() => { setEditSelection(null); setRewriteError('') }} className="rounded-lg px-1.5 py-1 text-xs text-stone-500 hover:bg-stone-100">✕</button>
          </div>}
          {!selectedChapter && busy && !draftText && <div className="space-y-4" aria-hidden="true">
            {[100, 92, 97, 78].map(width => <div key={width} className="writing-skeleton h-3 rounded" style={{ width: `${width}%` }} />)}
          </div>}
          {!selectedChapter && isGenerating && !!draftText && <span aria-hidden="true" className="writing-dot mt-3 inline-block h-5 w-1 rounded-full bg-amber-600" />}
          {visibleText && !isGenerating && (
            <div className={`mt-8 pt-4 border-t flex justify-end ${theme === 'night' ? 'border-stone-800' : 'border-stone-200/50'}`}>
              <Button variant="ghost" size="sm" className={theme === 'night' ? 'text-stone-500 hover:text-stone-300' : 'text-stone-400 hover:text-stone-600'} onClick={() => setIsFeedbackOpen(true)}>
                <MessageSquare className="h-4 w-4 mr-1.5" />
                {t('feedback')}
              </Button>
            </div>
          )}
        </article>
      )}

      {!readingMode && !selectedChapter && polish && draft?.id === polish.source.id &&
        draftText === polish.source.content && draftVersion.current === polish.source.version && (
        <details className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-stone-900">
          <summary className="cursor-pointer text-sm font-medium">{t('polishPreview')}</summary>
          <div className="mt-3 space-y-3">
            <ChapterRevisionDiff before={polish.source.content} after={polish.patch.replacement} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setPolish(null)}>{t('keepDraft')}</Button>
              <Button type="button" size="sm" disabled={busy || generationBlocked || isEvaluating || isRefining || rewriteBusy || !!conflictDialog || !!rewritePreview}
                onClick={() => {
                  if (reviewAndSaveInFlight.current) return
                  try {
                    commitDraftPatch(polish.source, polish.patch)
                    setNotice(tCritic('comparisonApplied'))
                  } catch {
                    setNotice(t('sourceChanged'))
                  }
                }}>{t('adoptPolish')}</Button>
            </div>
          </div>
        </details>
      )}

      {!readingMode && (isImmersive || !showRevisionForm) && rewriteFeedback}
      {!readingMode && repairSession && <section id="repair-steps" tabIndex={-1} aria-label={t('repairBatch')}
        className="space-y-2 rounded-xl border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between">
          <strong>{t('repairBatch')}</strong>
          {issueRepairPending ? <Button size="sm" onClick={() => rewriteRequest.current?.abort()}>{t('refineStop')}</Button>
            : <Button size="sm" variant="ghost" onClick={() => setRepairSession(null)}>{t('close')}</Button>}
        </div>
        {repairSession.rows.map((row, index) => {
          const [code, id] = row.error?.split('|') ?? []
          const message = code === 'TARGET_NOT_UNIQUE' ? t('revisionChooseParagraph') : code === 'OVERLAPPING_DRAFT_PATCH' ? t('repairOverlap')
            : code === 'NO_CHANGE' ? t('refineNoChange') : code === 'SOURCE_CHANGED' ? t('revisionSourceChanged')
            : code === 'REFINE_CONTEXT_PENDING' ? t('contextPending') : code === 'PATCH_TOO_LARGE' ? t('refineTooLarge')
            : code === 'REFINE_TIMEOUT' || code?.includes('timeout') ? t('refineTimeout') : code === 'CANCELLED' ? t('revisionCancelled') : t('refineFailed')
          const change = (value: Partial<RepairRow>) => setRepairSession({ ...repairSession,
            rows: repairSession.rows.map((item, i) => i === index ? { ...item, ...value } : item) })
          const span = row.first && refineParagraphSpan(repairSession.content, row.first, row.last)
          return <div key={index} className="space-y-1 break-words border-t pt-2">
            <p>{index + 1}. {row.issue.evidence || row.issue.feedback}</p>
            <p role="status">{row.patch ? t('repairCandidate') : row.pending ? t('reviewIssueWorking') : row.error ? message : ''}
              {id && t('requestRef', { id })}</p>
            {!row.patch && !issueRepairPending && <div className="flex flex-wrap items-center gap-2">
              <label>{t('repairStart')} <input type="number" min={1} className="w-20 rounded border p-1" value={row.first ?? ''}
                onChange={e => change({ first: Number(e.target.value) || undefined, last: undefined })} /></label>
              <label>{t('repairEnd')} <input type="number" min={row.first ?? 1} className="w-20 rounded border p-1" value={row.last ?? row.first ?? ''}
                onChange={e => change({ last: Number(e.target.value) || undefined })} /></label>
              <Button size="sm" variant="outline" disabled={!span || rewriteBusy || busy || rewritePreview?.reviewStatus === 'checking'}
                onClick={() => void repairReviewIssue([], rewritePreview ?? undefined, index)}>{t('repairRetry')}</Button>
              {span && <blockquote className="max-h-32 w-full overflow-y-auto whitespace-pre-wrap border-l-2 pl-2">{repairSession.content.slice(span.start, span.end)}</blockquote>}
            </div>}
          </div>
        })}
      </section>}
      {!readingMode && rewritePreview && <section ref={rewritePreviewRef} tabIndex={-1} aria-label={t(rewritePreview.wholeChapter ? 'chapterRevisionPreview' : 'rewritePreview')} className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h3 className="text-sm font-semibold text-amber-950">{t(rewritePreview.wholeChapter ? 'chapterRevisionPreview' : 'rewritePreview')}</h3>
        {rewritePreview.wholeChapter ? <>
          <ChapterRevisionDiff before={rewritePreview.selection.text} after={rewritePreview.replacement} />
          {rewritePreview.historicalScore !== undefined &&
            <p className="text-sm">{tCritic('bestScore', { score: rewritePreview.historicalScore })} · {tCritic('historicalScore')}</p>}
          {rewritePreview.reviewStatus === 'checking' && <Button variant="outline" size="sm" onClick={() => {
            rewriteReviewRequest.current?.abort()
            setRewritePreview({ ...rewritePreview, reviewStatus: 'failed' })
          }}>{t('cancelReview')}</Button>}
          <ChapterRevisionReview content={rewritePreview.replacement} instruction={rewritePreview.instruction}
            review={rewritePreview.review} status={rewritePreview.reviewStatus ?? 'failed'} canApply={canApplyRewrite}
            busy={rewriteBusy || busy} editable={!rewritePreview.restoreVersionId}
            error={rewritePreview.reviewError} onRetry={() => void reviewRewrite(rewritePreview)}
            onRepair={repair => void repairReviewIssue([repair], rewritePreview)}
            onEdit={(text, paragraph) => {
              const span = paragraph === undefined ? null : refineParagraphSpan(rewritePreview.replacement, paragraph)
              if (paragraph !== undefined && !span) return false
              return replaceRevisionCandidate(rewritePreview, span ? replaceSourceSpan(rewritePreview.replacement, span, text) : text.trim())
            }}
            onClarify={decision => {
              const instruction = [rewritePreview.instruction, t('revisionClarification', { decision: decision.trim() })].filter(Boolean).join('\n')
              const applied = replaceRevisionCandidate(rewritePreview, rewritePreview.replacement, instruction)
              if (applied) setRevisionInstruction(instruction)
              return applied
            }}
            onRetryMemory={memoryUpdate?.status === 'failed' ? () => void retryMemory() : undefined}
          />
        </> : <div className="max-h-[50vh] overflow-y-auto rounded-lg bg-white p-3">
          <InlineDiff before={rewritePreview.selection.text} after={rewritePreview.replacement} theme="paper" />
        </div>}
        {selectedChapter && selectedChapter.id === rewritePreview.selection.segmentId && selectedChapter.sequence < latestSequence &&
          rewritePreview.selection.span && <RevisionImpact
            storyId={storyId}
            segmentId={selectedChapter.id}
            expectedContent={rewritePreview.selection.source}
            text={replaceSourceSpan(rewritePreview.selection.source, rewritePreview.selection.span, rewritePreview.replacement)}
          />}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy || rewriteBusy || !canApplyRewrite} onClick={() => void applySelectionRewrite()}>
            {rewriteBusy ? t('replacing') : t(rewritePreview.wholeChapter ? 'revisionAdopt' : 'adoptSelection')}
          </Button>
          {rewritePreview.wholeChapter && !rewritePreview.selection.segmentId && !canApplyRewrite && <Button type="button" variant="outline"
            disabled={busy || rewriteBusy} onClick={() => void applySelectionRewrite(true)}>{t('revisionUseInDraft')}</Button>}
          {rewritePreview.wholeChapter && <Button type="button" variant="outline" disabled={busy || rewriteBusy}
            onClick={() => parkRewrite(rewritePreview)}>{t('revisionPark')}</Button>}
          {rewritePreview.wholeChapter && rewritePreview.previous && <Button type="button" variant="outline" disabled={busy || rewriteBusy}
            onClick={() => {
              const previous = rewritePreview.previous!
              if (!previous.reviewRepair) setRevisionInstruction(previous.instruction)
              void reviewRewrite({ ...rewritePreview, ...revisionCandidate(previous), previous: revisionCandidate(rewritePreview) })
            }}>{t('revisionPreviousCandidate')}</Button>}
          {!rewritePreview.restoreVersionId && !rewritePreview.reviewRepair && <Button type="button" variant="outline" disabled={busy || rewriteBusy} onClick={() => {
            returnToRevisionInstruction.current = true
            if (rewritePreview.wholeChapter) {
              setRevisionInstruction(rewritePreview.instruction)
              parkRewrite(rewritePreview, true)
            } else {
              setEditSelection(rewritePreview.selection)
              closeRewrite()
            }
          }}>{t(rewritePreview.wholeChapter ? 'continueRevision' : 'adjustSelectionInstructions')}</Button>}
          <Button type="button" variant="outline" disabled={busy || rewriteBusy} onClick={() => { removeParkedRevision(rewritePreview.parkedId); closeRewrite() }}>{t('cancel')}</Button>
        </div>
      </section>}

      {!readingMode && selectedChapter && <nav aria-label={t('chapterNavigation')} className="flex items-center justify-between">
        <Button variant="outline" disabled={busy || directoryBusy || (selectedChapter.sequence <= 1 || (segments.length === chapterCount && selectedChapter.id === segments[0]?.id))} onClick={() => void moveChapter('previous', selectedChapter.sequence)}><ChevronLeft aria-hidden="true" className="h-4 w-4" />{t('previous')}</Button>
        <span className="text-sm text-stone-500">{selectedChapter.sequence} / {latestSequence}</span>
        <Button variant="outline" disabled={busy || directoryBusy || selectedChapter.sequence >= latestSequence} onClick={() => void moveChapter('next', selectedChapter.sequence)}>{t('next')}<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
      </nav>}
      {!refill && draftReady && !chapterCount && !draft && !busy && <div className="rounded-2xl border border-dashed border-stone-300 p-12 text-center text-stone-500">{t('emptyStory')}</div>}

      {/* 历史章节阅读提示 */}
      {!readingMode && !isLatestChapter && !draft && !showStudioForPast && (
        <div className={`mt-6 rounded-2xl border p-5 text-center transition-colors ${
          theme === 'night'
            ? 'bg-[#181615] border-stone-800 text-stone-300'
            : theme === 'eye'
            ? 'bg-[#f4f8f3] border-emerald-200/70 text-stone-700'
            : 'bg-stone-50 border-stone-200 text-stone-600'
        }`}>
          <p className="text-sm mb-3">{t('pastReading', { current: selectedChapter?.sequence?.toLocaleString(locale), count: chapterCount.toLocaleString(locale) })}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void openChapter(latestSequence)}
              className="gap-1"
            >
              {t('goLatest', { sequence: latestSequence.toLocaleString(locale) })}
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowStudioForPast(true)}
              className="text-xs text-stone-400 hover:text-stone-600"
            >
              {t('planHere')}
            </Button>
          </div>
        </div>
      )}

      {/* 沉浸式文末创作区 (Inline Studio Section) */}
      {!readingMode && !refillClosed && (isLatestChapter || draft || showStudioForPast || !chapterCount) && (
        <div className={`mt-8 rounded-2xl border p-4 sm:p-6 shadow-xs transition-colors ${
          theme === 'night'
            ? 'border-stone-800 bg-[#1c1917] text-stone-200'
            : theme === 'eye'
            ? 'border-emerald-200/70 bg-[#f4f8f3] text-stone-900'
            : 'border-stone-200/90 bg-white text-stone-900'
        }`}>
          {(() => {
            const activeOriginalGoal = draft && !draft.instruction_state?.chapterGoalCleared
              ? legacyPromptInstruction(draft.prompt) || recoveredGoalByDraftId[draft.id] || ''
              : ''
            const activeLocalDirections = draft ? [
              ...draft.prompt_request_ids.filter(id => draft.instruction_state?.continuationThroughEnd?.includes(id) ||
                draft.instruction_state?.unfinishedContinuation === id).map(id => continuationTextByRequestId[id]).filter(Boolean),
              ...(draft.instruction_state?.revisions ?? []).filter(rev => rev.range === 'chapter').map(rev => rev.text),
            ] : []
            const constraintCount = Number(Boolean(activeOriginalGoal)) + activeLocalDirections.length + Number(Boolean(activeChapterPlan))
            const hasStagedProgress = Boolean(draft && stageProgress(draft.prompt, draft.instruction_state))
            const primaryStudioAction = selectPrimaryStudioAction({
              isGenerating,
              hasDraft: Boolean(draft),
              hasDraftProse,
              hasSaveError: Boolean(saveError),
              syncChoiceRequired: Boolean(draft?.syncChoiceRequired),
              isStaged: hasStagedProgress && !advanced,
              hasContinuationInput: Boolean(instruction.trim()) || Boolean(generationStatus.notice && !currentEvalResult),
              needsRevision: Boolean(currentEvalResult?.needsRevision),
              reviewComplete: currentEvalResult?.reviewStatus === 'complete',
              saveReviewReady: Boolean(currentEvalResult?.saveReviewReady),
            })
            const primaryDisabled = rewriteBusy || isRefining || isEvaluating || (!!refill && !memoryReady) || busy || Boolean(conflictDialog) || !draftReady || !!chapterHeadings.length || (!saveError && (generationBlocked || !memoryReady))
            const runWritingAction = () => draft ? (saveError ? void retryDraftSave() : hasStagedProgress ? void handleMultiStage(draft) : void handleGenerate(true)) : !refill && !allocatedSequence && !advanced && !isImmersive ? void handleMultiStage() : void handleGenerate()

            if (isImmersive) return (
          <div className="space-y-3">
            {/* Immersive mode: simplified instruction + actions */}
            {plotSuggestions.length > 0 && !busy && (
              <div className="flex flex-wrap gap-2">
                <span className="text-[10px] uppercase text-stone-400 font-semibold tracking-wider self-center mr-1">{t('inspiration')}</span>
                {plotSuggestions.map((suggestion, idx) => (
                  <button key={idx} onClick={() => {
                    const next = [instruction, suggestion].filter(Boolean).join('\n')
                    if (next.length <= 4000) setInstruction(next)
                    else setNotice(t('flavorTooLong'))
                  }}
                    className={`text-xs px-3 py-1.5 rounded-full transition-colors text-left flex items-center ${
                      theme === 'night'
                        ? 'bg-stone-800 hover:bg-stone-700 text-stone-300'
                        : 'bg-stone-100 hover:bg-stone-200 text-stone-600'
                    }`}>
                    <Sparkles className="w-3 h-3 mr-1.5 text-stone-400" />
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <Textarea
                id="chapter-instruction"
                value={instruction}
                onChange={event => setInstruction(event.target.value)}
                maxLength={4000}
                rows={1}
                placeholder={t('immersiveInstructionPlaceholder')}
                disabled={busy || !!chapterHeadings.length}
                className={`flex-1 min-w-0 resize-none text-sm ${
                  theme === 'night'
                    ? 'bg-stone-900 border-stone-700 text-stone-200 placeholder:text-stone-500'
                    : 'bg-stone-50 border-stone-200 text-stone-900'
                }`}
              />
              <button
                type="button"
                onClick={handleFetchSuggestions}
                aria-label={t('inspiration')}
                disabled={fetchingSuggestions || !draftReady || busy}
                className={`shrink-0 p-2 rounded-lg transition-colors ${
                  theme === 'night' ? 'text-stone-400 hover:text-stone-200' : 'text-stone-400 hover:text-stone-600'
                }`}
                title={t('plotDirection')}
              >
                {fetchingSuggestions ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              </button>
              {instruction.trim() && (
                <button
                  type="button"
                  onClick={handleEnhanceInstruction}
                  aria-label={t('enhanceInstruction')}
                  disabled={enhancingInstruction || busy}
                  className={`shrink-0 p-2 rounded-lg transition-colors ${
                    theme === 'night' ? 'text-amber-400 hover:text-amber-200' : 'text-amber-500 hover:text-amber-700'
                  }`}
                  title={t('enhanceInstruction')}
                >
                  {enhancingInstruction ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                </button>
              )}
            </div>
              {(writingContinuation || draftStage) && instruction.trim() && (
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={continueThroughEnd ?? (draftStage && draftStage.number >= 2 ? isChapterScopeStageRedirect(instruction) : requestsChapterRemainder(instruction))} disabled={busy}
                    onChange={event => setContinueThroughEnd(event.target.checked)} />
                  {t('continuationThroughEnd')}
                </label>
              )}
            <div className="flex flex-wrap justify-between gap-x-2 text-xs text-stone-500">
              <span>{t('generationLength')} · {targetLength.range}</span>
              <span>{t('continueCost')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isGenerating ? (
                <Button variant="outline" size="sm" onClick={cancelGeneration} disabled={cancellingGeneration}
                  className={`h-9 flex-1 ${theme === 'night' ? 'border-stone-700 text-stone-300' : ''}`}>
                  <Square aria-hidden="true" className="mr-1.5 h-3 w-3" />
                  {tGeneration(cancellingGeneration ? 'cancelling' : 'cancel')}
                </Button>
              ) : (
                <Button onClick={() => draft?.syncChoiceRequired ? void resaveCloudDraft() : runWritingAction()}
                  disabled={primaryDisabled} size="sm"
                  className={`h-9 flex-[2] text-sm font-semibold text-white shadow-xs ${
                    theme === 'night' ? 'bg-amber-600 hover:bg-amber-500' : 'bg-stone-900 hover:bg-stone-800'
                  }`}>
                  {isSaving && <Loader2 aria-hidden="true" className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  {draft?.syncChoiceRequired ? t('retrySave') : writingActionLabel}
                </Button>
              )}
              {draft && hasDraftProse && !isGenerating && (isEvaluating ?
                <Button size="sm" variant="outline" onClick={() => completionRequest.current?.abort()}>
                  <Loader2 className="h-3 w-3 animate-spin" />{t('cancelReview')}
                </Button> :
                <Button variant="outline" size="sm" className="h-9" disabled={busy || rewriteBusy || isRefining || !memoryReady || !!chapterHeadings.length}
                  onClick={() => void handleAcceptAndSave()}>{t('completeNumberedChapter', { sequence: draft.sequence.toLocaleString(locale) })}</Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger aria-label={t('writingMenu')} className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-sm ${
                  theme === 'night' ? 'border-stone-700 text-stone-300 hover:bg-stone-800' : 'border-stone-200 text-stone-500 hover:bg-stone-100'
                }`}>
                  <Ellipsis className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {draft && hasDraftProse && <>
                    <DropdownMenuItem onClick={openDraftEditor}>{t('editDraft')}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void handleAcceptAndSave()} disabled={busy || isEvaluating || isRefining || !memoryReady}>
                      {t('completeNumberedChapter', { sequence: (draft.sequence || 0).toLocaleString(locale) })}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void handleDirectSave()} disabled={busy || !memoryReady}>
                      {t('directSave')}
                    </DropdownMenuItem>
                  </>}
                  {gachaEnabled && !refill && !draft && !saveError && (
                    <DropdownMenuItem onClick={handleGachaMode} disabled={generationBlocked || isSaving || gachaStarting || !draftReady}>
                      {t('gachaCost')}
                    </DropdownMenuItem>
                  )}
                  {draft && hasDraftProse && draftCanSplit && paragraphSpans.length > 1 && (
                    <DropdownMenuItem onClick={() => setChoosingSplit(value => !value)}>
                      {t(choosingSplit ? 'cancelSplitSelection' : 'chooseSplit')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => setReaderMode('professional')}>{t('professionalMode')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {/* Immersive QC review pending prompt */}
            {isEvaluating && <p role="status" className="text-sm">{tCritic('loading')}</p>}
            {immersiveReviewPending && !rewritePreview && !issueRepairPending && (
              <div className={`flex flex-col gap-2 rounded-lg border p-3 text-xs ${
                theme === 'night' ? 'border-amber-800 bg-amber-950/40 text-stone-300' : 'border-amber-200 bg-amber-50 text-stone-700'
              }`}>
                <div className="flex items-start gap-2">
                  <AlertTriangle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${theme === 'night' ? 'text-amber-400' : 'text-amber-600'}`} />
                  <span>{immersiveReviewPending.result.requirementConflict?.question ||
                    (immersiveReviewPending.result.errorCode === 'REQUIREMENTS_UNVERIFIED' ? tCritic('requirementsUnverified')
                      : immersiveReviewPending.result.needsRevision === false ? t('reviewRequired')
                        : immersiveReviewPending.result.feedback || t('immersiveQcWarning'))}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={immersiveReviewShowDetails}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors ${
                      theme === 'night' ? 'bg-stone-800 text-stone-300 hover:bg-stone-700' : 'bg-stone-200 text-stone-600 hover:bg-stone-300'
                    }`}>
                    <BookOpen className="h-3 w-3" />{t('immersiveQcDetails')}
                  </button>
                  {immersiveReviewPending.result.requestId && <span className="break-all">{t('requestRef',{id:immersiveReviewPending.result.requestId})}</span>}
                  {immersiveReviewPending.result.needsRevision && batchIssues(immersiveReviewPending.result).length > 0 ?
                  <button type="button" disabled={busy || immersiveReviewPending.result.reviewStatus !== 'complete'} onClick={handleRefine}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors ${
                      theme === 'night' ? 'bg-amber-700 text-white hover:bg-amber-600' : 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                    }`}>
                    <Wand2 className="h-3 w-3" />{t('immersiveQcFix')}
                  </button> : !immersiveReviewPending.result.requirementConflict &&
                    <Button size="sm" disabled={busy || isEvaluating} onClick={() => void handleAcceptAndSave()}>{t('reviewAndSave')}</Button>}
                  <button type="button" onClick={handleDirectSave}
                    disabled={isSaving}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors ${
                      theme === 'night' ? 'bg-stone-800 text-stone-400 hover:text-stone-200' : 'bg-stone-100 text-stone-500 hover:bg-stone-200'
                    }`}>
                    {t('directSave')}
                  </button>
                </div>
              </div>
            )}
            {/* Credit cost hints */}
            {hasDraftProse && !isGenerating && <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
              {draftCandidates.length > 1 && <>
                <Button variant="ghost" size="sm" aria-label={t('previousCandidate')} disabled={busy || generationBlocked || rewriteBusy || activeCandidateIndex <= 0}
                  onClick={() => switchCandidate(activeCandidateIndex - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                <span>{activeCandidateIndex + 1} / {draftCandidates.length}</span>
                <Button variant="ghost" size="sm" aria-label={t('nextCandidate')} disabled={busy || generationBlocked || rewriteBusy || activeCandidateIndex >= draftCandidates.length - 1}
                  onClick={() => switchCandidate(activeCandidateIndex + 1)}><ChevronRight className="h-4 w-4" /></Button>
              </>}
              {draftCandidates.length > 0 && <Button size="sm" variant="secondary"
                disabled={busy || generationBlocked || rewriteBusy || isEvaluating || !draftReady}
                onClick={handleRegenerate} title={t('regenerateCost')}><RotateCcw className="h-3 w-3" />{t('regenerate')}</Button>}
              {currentRound?.base.content && <Button type="button" size="sm" variant="ghost"
                disabled={busy || generationBlocked || rewriteBusy || isEvaluating} onClick={undoContinuation}>{t('undoContinuation')}</Button>}
            </div>}
            {/* Optional style controls */}
            {hasDraftProse && !isGenerating && !rewriteBusy && (
              <details className="text-xs">
                <summary className="cursor-pointer text-center">{t('flavorLabel')}</summary>
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
                <span className={`text-[11px] mr-0.5 ${theme === 'night' ? 'text-stone-500' : 'text-stone-400'}`}>
                  {t('flavorLabel')}
                  <select aria-label={t('flavorLabel')} className="ml-1 bg-transparent" value={canStyleLast || flavorScope === 'chapter' ? flavorScope : 'next'}
                    onChange={e => setFlavorScope(e.target.value as typeof flavorScope)}>
                    {currentRound && <option value="last" disabled={!canStyleLast}>{t('lastOutput')}</option>}
                    <option value="next">{t('nextOutput')}</option>
                    <option value="chapter">{t('wholeOutput')}</option>
                  </select>
                </span>
                {flavorPresets.map(preset => (
                  <button key={preset.id} type="button" title={t('flavorCost')}
                    disabled={rewriteBusy || isGenerating || !draftReady}
                    onClick={() => {
                      const mode: RewriteMode = preset.id === 'pressure' || preset.id === 'sensory' || preset.id === 'show'
                        ? preset.id : 'custom'
                      if (flavorScope === 'chapter') {
                        void startSelectionRewrite(mode, true, preset.instruction)
                        return
                      }
                      if (!currentRound || !canStyleLast || flavorScope === 'next') {
                        const next = [instruction, preset.instruction].filter(Boolean).join('\n')
                        if (next.length > 4000) { setNotice(t('flavorTooLong')); return }
                        setInstruction(next)
                        return
                      }
                      const start = currentRound.base.content.length
                      const text = draftText.slice(start).trim()
                      if (text.length < 2 || text.length > 3000) { setRewriteError(t('flavorSelectionLimit')); return }
                      const offset = draftText.indexOf(text, start)
                      void startSelectionRewrite(mode, false, preset.instruction, {
                        ...wholeChapterSelection(), text, span: { start: offset, end: offset + text.length },
                      })
                    }}
                    className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors inline-flex items-center gap-1 ${
                      theme === 'night'
                        ? 'border-stone-700 text-stone-400 hover:bg-stone-800 hover:text-stone-200'
                        : 'border-stone-200 text-stone-500 hover:bg-stone-100 hover:text-stone-700'
                    }`}>
                    <span>{preset.emoji}</span>
                    <span>{getFlavorLabel(preset, locale)}</span>
                  </button>
                ))}
              </div>
              </details>
            )}
            {!hasDraftProse && <p className={`text-[11px] text-center ${theme === 'night' ? 'text-stone-500' : 'text-stone-400'}`}>
              {t('studioHint')}
            </p>}
          </div>
            )

            return (
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <label htmlFor="chapter-instruction" className={`min-w-0 text-xs font-medium ${theme === 'night' ? 'text-stone-400' : 'text-stone-500'}`}>
                {t(draftStage ? 'stageContinuationDirections' : writingContinuation ? 'continuationDirections' : draft ? 'currentChapter' : 'nextDirection')}
              </label>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={() => setIsLorebookOpen(true)}
                  className={`flex items-center gap-1.5 text-xs font-medium transition-colors hover:underline ${
                    theme === 'night' ? 'text-amber-400 hover:text-amber-300' : 'text-amber-600 hover:text-amber-700'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {t('lorebook')}
                </button>
                <label className={`inline-flex items-center gap-1.5 text-xs ${theme === 'night' ? 'text-stone-400' : 'text-stone-500'}`}>
                  <span>{t(writingContinuation ? 'generationLength' : 'length')}：</span>
                  <select
                    aria-label={t('lengthTierSelect')}
                    value={lengthTier}
                    onChange={event => setLengthTier(event.target.value as ChapterLength)}
                    className={`rounded border px-1.5 py-0.5 text-xs ${
                      theme === 'night' ? 'border-stone-700 bg-stone-900 text-stone-200' : 'border-stone-200 bg-white text-stone-700'
                    }`}
                  >
                    <option value="initial">{t('lengthTierInitial')} ({chapterLengths.initial.min}–{chapterLengths.initial.max})</option>
                    <option value="serial">{t('lengthTierSerial')} ({chapterLengths.serial.min}–{chapterLengths.serial.max})</option>
                    <option value="standard">{t('lengthTierStandard')} ({chapterLengths.standard.min}–{chapterLengths.standard.max})</option>
                    <option value="short">{t('lengthTierShort')} ({chapterLengths.short.min}–{chapterLengths.short.max})</option>
                  </select>
                  <span>{targetLength.range}</span>
                </label>
              </div>
            </div>
            {(Boolean(draft) || Boolean(activeChapterPlan) || !advanced) && (
              <div className={`rounded-xl border px-3 py-2 text-xs ${
                theme === 'night'
                  ? 'border-stone-700/80 bg-stone-900/70 text-stone-300'
                  : 'border-stone-200/90 bg-stone-50/80 text-stone-700'
              }`}>
                <button
                  type="button"
                  aria-expanded={constraintsExpanded}
                  onClick={() => {
                    const next = !constraintsExpanded
                    setConstraintsExpanded(next)
                    if (next) void loadConstraintsSummary()
                  }}
                  className="flex w-full items-center justify-between gap-2 text-left font-medium"
                >
                  <span>
                    {t('activeConstraintsTitle')}
                    {constraintCount > 0 ? ` (${constraintCount})` : ''}
                    {activeChapterPlan?.disciplineSpec ? (
                      <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                        {t('activePlanHasDisciplineSpec')}
                      </span>
                    ) : null}
                  </span>
                  {constraintsExpanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
                </button>
                {constraintsExpanded && (
                  <div className="mt-2.5 space-y-2 border-t border-stone-200/70 pt-2.5 dark:border-stone-700/70">
                    {constraintsLoading && <p className="text-stone-500">{t('loadingConstraints')}</p>}
                    {!constraintsLoading && !activeOriginalGoal && activeLocalDirections.length === 0 && !activeChapterPlan && (
                      <p className="text-stone-500">{t('activeConstraintsEmpty')}</p>
                    )}
                    {activeOriginalGoal && (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">{t('activeGoalLabel')}</span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                const current = liveDraft.current
                                if (!current) return
                                invalidateDraftReview()
                                installDraft({ ...current, instruction_state: {
                                  ...current.instruction_state, chapterGoalCleared: true, planRefreshPending: true,
                                }, localDirty: true })
                                setNotice(t('chapterGoalCleared'))
                              }}
                              className="text-amber-700 hover:underline dark:text-amber-400"
                            >
                              {t('clearChapterGoal')}
                            </button>
                            {writingContinuation && instruction.trim() && (
                              <button
                                type="button"
                                disabled={busy || generationBlocked || !memoryReady}
                                onClick={() => void (draftStage ? handleMultiStage(draft ?? undefined, true) : handleGenerate(true, undefined, true))}
                                className="text-emerald-700 hover:underline dark:text-emerald-400"
                              >
                                {t('overrideGoalWithInput')}
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="whitespace-pre-wrap break-words opacity-90">{activeOriginalGoal}</p>
                      </div>
                    )}
                    {activeLocalDirections.length > 0 && (
                      <div className="space-y-1">
                        <span className="font-semibold">{t('activeContinuationsLabel')}</span>
                        <ul className="list-disc space-y-0.5 pl-4 opacity-90">
                          {activeLocalDirections.map((item, idx) => (
                            <li key={idx} className="break-words">{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {activeChapterPlan && (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">{t('activePlanLabel')}</span>
                          <button
                            type="button"
                            disabled={busy || refreshingPlanBusy}
                            onClick={() => void resetCurrentChapterPlan()}
                            className="text-amber-700 hover:underline dark:text-amber-400"
                          >
                            {t('resetChapterPlan')}
                          </button>
                        </div>
                        <p className="break-words opacity-90">{activeChapterPlan.objective}</p>
                        {activeChapterPlan.beats.length > 0 && (
                          <p className="break-words text-[11px] opacity-75">{t('activePlanBeatsPrefix')}{activeChapterPlan.beats.join('；')}</p>
                        )}
                        <DisciplineSpecCard
                          plan={activeChapterPlan}
                          editable={chapterPlanEditable && !busy && !refreshingPlanBusy}
                          busy={busy || savingDisciplineSpec}
                          theme={theme}
                          onSaveSpec={saveChapterDisciplineSpec}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {plotSuggestions.length > 0 && !busy && (
              <div className="flex flex-wrap gap-2 mb-2">
                <span className="text-[10px] uppercase text-stone-400 font-semibold tracking-wider self-center mr-1">{t('inspiration')}</span>
                {plotSuggestions.map((suggestion, idx) => (
                  <button key={idx} onClick={() => {
                    const next = [instruction, suggestion].filter(Boolean).join('\n')
                    if (next.length <= 4000) setInstruction(next)
                    else setNotice(t('flavorTooLong'))
                  }}
                    className={`text-xs px-3 py-1.5 rounded-full transition-colors text-left flex items-center ${
                      theme === 'night'
                        ? 'bg-stone-800 hover:bg-stone-700 text-stone-300'
                        : 'bg-stone-100 hover:bg-stone-200 text-stone-600'
                    }`}>
                    <Sparkles className="w-3 h-3 mr-1.5 text-stone-400" />
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col gap-3">
              <Textarea
                id="chapter-instruction"
                value={instruction}
                onChange={event => setInstruction(event.target.value)}
                maxLength={4000}
                rows={2}
                placeholder={fetchingSuggestions ? t('suggestingPlaceholder') : draftStage ? t('stageInstructionPlaceholder') : writingContinuation ? t('continuationPlaceholder') : t('instructionPlaceholder')}
                disabled={busy || !!chapterHeadings.length}
                className={`w-full min-w-0 resize-none text-sm ${
                  theme === 'night'
                    ? 'bg-stone-900 border-stone-700 text-stone-200 placeholder:text-stone-500 focus:bg-stone-950'
                    : 'bg-stone-50 border-stone-200 text-stone-900 focus:bg-white'
                }`}
              />
              {(writingContinuation || draftStage) && instruction.trim() && (
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={continueThroughEnd ?? (draftStage && draftStage.number >= 2 ? isChapterScopeStageRedirect(instruction) : requestsChapterRemainder(instruction))} disabled={busy}
                    onChange={event => setContinueThroughEnd(event.target.checked)} />
                  {t('continuationThroughEnd')}
                </label>
              )}
              {!editingDraft && draftCheckpointStatus}
              {conflictDialog && conflictDismissed && !isGenerating && (
                <Button type="button" variant="outline" size="sm" onClick={() => setConflictDismissed(false)}>
                  {t('draftResolveConflict')}
                </Button>
              )}
              <Button type="button" variant="ghost" size="sm" disabled={busy || Boolean(conflictDialog)}
                onClick={() => setConflictHistoryOpen(true)}>{t('draftConflictHistory')}</Button>
              {draft?.localDirty && cloudSaveFailed && !draft.syncChoiceRequired && !conflictDialog && !isGenerating && (
                <Button type="button" variant="outline" size="sm" disabled={cloudSaving || busy} onClick={() => void syncCloudDraft()}>
                  {t('draftRetryCloud')}
                </Button>
              )}
              {isGenerating ? (
                <div id="writing-actions" data-studio-primary-action="stop">
                  <Button variant="outline" onClick={cancelGeneration} disabled={cancellingGeneration} className="h-10 w-full sm:w-auto">
                    <Square aria-hidden="true" className="h-3 w-3" />
                    {tGeneration(cancellingGeneration ? 'cancelling' : generationStatus.cancellation?.phase === 'uncertain' ? 'retryCancel' : 'cancel')}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div id="writing-actions" data-studio-primary-action={primaryStudioAction}>
                    {primaryStudioAction === 'completeChapter' && draft ? (
                      <Button
                        title={t('criticSave')}
                        onClick={() => void handleAcceptAndSave()}
                        disabled={isEvaluating || isRefining || busy || Boolean(conflictDialog) || !memoryReady || !!chapterHeadings.length}
                        className="h-10 w-full bg-emerald-700 text-white shadow-xs hover:bg-emerald-800 sm:w-auto"
                      >
                        {isEvaluating || isSaving ? (
                          <>
                            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                            {isEvaluating ? t('evaluating') : t('saveLoading')}
                          </>
                        ) : (
                          refill ? t(currentEvalResult?.saveReviewReady ? 'refillSaveChapter' : 'refillReviewChapter', { chapter: refill.sequence })
                            : t('completeNumberedChapter', { sequence: draft.sequence.toLocaleString(locale) })
                        )}
                      </Button>
                    ) : primaryStudioAction === 'reviewChapter' ? (
                      <Button
                        onClick={openCriticPanel}
                        className="h-10 w-full bg-rose-600 text-white shadow-xs hover:bg-rose-700 sm:w-auto"
                      >
                        <Flame className="mr-1.5 h-4 w-4" />
                        {t('openCriticReview')} {currentEvalResult && !currentEvalResult.coreReview ? `(${currentEvalResult.scorePending ? tCritic('scorePending') : currentEvalResult.final_score})` : ''}
                      </Button>
                    ) : (
                      <Button
                        onClick={() => draft?.syncChoiceRequired ? void resaveCloudDraft() : runWritingAction()}
                        disabled={primaryDisabled}
                        className={`h-10 w-full text-white shadow-xs sm:w-auto ${
                          theme === 'night' ? 'bg-amber-600 hover:bg-amber-500' : 'bg-stone-900 hover:bg-stone-800'
                        }`}
                      >
                        {isSaving && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                        {draft?.syncChoiceRequired ? t('retrySave') : saveError && retryNeedsReview ? t('reviewAndSave') : writingActionLabel}
                      </Button>
                    )}
                  </div>
                  {(draft && hasDraftProse && !saveError || !draft && !saveError || draft && saveError && retryNeedsReview) && (
                    <div data-studio-secondary-actions className="flex flex-wrap items-center gap-2">
                      {draft && hasDraftProse && !saveError && (
                        <>
                          {primaryStudioAction !== 'continueChapter' && primaryStudioAction !== 'resumeStage' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={runWritingAction}
                              disabled={primaryDisabled}
                              className="h-8 text-xs"
                            >
                              {writingActionLabel}
                            </Button>
                          )}
                          {primaryStudioAction !== 'reviewChapter' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={openCriticPanel}
                              className="h-8 border-rose-200 bg-rose-50/50 text-xs text-rose-700 hover:bg-rose-100/60"
                            >
                              <Flame className="mr-1 h-3.5 w-3.5 text-rose-500" />
                              {t('critic')} {currentEvalResult && !currentEvalResult.coreReview ? `(${currentEvalResult.scorePending ? tCritic('scorePending') : currentEvalResult.final_score})` : ''}
                            </Button>
                          )}
                          {primaryStudioAction !== 'completeChapter' && (
                            <Button
                              variant="outline"
                              size="sm"
                              title={t('criticSave')}
                              onClick={() => void handleAcceptAndSave()}
                              disabled={isEvaluating || isRefining || busy || Boolean(conflictDialog) || !memoryReady || !!chapterHeadings.length}
                              className="h-8 border-emerald-300 text-xs text-emerald-800 hover:bg-emerald-50"
                            >
                              {isEvaluating || isSaving ? (
                                <>
                                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                  {isEvaluating ? t('evaluating') : t('saveLoading')}
                                </>
                              ) : (
                                refill ? t(currentEvalResult?.saveReviewReady ? 'refillSaveChapter' : 'refillReviewChapter', { chapter: refill.sequence })
                            : t('completeNumberedChapter', { sequence: draft.sequence.toLocaleString(locale) })
                              )}
                            </Button>
                          )}
                          {draftCanSplit && paragraphSpans.length > 1 && !chapterHeadings.length && (
                            <Button type="button" variant="outline" size="sm"
                              aria-pressed={choosingSplit} disabled={busy || isRefining || isEvaluating}
                              onClick={() => {
                                setChoosingSplit(value => !value)
                                if (!choosingSplit) document.getElementById('novel-paragraph-2')?.scrollIntoView({ block: 'center' })
                              }}>{t(choosingSplit ? 'cancelSplitSelection' : 'chooseSplit')}</Button>
                          )}
                          {instruction.trim() && (
                            <Button onClick={handleEnhanceInstruction} variant="outline" size="sm" disabled={enhancingInstruction || busy} className="h-8 border-purple-200 bg-purple-50/50 px-2 text-xs text-purple-700 hover:bg-purple-100/50">
                              {enhancingInstruction ? <Loader2 aria-hidden="true" className="mr-1 h-3 w-3 animate-spin" /> : <Wand2 aria-hidden="true" className="mr-1 h-3 w-3" />}
                              {enhancingInstruction ? t('enhancing') : t('enhanceInstruction')}
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleDirectSave()}
                            disabled={busy || !memoryReady || !!chapterHeadings.length}
                            className="h-8 border-stone-300 text-xs text-stone-600 hover:bg-stone-100"
                          >
                            <Save className="mr-1 h-3 w-3" />
                            {isSaving ? t('saving') : t('directSave')}
                          </Button>
                        </>
                      )}
                      {draft && saveError && retryNeedsReview && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDirectSave()}
                          disabled={busy || !memoryReady || !!chapterHeadings.length}
                          className="h-8 border-stone-300 text-xs text-stone-600 hover:bg-stone-100"
                        >
                          <Save className="mr-1 h-3 w-3" />
                          {isSaving ? t('saving') : t('directSave')}
                        </Button>
                      )}
                      {!refill && !draft && !saveError && (
                        <>
                          <Button onClick={handleFetchSuggestions} variant="outline" size="sm" disabled={fetchingSuggestions || !draftReady} className="h-8 border-blue-200 bg-blue-50/50 px-2 text-xs text-blue-700 hover:bg-blue-100/50">
                            {fetchingSuggestions ? <Loader2 aria-hidden="true" className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles aria-hidden="true" className="mr-1 h-3 w-3" />}
                            {fetchingSuggestions ? t('suggesting') : t('plotDirection')}
                          </Button>
                          {instruction.trim() && (
                            <Button onClick={handleEnhanceInstruction} variant="outline" size="sm" disabled={enhancingInstruction || busy} className="h-8 border-purple-200 bg-purple-50/50 px-2 text-xs text-purple-700 hover:bg-purple-100/50">
                              {enhancingInstruction ? <Loader2 aria-hidden="true" className="mr-1 h-3 w-3 animate-spin" /> : <Wand2 aria-hidden="true" className="mr-1 h-3 w-3" />}
                              {enhancingInstruction ? t('enhancing') : t('enhanceInstruction')}
                            </Button>
                          )}
                          {gachaEnabled && (
                            <Button onClick={handleGachaMode} variant="outline" size="sm" disabled={generationBlocked || isSaving || gachaStarting || !draftReady} className="h-8 border-amber-200 bg-amber-50/50 px-2 text-xs text-amber-700 hover:bg-amber-100/50">
                              <Dices aria-hidden="true" className="mr-1 h-3 w-3" />
                              {t('gachaCost')}
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {!hasDraftProse && <p className={`text-[11px] text-center ${theme === 'night' ? 'text-stone-500' : 'text-stone-400'}`}>
              {t('studioHint')}
            </p>}
          </div>
            )
          })()}
        </div>
      )}

      {!readingMode && <GenerationNotice storyId={storyId} status={generationStatus} retryStatus={generation.check} cancel={cancelGeneration} isGenerating={isGenerating}
        onOutput={generation.provideOutput} recoveryResult={generationRecovery?.requestId === generationStatus.notice?.requestId ? generationRecovery?.result : undefined}
        hasProse={Boolean(draft?.prompt_request_ids.includes(generationStatus.notice?.requestId ?? ''))} />}

      {!readingMode && !isImmersive && showRevisionForm && <section className="space-y-2 rounded-xl border p-4">
        <label htmlFor="revision-instruction" className="text-sm font-medium">{t('revisionInstruction')}</label>
        <Textarea id="revision-instruction" maxLength={4000} value={revisionInstruction} onChange={event => {
          setRevisionInstruction(event.target.value)
          try {
            if (revisionStorageKey) localStorage.setItem(revisionStorageKey + ':input', event.target.value)
          } catch { setRewriteError(t('revisionParkFailed')) }
        }} placeholder={t('revisionPlaceholder')} />
        <p className="text-xs text-stone-500">{revisionInstruction.length}/4000</p>
        {rewriteFeedback}
        <div className="flex flex-wrap gap-2">
          {parkedRevision && parkedRevision.source === visibleText && <Button type="button" variant="outline" disabled={busy || rewriteBusy} onClick={() => {
            if (!parkedRevision.reviewRepair) setRevisionInstruction(parkedRevision.instruction)
            void reviewRewrite({ ...revisionCandidate(parkedRevision), parkedId: parkedRevision.id,
              previous: parkedRevision.previous, selection: wholeChapterSelection(), wholeChapter: true })
          }}>{t('revisionResume')}</Button>}
          <Button type="button" disabled={busy || rewriteBusy || !revisionInstruction.trim()} onClick={() => void startSelectionRewrite('custom', true)}>{t('reviseChapter')}</Button>
          <Button type="button" variant="outline" disabled={busy || rewriteBusy || !editSelection?.span || !revisionInstruction.trim()} onClick={() => void startSelectionRewrite('custom')}>{t('reviseSelection')}</Button>
          {rewriteBusy && rewriteRequest.current && <Button type="button" variant="outline" onClick={() => {
            rewriteRequest.current?.abort()
            setRewriteError(t('revisionCancelled'))
          }}>{t('refineStop')}</Button>}
          <Button type="button" variant="ghost" disabled={busy || rewriteBusy} onClick={() => setIsStoryRevisionOpen(true)}>{t('storyWideRevision')}</Button>
        </div>
        {parkedRevision && visibleText && parkedRevision.source !== visibleText && <details className="space-y-2 text-sm">
          <summary className="cursor-pointer">{t('revisionParkStale')}</summary>
          <Textarea readOnly aria-label={t('revisionEditCandidate')} value={parkedRevision.replacement} rows={5} />
        </details>}
      </section>}
      {!readingMode && !isImmersive && selectedChapter && !rewritePreview && <section className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => {
            setRewriteBusy(true)
            void getChapterVersions(storyId, selectedChapter.id).then(list => { setVersions(list); setComparingVersionId(null) }).catch(() => setRewriteError(t('versionLoadFailed'))).finally(() => setRewriteBusy(false))
          }}>{t('viewVersions')}</Button>
          {versions && <Button type="button" variant="ghost" size="sm" onClick={() => { setVersions(null); setComparingVersionId(null) }}>{t('closeVersions')}</Button>}
        </div>
        {versions && <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('versionHistory')}</h3>
          {versions.map(version => {
            const comparing = comparingVersionId === version.id
            return <div key={version.id} className="space-y-2 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>{new Date(version.created_at).toLocaleString(locale)} · {t('versionChars', { count: version.content.length.toLocaleString(locale) })}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setComparingVersionId(comparing ? null : version.id)}>
                    {t(comparing ? 'hideVersionDiff' : 'compareVersion')}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => {
                    void reviewRewrite({ selection: wholeChapterSelection(), replacement: version.content, instruction: '', wholeChapter: true, restoreVersionId: version.id })
                    setVersions(null)
                    setComparingVersionId(null)
                  }}>{t('useVersion')}</Button>
                </div>
              </div>
              {comparing && <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-3">
                <ChapterRevisionDiff before={selectedChapter.content} after={version.content} />
                <details className="mt-3 space-y-2">
                  <summary className="cursor-pointer">{t('withdrawalPromptHistory')}</summary>
                  <PromptHistory endpoint={`/api/stories/${storyId}/chapters/${selectedChapter.id}/prompts?versionId=${version.id}`} draftInstruction={null} />
                </details>
              </div>}
            </div>
          })}
        </div>}
      </section>}
    </div>
    {!readingMode && !isImmersive && isCriticOpen && <Suspense fallback={null}><CriticPanel
      evalReport={currentEvalResult}
      isEvaluating={isEvaluating}
      onCancelReview={isEvaluating && completionRequest.current ? () => completionRequest.current?.abort() : undefined}
      isRefining={isRefining}
      onStopRefine={() => {
        if (issueRepairPending) rewriteRequest.current?.abort()
        else refinementController.current?.abort()
      }}
      stopRefineLabel={t('refineStop')}
      canRefine={!!draft && !selectedChapter}
      refineMessage={refineMessage}
      refineFailed={refineFailed}
      isOpen={isCriticOpen}
      onClose={() => setIsCriticOpen(false)}
      onRefine={() => void handleRefine()}
      refillStoryId={refill ? storyId : undefined}
      refillChapter={refill?.sequence}
      onDeepReview={() => void runEvaluation(visibleText, selectedChapter, undefined, undefined, 'critique')}
      onReEvaluate={() => {
        setRefineMessage('')
        setRefineFailed(false)
        const purpose = !refill && (selectedChapter || !currentEvalResult || currentEvalResult.errorCode === 'CHAPTER_PLAN_MISSING') ? 'critique' : 'save'
        void runEvaluation(visibleText, selectedChapter, undefined, undefined, purpose)
      }}
      onEditRequirements={currentEvalResult?.requirementSources && visibleSourceId ? () => {
        const checklist = currentEvalResult.requirementSources!
        const previous = requirementSupplements.current.get(visibleSourceId)
        setRequirementChecklist({ checklist, previous: previous?.version === checklist.version ? previous : undefined })
      } : undefined}
      onEditDraft={draft && !selectedChapter && !busy && !conflictDialog ? openDraftEditor : undefined}
      onOpenRevision={(selectedChapter || draft) && !rewritePreview && !busy && !conflictDialog ? quote => {
        setIsCriticOpen(false)
        if (quote) setRevisionInstruction(current => {
          const addition = current.trim() ? `${current.trim()}
${quote}` : quote
          return current.includes(quote) || addition.length > 4000 ? current : addition
        })
        document.getElementById('revision-instruction')?.focus()
      } : undefined}
      onOpenContinuation={draft && !selectedChapter && !busy && memoryReady ? () => {
        setIsCriticOpen(false)
        document.getElementById('chapter-instruction')?.focus()
      } : undefined}
      onRetryMemory={memoryUpdate?.status === 'failed' ? () => {
        setIsCriticOpen(false)
        void retryMemory()
      } : undefined}
      onWakeMemory={memoryStuck ? () => {
        setIsCriticOpen(false)
        void wakeMemory()
      } : undefined}
      onLocateRequirement={draft && !selectedChapter ? locateRequirement : undefined}
      onAcceptAndSave={draft && !selectedChapter && (!refill || memoryReady) ? () => void handleAcceptAndSave() : undefined}
      onDirectSave={draft && !selectedChapter && (!refill || memoryReady) ? () => void handleDirectSave() : undefined}
      isSaving={isSaving}
      theme={theme}
      bestScore={chapterBest?.score}
      onPreviewBest={canPreviewBestChapter ? previewBestChapter : undefined}
      chapterComparison={activeChapterCandidate && !isRefining ? { before: activeChapterCandidate.source.content, after: activeChapterCandidate.content,
        beforeScore: activeChapterCandidate.beforeScore, score: activeChapterCandidate.score, historical: !activeChapterCandidate.review } : undefined}
      onAdoptChapter={applyChapterCandidate}
      onDismissChapter={() => setChapterCandidate(null)}
      onRepairIssue={visibleSourceId ? repair => void repairReviewIssue([repair]) : undefined}
      repairDisabled={busy || rewriteBusy || !!rewritePreview || !!conflictDialog}
      isRepairingIssue={issueRepairPending}
      onEditParagraph={(number, comment) => {
        openParagraphEditor(number, comment)
        setIsCriticOpen(false)
        document.getElementById(`novel-paragraph-${number}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }}
      onJumpToQuote={(paragraph, quote) => {
        setShowInlineComments(true)
        const paragraphElement = document.getElementById(`novel-paragraph-${paragraph}`)
        if (paragraphElement) {
          paragraphElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
          paragraphElement.classList.add('bg-amber-200/60', 'dark:bg-amber-800/60')
          window.setTimeout(() => paragraphElement.classList.remove('bg-amber-200/60', 'dark:bg-amber-800/60'), 2500)
          return
        }
        const renderedParagraphs = [...(proseRef.current?.querySelectorAll('p') || [])]
        const numbered = renderedParagraphs[paragraph - 1]
        const sourceParagraph = reviewParagraphs(visibleText)[paragraph - 1]
        const target = numbered?.textContent?.includes(quote) ? numbered :
          renderedParagraphs.find(element => element.textContent?.includes(sourceParagraph || quote)) ||
          renderedParagraphs.find(element => element.textContent?.includes(quote)) ||
          [...(proseRef.current?.querySelectorAll('li, blockquote') || [])].find(element => element.textContent?.includes(quote))
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' })
          target.classList.add('bg-amber-200/50', 'rounded')
          window.setTimeout(() => target.classList.remove('bg-amber-200/50', 'rounded'), 2500)
        } else if (editingDraft) {
          const textarea = proseRef.current?.querySelector('textarea')
          const start = textarea?.value.indexOf(quote) ?? -1
          if (textarea && start >= 0) { textarea.focus(); textarea.setSelectionRange(start, start + quote.length) }
        }
      }}
    /></Suspense>}
    </div>

      <dialog ref={skipMemoryDialog} onClose={() => setSkipMemoryOpen(false)} aria-labelledby="skip-memory-title" aria-describedby="skip-memory-description"
        className="w-full max-w-md rounded-xl bg-white p-6 text-stone-900 shadow-xl backdrop:bg-stone-900/50">
        <h2 id="skip-memory-title" className="font-semibold">{t('forceSkipMemory')}</h2>
        <p id="skip-memory-description" className="mt-3 text-sm">{t('forceSkipConfirm')}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setSkipMemoryOpen(false)}>{t('cancel')}</Button>
          <Button onClick={() => void skipMemory()}>{t('forceSkipMemory')}</Button>
        </div>
      </dialog>

      {isExportOpen && <Suspense fallback={null}><StoryExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        title={title}
        premise={livePremise}
        segments={segments}
        expectedCount={chapterCount}
        chaptersEndpoint={`/api/stories/${storyId}/chapters`}
        currentChapter={selectedChapter}
      /></Suspense>}

      {isShareOpen && <Suspense fallback={null}><StoryShareModal
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
        storyId={storyId}
        isPublic={isPublic}
        onStatusChange={setIsPublic}
        storyTitle={title}
      /></Suspense>}

      {isLorebookOpen && <Suspense fallback={null}><LorebookPanel storyId={storyId} onClose={() => setIsLorebookOpen(false)} /></Suspense>}
      {isSettingsOpen && <Suspense fallback={null}><StorySettingsPanel storyId={storyId} initialPremise={livePremise} initialOutline={liveOutline}
        onReviewPreferencesVersion={updateReviewPreferencesVersion}
        onStoryUpdated={({ premise: nextPremise, outline: nextOutline }) => {
          setLivePremise(nextPremise)
          setLiveOutline(nextOutline)
          invalidateDraftReview()
        }}
        onClose={() => setIsSettingsOpen(false)} onLorebook={() => { setIsSettingsOpen(false); setIsLorebookOpen(true) }} /></Suspense>}

      {isStoryRevisionOpen && <Suspense fallback={null}><StoryRevisionPanel storyId={storyId} open={isStoryRevisionOpen} onOpenChange={setIsStoryRevisionOpen} onAdopted={updateAfterStoryRevision} /></Suspense>}

      {gachaMode && gachaReservation && (
        <Suspense fallback={null}><GachaPanel
          storyId={storyId}
          length={lengthTier}
          sequence={allocatedSequence + 1}
          requestPrompt={gachaPrompt}
          batchId={gachaReservation.batchId}
          requestIds={gachaReservation.requests}
          isDefaultInstruction={gachaReservation.isDefaultInstruction}
          onSelect={acceptGachaResult}
          onCancel={() => closeGacha(gachaReservation.batchId)}
        /></Suspense>
      )}

      {isFeedbackOpen && <Suspense fallback={null}><FeedbackDialog storyId={storyId} onClose={() => setIsFeedbackOpen(false)} /></Suspense>}

    {/* Draft version conflict dialog — shown instead of window.confirm */}
    {conflictHistoryOpen && <Suspense fallback={null}><DraftConflictHistory storyId={storyId} refill={refill}
      canRestore={sequence => sequence === targetChapterSequence && !refillClosed && !draft?.localDirty && !draft?.syncChoiceRequired && !busy}
      onRestore={restoreConflictVersion} onClose={() => setConflictHistoryOpen(false)} /></Suspense>}
    {conflictDialog && !conflictDismissed && !isGenerating && (
      <Suspense fallback={null}><DraftConflictDialog
        local={!conflictDialog.restoreFromArchive && draft?.id === conflictDialog.pendingLocal.id
          ? conflictLocalInfo(draft) : conflictDialog.local}
        server={conflictDialog.server}
        onKeepLocal={() => void handleResolveConflict(true)}
        onUseCloud={() => void handleResolveConflict(false)}
        onLater={() => {
          if (conflictDialog.restoreFromArchive) setConflictDialog(null)
          else setConflictDismissed(true)
        }}
        saveError={conflictSaveError}
        fromArchive={conflictDialog.restoreFromArchive}
        isSaving={conflictSaving}
      /></Suspense>
    )}

    {/* Chapter sequence conflict dialog — shown instead of window.confirm */}
    {seqConflict && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 backdrop-blur-sm p-4">
        <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
          <h2 className="text-lg font-bold text-stone-800">{t('sequenceConflict')}</h2>
          <p className="text-sm text-stone-600">
            {t('sequenceAlreadySaved', { sequence: seqConflict.draft.sequence.toLocaleString(locale) })}
          </p>
          <p className="text-sm text-stone-500">
            {t('sequenceConflictHelp', { sequence: (seqConflict.latest + 1).toLocaleString(locale) })}
          </p>
          {seqConflict.draft.prompt_request_ids.length > 0 && <p className="text-sm text-stone-500">{t('sequencePromptHistory')}</p>}
          <div className="flex gap-3 pt-1">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => {
                setSaveError(t('sequenceConflictSaveError'))
                setSeqConflict(null)
              }}
            >
              {t('later')}
            </Button>
            <Button
              className="flex-1 bg-stone-900 text-white hover:bg-stone-800"
              onClick={() => {
                if (liveDraft.current) installDraft({ ...liveDraft.current, sequence: seqConflict.latest + 1, prompt_request_ids: [], localDirty: true })
                setSaveError(t('sequenceChanged', { sequence: (seqConflict.latest + 1).toLocaleString(locale) }))
                setSeqConflict(null)
              }}
            >
              {t('changeSequence', { sequence: (seqConflict.latest + 1).toLocaleString(locale) })}
            </Button>
          </div>
        </div>
      </div>
    )}

    {readingMode && (
      <ReadingModeBar
        chapter={selectedChapter?.sequence || draft?.sequence || 0}
        total={latestSequence}
        onExit={() => setReadingMode(false)}
        onPrev={() => { if (selectedChapter) void moveChapter('previous', selectedChapter.sequence) }}
        onNext={() => {
          if (selectedChapter) void moveChapter('next', selectedChapter.sequence)
          else if (draft && segments.length) {
            const last = segments.at(-1)!
            selectChapter(last)
          }
        }}
        prevDisabled={busy || directoryBusy || !selectedChapter || selectedChapter.sequence <= 1}
        nextDisabled={busy || directoryBusy || !selectedChapter || selectedChapter.sequence >= latestSequence}
        theme={theme}
        fontSize={fontSize}
        onThemeChange={setTheme}
        onFontSizeChange={setFontSize}
        exitLabel={t('exitReadingMode')}
      />
    )}
  </>
  )
}
