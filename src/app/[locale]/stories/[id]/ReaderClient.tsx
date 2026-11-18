'use client'

import { useCompletion } from '@ai-sdk/react'
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { saveSegment, submitFeedback, saveDraftToCloud, replaceConflictedDraft, deleteCloudDraft, getCloudDraft, tryReplaceSavedSegment, retryMemoryUpdate, forceSkipMemory, wakeStuckMemoryJob, getCommittedChapter, getStoryShareStatus, getChapterVersions, getSeriesDiagnosis } from './actions'
import ReactMarkdown from 'react-markdown'
import { BookOpen, ChevronLeft, ChevronRight, Loader2, Square, RotateCcw, Check, Copy, Share2, Download, Dices, Sparkles, MessageSquare, MessageSquareQuote, ThumbsUp, ThumbsDown, Flame , FoldVertical, UnfoldVertical, Save } from 'lucide-react'
import ProgressStatus from '@/components/ProgressStatus'
import { chapterLengths, type ChapterLength } from '@/lib/chapter-lengths'
import StoryExportModal from '@/components/StoryExportModal'
import StoryShareModal from '@/components/StoryShareModal'
import GachaPanel from './GachaPanel'
import LorebookPanel from './LorebookPanel'
import DraftConflictDialog from './DraftConflictDialog'
import CriticPanel from './CriticPanel'
import StorySettingsPanel from './StorySettingsPanel'
import InlineReviewCard from './InlineReviewCard'
import { reviewReportText } from '@/lib/review-report'
import { reviewParagraphs, type EvalResult, type ParagraphComment } from '@/lib/eval-judge'
import type { CloudDraft } from './actions'
import { filterProse, deduplicateContinuation } from '@/lib/prose-filter'
import { refineUntilStable, compareRefinementReviews, paragraphRefinementFeedback, refinementFeedback, validateChapterRevision } from '@/lib/refine-review'
import { findUniqueSelectedSpan, replaceSourceSpan, type SourceSpan } from '@/lib/selection-rewrite'
import { applyRefinePatch, type RefinePatch } from '@/lib/refine-patch'
import { applyCloudSave, canFastForwardDraft, cloudAsDraft, reconcileStoredDraft, sameDraftContent } from '@/lib/draft-sync'
import { notifyCredits, watchBatchCredits } from '@/lib/credits-client'
import { useLocale, useTranslations } from 'next-intl'
import { fetchChapterBatch, fetchChapterDirectory } from '@/lib/chapter-client'

interface Segment {
  id: string
  content: string
  sequence: number
  title?: string
}
type Draft = { id: string; content: string; prompt: string; sequence: number; cloudRevision: number; deviceId: string; localDirty: boolean; cleanupPending?: boolean; syncChoiceRequired?: boolean }
type GachaReservation = { batchId: string; requests: Record<'psychology' | 'action' | 'plot', string> }
type RewriteMode = 'pressure' | 'sensory' | 'show' | 'custom'
type EditSelection = { text: string; source: string; span: SourceSpan | null; segmentId: string | null; draftId: string | null; x: number; y: number }
const multiStageMarker = /^MULTI_STAGE:([123]):(\d+)$/
const incompleteReview = (message: string): EvalResult => ({ base_score: 100, evaluations: [], final_score: 0, feedback: message, needsRevision: true, reviewStatus: 'incomplete' })

export default function ReaderClient({ storyId, title, initialSegments, initialChapterCount, initialLatestSequence, initialCloudDraft, premise, initialOutline = '', initAutoStart, initMultiStage, initialChapter, initialIsPublic = false, initialMemoryUpdate = null }: {
  storyId: string
  title: string
  initialSegments: Segment[]
  initialChapterCount?: number
  initialLatestSequence?: number
  initialCloudDraft?: { id: string; content: string; prompt: string; sequence: number; revision: number; device_id: string } | null
  premise: string
  initialOutline?: string
  initAutoStart?: boolean
  initMultiStage?: boolean
  initialChapter?: number
  initialIsPublic?: boolean
  initialMemoryUpdate?: { sequence: number; status: 'pending' | 'failed'; failedSequence?: number } | null
}) {
  const locale = useLocale()
  const t = useTranslations('Reader')
  const tCritic = useTranslations('CriticPanel')
  const [showInlineComments, setShowInlineComments] = useState(true)
  const [inlineCommentsCollapsed, setInlineCommentsCollapsed] = useState(false)
  const [segments, setSegments] = useState<Segment[]>(initialSegments)
  const [chapterCount, setChapterCount] = useState(initialChapterCount ?? initialSegments.length)
  const [latestSequence, setLatestSequence] = useState(initialLatestSequence ?? initialSegments.at(-1)?.sequence ?? 0)
  const [jumpSequence, setJumpSequence] = useState('')
  const [directoryBusy, setDirectoryBusy] = useState(false)
  const [chapterLoadError, setChapterLoadError] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    (initialSegments.find(segment => segment.sequence === initialChapter) || initialSegments.at(-1))?.id || null)
  const [instruction, setInstruction] = useState('')
  const [length, setLength] = useState<ChapterLength>(initialSegments.length === 0 ? 'initial' : 'short')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [draftReady, setDraftReady] = useState(false)
  const [editingDraft, setEditingDraft] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [currentStage, setCurrentStage] = useState<1 | 2 | 3 | null>(null)
  const [editSelection, setEditSelection] = useState<EditSelection | null>(null)
  const [rewritePreview, setRewritePreview] = useState<{ selection: EditSelection; replacement: string; instruction: string; review?: EvalResult } | null>(null)
  const [revisionInstruction, setRevisionInstruction] = useState('')
  const [versions, setVersions] = useState<{ id: string; content: string; created_at: string }[] | null>(null)
  useEffect(() => { setVersions(null) }, [selectedId])
  const [diagnosis, setDiagnosis] = useState<Awaited<ReturnType<typeof getSeriesDiagnosis>> | null>(null)
  const [rewriteBusy, setRewriteBusy] = useState(false)
  const [rewriteError, setRewriteError] = useState('')
  const [rewriteStatus, setRewriteStatus] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveRequiresReview, setSaveRequiresReview] = useState(false)
  const [notice, setNotice] = useState('')
  const [memoryUpdate, setMemoryUpdate] = useState<{ sequence: number; status: 'pending' | 'complete' | 'failed'; failedSequence?: number } | null>(initialMemoryUpdate)
  const memoryActionInFlight = useRef(false)
  const [skipMemoryOpen, setSkipMemoryOpen] = useState(false)
  const skipMemoryDialog = useRef<HTMLDialogElement>(null)
  const [memoryStuck, setMemoryStuck] = useState(false)
  const memoryPendingSince = useRef<number>(initialMemoryUpdate?.status === 'pending' ? Date.now() : 0)
  const [copied, setCopied] = useState(false)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [isLorebookOpen, setIsLorebookOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isPublic, setIsPublic] = useState(initialIsPublic)
  const [theme, setTheme] = useState<'paper' | 'eye' | 'night'>('paper')
  const [fontSize, setFontSize] = useState<'sm' | 'base' | 'lg'>('base')
  const [gachaMode, setGachaMode] = useState(false)
  const [gachaPrompt, setGachaPrompt] = useState('')
  const [gachaReservation, setGachaReservation] = useState<GachaReservation | null>(null)
  const [gachaStarting, setGachaStarting] = useState(false)
  const gachaStartInFlight = useRef(false)
  const pendingGachaStart = useRef<GachaReservation | null>(null)
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false)
  const [feedbackType, setFeedbackType] = useState<'thumbs_up' | 'thumbs_down' | 'text'>('text')
  const [feedbackContent, setFeedbackContent] = useState('')
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false)
  const [feedbackSuccess, setFeedbackSuccess] = useState(false)
  const [feedbackError, setFeedbackError] = useState('')
  const [plotSuggestions, setPlotSuggestions] = useState<string[]>([])
  const [fetchingSuggestions, setFetchingSuggestions] = useState(false)
  // Draft conflict dialog state
  const [conflictDialog, setConflictDialog] = useState<{
    local: { content: string; sequence: number; deviceId: string; updatedAt?: string }
    server: CloudDraft
    pendingLocal: Draft
  } | null>(null)
  const [conflictSaving, setConflictSaving] = useState(false)
  // Sequence conflict dialog state
  const [seqConflict, setSeqConflict] = useState<{ latest: number; draft: Draft } | null>(null)
  // Discard draft confirmation state
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [showStudioForPast, setShowStudioForPast] = useState(false)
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

  useEffect(() => {
    try {
      const cached = localStorage.getItem(`novel_eval_${storyId}`)
      if (cached) {
        const parsed = JSON.parse(cached)
        if (parsed.content && parsed.result) {
          setEvaluatedContent(parsed.content)
          setEvaluatedSourceId(parsed.sourceId || null)
          setEvalResult(parsed.result)
        }
      }
    } catch {
      // ignore
    }
  }, [storyId])

  useEffect(() => {
    if (evaluatedContent && evalResult) {
      try {
        localStorage.setItem(`novel_eval_${storyId}`, JSON.stringify({
          content: evaluatedContent,
          sourceId: evaluatedSourceId,
          result: evalResult
        }))
      } catch {}
    }
  }, [evaluatedContent, evaluatedSourceId, evalResult, storyId])
  const [isCriticOpen, setIsCriticOpen] = useState(false)
  const evaluationRequestId = useRef(0)
  const reviewAndSaveInFlight = useRef(false)
  const generating = useRef(false)
  const paused = useRef(false)
  const stageAbort = useRef<AbortController | null>(null)
  const autoStarted = useRef(false)
  const restored = useRef(false)
  const cloudSyncInFlight = useRef<Promise<void> | null>(null)
  const discardingDraft = useRef(false)
  const storageKey = `novel-draft:${storyId}`
  const deviceKey = 'novel-device-id'
  const deviceId = useRef('')
  const proseRef = useRef<HTMLDivElement | null>(null)

  const { completion, complete, isLoading, setCompletion, error, stop } = useCompletion({
    id: storyId,
    api: '/api/generate',
    streamProtocol: 'data',
    experimental_throttle: 50,
  })
  const draftText = draft ? draft.content + completion : ''
  const liveDraft = useRef<Draft | null>(null)
  liveDraft.current = draft ? { ...draft, content: draftText, localDirty: draft.localDirty || draftText !== draft.content } : null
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
    const restoreDraft = async () => {
    try {
      deviceId.current = localStorage.getItem(deviceKey) || crypto.randomUUID()
      localStorage.setItem(deviceKey, deviceId.current)
      const raw = localStorage.getItem(storageKey)
      const local = raw ? JSON.parse(raw) as Partial<Draft> : null
      const validLocal = local && typeof local.id === 'string' && /^[0-9a-f-]{36}$/i.test(local.id)
        && typeof local.content === 'string' && typeof local.prompt === 'string' && Number.isInteger(local.sequence) && Number(local.sequence) > 0
      const cloud = initialCloudDraft || null
      const savedLocal = validLocal && !local.cleanupPending && Number(local.sequence) <= latestSequence
        ? await getCommittedChapter(storyId, local.id!, local.content!, Number(local.sequence)).catch(() => null) : null
      if (savedLocal && local) {
        if (cloud && cloud.id === local.id && cloud.sequence === local.sequence && cloud.content === local.content) {
          const cleared = await deleteCloudDraft(storyId, cloud.id, cloud.revision).catch(() => false)
          if (cleared) localStorage.removeItem(storageKey)
          else {
            const pending = { ...cloudAsDraft(cloud), cleanupPending: true, syncChoiceRequired: true, localDirty: false }
            localStorage.setItem(storageKey, JSON.stringify(pending))
            setDraft(pending); setSelectedId(null); setNotice(t('cloudDraftChangedAfterSave'))
          }
        } else {
          localStorage.removeItem(storageKey)
          if (cloud) { setDraft(cloudAsDraft(cloud)); setSelectedId(null) }
        }
      }
      if (validLocal && !savedLocal && (!initialSegments.some(segment => segment.id === local.id) || local.cleanupPending)) {
        const normalizedLocal: Draft = { id: local.id!, content: local.content!, prompt: local.prompt!, sequence: Number(local.sequence), cloudRevision: Number(local.cloudRevision || 0), deviceId: String(local.deviceId || deviceId.current), localDirty: local.localDirty !== false, cleanupPending: !!local.cleanupPending, syncChoiceRequired: !!local.syncChoiceRequired || (!cloud && Number(local.cloudRevision || 0) > 0) }
        if (normalizedLocal.syncChoiceRequired) setNotice(cloud ? t(normalizedLocal.cleanupPending ? 'cloudDraftChangedAfterSave' : 'cloudDraftChanged') : t('cloudDraftMissing'))
        const restoredDraft = normalizedLocal.syncChoiceRequired
          ? { draft: normalizedLocal, conflict: false }
          : reconcileStoredDraft(normalizedLocal, cloud)
        if (cloud && restoredDraft.conflict) {
          setConflictDialog({
            local: { content: normalizedLocal.content, sequence: normalizedLocal.sequence, deviceId: normalizedLocal.deviceId },
            server: cloud,
            pendingLocal: { ...normalizedLocal, cloudRevision: cloud.revision },
          })
        }
        setDraft(restoredDraft.draft)
        setSelectedId(null)
      } else if (!savedLocal && cloud && !initialSegments.some(segment => segment.id === cloud.id)) {
        setDraft(cloudAsDraft(cloud)); setSelectedId(null)
      }
    } catch { /* Keep server state when local storage is unavailable. */ }
    setDraftReady(true)
    }
    void restoreDraft()
  }, [storageKey, initialSegments, setCompletion, initialCloudDraft, storyId, latestSequence, t])

  useEffect(() => {
    if (!draftReady) return
    const checkpoint = () => {
      try {
        if (liveDraft.current) localStorage.setItem(storageKey, JSON.stringify(liveDraft.current))
        else localStorage.removeItem(storageKey)
      } catch { /* Keep the draft in memory when browser storage is unavailable. */ }
    }
    const timer = window.setTimeout(checkpoint, 200)

    // Cloud sync debounce (3000ms)
    const cloudTimer = window.setTimeout(() => {
      if (liveDraft.current?.localDirty && !liveDraft.current.syncChoiceRequired && !liveDraft.current.cleanupPending && !conflictDialog && !discardingDraft.current && !cloudSyncInFlight.current) {
        const pending = liveDraft.current
        cloudSyncInFlight.current = saveDraftToCloud(storyId, pending).then(result => {
          const latest = liveDraft.current
          if (!latest || latest.id !== pending.id) return
          if (result.success) {
            setDraft(current => applyCloudSave(current, pending, result.revision, liveDraft.current))
          } else if (result.conflict && result.serverDraft) {
            const server = result.serverDraft as CloudDraft
            if (sameDraftContent(latest, server)) {
              setDraft(current => applyCloudSave(current, latest, server.revision, liveDraft.current))
            } else if (canFastForwardDraft(latest, server)) {
              setDraft(current => current?.id === latest.id ? { ...current, cloudRevision: server.revision, localDirty: true } : current)
            } else {
              setConflictDialog({
                local: { content: latest.content, sequence: latest.sequence, deviceId: latest.deviceId },
                server,
                pendingLocal: { ...latest, cloudRevision: server.revision },
              })
            }
          } else if ('missing' in result && result.missing) {
            setDraft(current => current?.id === pending.id ? { ...current, syncChoiceRequired: true } : current)
            setNotice(t('cloudDraftMissing'))
          } else setNotice(t('autoSaveFailed'))
        }).catch(() => setNotice(t('autoSaveFailed')))
          .finally(() => { cloudSyncInFlight.current = null })
      }
    }, 3000)

    window.addEventListener('pagehide', checkpoint)
    return () => { 
      window.clearTimeout(timer)
      window.clearTimeout(cloudTimer)
      window.removeEventListener('pagehide', checkpoint)
    }
  }, [storageKey, draftReady, draft, draftText, storyId, conflictDialog, t])

  const memorySequence = memoryUpdate?.sequence
  const memoryStatus = memoryUpdate?.status
  useEffect(() => {
    const prepareRefresh = (event: Event) => {
      if (!draftReady || isGenerating || isLoading || isSaving || isRefining || isEvaluating) {
        event.preventDefault()
        setNotice(t('refreshBusy'))
        return
      }
      try {
        if (liveDraft.current) localStorage.setItem(storageKey, JSON.stringify(liveDraft.current))
      } catch {
        event.preventDefault()
        setNotice(t('refreshSaveFailed'))
      }
    }
    window.addEventListener('novel:before-refresh', prepareRefresh)
    return () => window.removeEventListener('novel:before-refresh', prepareRefresh)
  }, [draftReady, isGenerating, isLoading, isSaving, isRefining, isEvaluating, storageKey, t])

  useEffect(() => {
    if (!memorySequence || memoryStatus === 'complete') { setMemoryStuck(false); return }
    const sequence = memorySequence
    if (!memoryPendingSince.current) memoryPendingSince.current = Date.now()
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const url = new URL('/api/memory', window.location.origin)
        url.searchParams.set('storyId', storyId)
        url.searchParams.set('sequence', String(sequence))
        const response = await fetch(url, { cache: 'no-store' })
        if (!response.ok) return
        const result = await response.json() as { status?: 'pending' | 'complete' | 'failed' | 'stuck'; failedSequence?: number; stuckSequence?: number }
        if (stopped) return
        if (result.status === 'complete' || result.status === 'failed' || result.status === 'pending') {
          setMemoryUpdate(current => current?.sequence === sequence ? { sequence, status: result.status as 'pending' | 'complete' | 'failed', failedSequence: result.failedSequence } : current)
          setMemoryStuck(result.status === 'pending' && !!memoryPendingSince.current && Date.now() - memoryPendingSince.current > 180_000)
          if (result.status !== 'pending') memoryPendingSince.current = 0
        } else if (result.status === 'stuck') {
          setMemoryUpdate(current => current?.sequence === sequence ? { sequence, status: 'pending' } : current)
          setMemoryStuck(true)
        } else if (memoryPendingSince.current && Date.now() - memoryPendingSince.current > 180_000) {
          setMemoryStuck(true)
        }
      } catch { /* Retain the last confirmed state until the next check. */ }
      finally { if (!stopped) timer = setTimeout(() => void check(), 5000) }
    }
    if (memoryStatus === 'pending') void check()
    else timer = setTimeout(() => void check(), 5000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [memorySequence, memoryStatus, storyId])

  const selectChapter = useCallback((chapter: Segment) => {
    evaluationRequestId.current += 1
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
  }, [latestSequence, segments, selectChapter, storyId, t])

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

  const fetchSuggestions = useCallback(async (segmentId: string, retryFailed = false) => {
    setFetchingSuggestions(true)
    try {
      for (let attempt = 0; attempt < 70; attempt++) {
        const res = await fetch('/api/suggest-plot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storyId, segmentId, retryFailed: attempt === 0 && retryFailed }),
        })
        if (!res.ok && res.status !== 202) break
        const data = await res.json()
        if (data.status === 'complete') {
          if (Array.isArray(data.suggestions)) setPlotSuggestions(data.suggestions)
          break
        }
        if (data.status !== 'generating') break
        await new Promise(resolve => window.setTimeout(resolve, 1500))
      }
    } catch (err) {
      console.error('Failed to fetch plot suggestions', err)
    } finally {
      setFetchingSuggestions(false)
    }
  }, [storyId])

  const persistDraft = useCallback(async (finished: Draft, skipReview?: boolean): Promise<boolean> => {
    if (!finished.content.trim()) return false
    setIsSaving(true)
    setSaveError('')
    let saved: Segment | null = null
    let saveFailure: unknown
    try {
      saved = await saveSegment(storyId, finished.content, finished.prompt, finished.sequence, finished.id, undefined, skipReview)
    } catch (error) {
      saveFailure = error
      const message = error instanceof Error ? error.message : ''
      const knownFailure = [
        'REVIEW_REQUIRED', 'CONTINUITY_CONTEXT_PENDING', 'SAVE_SERVICE_UNAVAILABLE',
        'SAVE_PERMISSION_DENIED', 'STORY_NOT_FOUND', 'Invalid segment', 'SAVE_WRITE_FAILED',
      ].includes(message) || message.startsWith('CONTINUITY_BLOCKED:') || message.startsWith('CHAPTER_SEQUENCE_CONFLICT:')
      if (!knownFailure) {
        try { saved = await getCommittedChapter(storyId, finished.id, finished.content, finished.sequence) }
        catch { /* The original save error is still shown below. */ }
      }
    }
    if (!saved) {
      const message = saveFailure instanceof Error ? saveFailure.message : ''
      if (message.startsWith('CHAPTER_SEQUENCE_CONFLICT:')) {
        setSaveRequiresReview(false)
        const latest = Number(message.split(':')[1] || 0)
        // Show sequence conflict dialog instead of window.confirm — local draft preserved
        setSeqConflict({ latest, draft: finished })
      } else if (message === 'REVIEW_REQUIRED' || message === 'CONTINUITY_CONTEXT_PENDING' || message.startsWith('CONTINUITY_BLOCKED:')) {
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
      setIsSaving(false)
      return false
    }
    discardingDraft.current = true
    let cloudCleanupOk = true
    try {
      if (cloudSyncInFlight.current) await cloudSyncInFlight.current
      const cloud = await getCloudDraft(storyId)
      if (cloud) {
        cloudCleanupOk = cloud.id === finished.id && cloud.sequence === finished.sequence && cloud.content === finished.content
          ? await deleteCloudDraft(storyId, cloud.id, cloud.revision)
          : false
      }
    } catch (error) {
      console.error('[chapter.save.draft-cleanup]', error)
      cloudCleanupOk = false
    } finally {
      discardingDraft.current = false
    }
    setSegments(previous => previous.some(segment => segment.id === saved.id) ? previous : [...previous, saved])
    if (saved.sequence > latestSequence) { setLatestSequence(saved.sequence); setChapterCount(previous => previous + 1) }
    selectChapter(saved)
    setDraft(cloudCleanupOk ? null : { ...finished, cleanupPending: true, syncChoiceRequired: true, localDirty: false })
    setEditingDraft(false)
    liveDraft.current = cloudCleanupOk ? null : { ...finished, cleanupPending: true, syncChoiceRequired: true, localDirty: false }
    setSaveRequiresReview(false)
    setCompletion('')
    setInstruction('')
    setIsPublic(false)
    setNotice(cloudCleanupOk ? (isPublic ? t('sharePaused') : '') : t('cloudDraftChangedAfterSave'))
    setPlotSuggestions([])
    memoryPendingSince.current = Date.now()
    setMemoryStuck(false)
    setMemoryUpdate({ sequence: saved.sequence, status: 'pending' })
    try {
      if (cloudCleanupOk) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, JSON.stringify(liveDraft.current))
    } catch { /* Chapter is already committed. */ }
    setIsSaving(false)
    void fetchSuggestions(saved.id)
    return true
  }, [storyId, storageKey, selectChapter, setCompletion, fetchSuggestions, isPublic, latestSequence, t])

  const runEvaluation = useCallback(async (text: string, saved?: { id: string; sequence: number }, draftTarget?: { id: string; sequence: number; prompt?: string }, signal?: AbortSignal): Promise<EvalResult | null> => {
    const requestId = ++evaluationRequestId.current
    const sourceId = saved?.id || draftTarget?.id || draft?.id || null
    const sequence = saved?.sequence || draftTarget?.sequence || draft?.sequence || latestSequence + 1
    if (text.trim().length < 10) {
      setIsEvaluating(false)
      setEvalResult(incompleteReview(t('incompleteReview')))
      setEvaluatedContent(text.trim())
      setEvaluatedSourceId(sourceId)
      setIsCriticOpen(true)
      return null
    }
    setIsEvaluating(true)
    setEvalResult(null)
    setEvaluatedContent(null)
    setEvaluatedSourceId(null)
    setIsCriticOpen(true)
    const body = JSON.stringify({ text, storyId, locale, sequence,
      instruction: !saved && !multiStageMarker.test(draftTarget?.prompt || draft?.prompt || '') && (draftTarget?.prompt || draft?.prompt) !== '[Multi-stage auto generation]'
        ? (draftTarget?.prompt || draft?.prompt || '').slice(0, 4000) : '',
      ...(saved ? { replacementSegmentId: saved.id } : {}) })
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 130000)
        try {
          const res = await fetch('/api/evaluate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
            body,
          })
          if (res.ok) {
            const data = await res.json() as EvalResult
            if (requestId !== evaluationRequestId.current) return null
            if (data.reviewStatus === 'incomplete' && data.retryable !== false && attempt === 0) {
              console.info('[eval.retry] incomplete on first attempt, retrying')
              continue
            }
            setEvalResult(data)
            setEvaluatedContent(text.trim())
            setEvaluatedSourceId(sourceId)
            return data
          }
          throw new Error('Evaluation request failed')
        } catch (e) {
          if (requestId !== evaluationRequestId.current || signal?.aborted) return null
          const isTimeout = e instanceof DOMException && e.name === 'AbortError'
          if (isTimeout && attempt === 0) {
            console.info('[eval.retry] timeout on first attempt, retrying')
            continue
          }
          console.error('Failed to evaluate chapter', isTimeout ? 'timeout after 130s' : e)
          setEvalResult(incompleteReview(isTimeout ? t('evaluateTimeout') : t('incompleteReview')))
          setEvaluatedContent(text.trim())
          setEvaluatedSourceId(sourceId)
          return null
        } finally {
          clearTimeout(timeout)
        }
      }
      return null
    } finally {
      if (requestId === evaluationRequestId.current) setIsEvaluating(false)
    }
  }, [storyId, draft?.id, draft?.sequence, draft?.prompt, latestSequence, locale, t])

  const handleRefine = useCallback(async () => {
    if (!draft || refinementController.current || isRefining || isSaving || reviewAndSaveInFlight.current || evalResult?.reviewStatus !== 'complete' || evaluatedSourceId !== draft.id || evaluatedContent !== draftText.trim()) return
    const initialReview = evalResult
    let best = { content: draftText, review: initialReview }
    const controller = new AbortController()
    refinementController.current = controller
    const checkActive = () => {
      controller.signal.throwIfAborted()
      if (liveDraft.current?.id !== draft.id || liveDraft.current.content !== best.content) throw new Error('SOURCE_CHANGED')
    }
    const restoreReview = () => {
      setEvalResult(best.review)
      setEvaluatedContent(best.content.trim())
      setEvaluatedSourceId(draft.id)
    }
    setRefineMessage('')
    setRefineFailed(false)
    setIsRefining(true)
    try {
      const result = await refineUntilStable(best, {
        checkActive,
        revise: async (current, round) => {
          setRefineMessage(t('refineRound', { round, score: current.review.final_score }))
          let res: Response
          try {
            res = await fetch('/api/refine', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(130000)]),
              body: JSON.stringify({ scope: 'chapter', storyId, sequence: draft.sequence,
                originalText: current.content, feedback: refinementFeedback(current.review), premise,
                instruction: !multiStageMarker.test(draft.prompt) && !draft.prompt.startsWith('[Multi-stage') ? draft.prompt.slice(0, 4000) : '', locale }),
            })
          } catch (e) {
            if (controller.signal.aborted) throw e
            console.warn('[refine.network]', { round, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })
            throw new Error('REFINE_TIMEOUT')
          }
          if (!res.ok) {
            const details = await res.json().catch(() => null) as { error?: string } | null
            throw new Error(details?.error || (res.status === 429 ? 'RATE_LIMITED' : 'REFINE_INCOMPLETE'))
          }
          const fix = await res.json() as { content: string }
          if (typeof fix.content !== 'string') throw new Error('REFINE_INCOMPLETE')
          const refined = validateChapterRevision(current.content, fix.content)
          const filtered = filterProse(refined, locale as 'zh' | 'en' | 'zh-TW').filtered
          return validateChapterRevision(current.content, filtered)
        },
        evaluate: async content => {
          try { return await runEvaluation(content, undefined, draft, controller.signal) }
          finally { if (!controller.signal.aborted && liveDraft.current?.id === draft.id && liveDraft.current.content === best.content) restoreReview() }
        },
        onBest: current => {
          best = current
          liveDraft.current = { ...liveDraft.current!, content: current.content, localDirty: true }
          setDraft(prev => prev?.id === draft.id ? { ...prev, content: current.content, localDirty: true } : prev)
          setCompletion('')
          restoreReview()
        },
      })
      const comparison = compareRefinementReviews(initialReview, result.best.review)
      setRefineFailed(result.best.review.needsRevision !== false)
      // A session cut short by service flakiness (but with the best draft kept) must
      // tell the user to retry rather than claim the loop reached a stable state.
      setRefineMessage(result.best.review.needsRevision === false ? t('refinePassed')
        : result.transientFailures > 0 ? t('refineStopped')
        : t('refineStable') + ' ' + t('refineComparison', { before: comparison.before, after: comparison.after, resolved: comparison.resolved, remaining: comparison.remaining }))
    } catch (e) {
      console.error('Failed to refine draft', e)
      const code = e instanceof Error ? e.message : ''
      setRefineFailed(true)
      if (liveDraft.current?.id === draft.id && liveDraft.current.content === best.content) restoreReview()
      setRefineMessage(code === 'SOURCE_CHANGED' ? t('sourceChanged')
        : controller.signal.aborted ? t('refineCancelled')
        : code === 'TARGET_NOT_UNIQUE' ? t('refineTargetMissing')
        : code === 'RATE_LIMITED' || code === 'AI_CONCURRENCY_LIMITED' ? t('refineRateLimited')
        : code === 'SERVER_BUSY' || code === 'RATE_LIMIT_UNAVAILABLE' ? t('refineServerBusy')
        : code === 'REVIEW_INCOMPLETE' ? t('refineReviewIncomplete')
        : code === 'REFINE_INCOMPLETE' || code === 'REFINE_CONTEXT_PENDING' || code === 'REFINE_TIMEOUT' ? t('refineStopped')
        : t('refineStopped'))
    } finally {
      refinementController.current = null
      setIsRefining(false)
    }
  }, [draft, draftText, evalResult, evaluatedContent, evaluatedSourceId, isRefining, isSaving, runEvaluation, setCompletion, t, locale, premise, storyId])


  const handleExportCritic = async () => {
    if (!currentEvalResult) return
    try {
      await navigator.clipboard.writeText(reviewReportText(currentEvalResult, locale))
      setNotice(t('copied'))
    } catch { setNotice(t('copyFailed')) }
  }

  const applyingSuggestion = useRef(false)
  const handleApplyParagraphSuggestion = useCallback(async (comment: ParagraphComment) => {
    if (!draft || isSaving || reviewAndSaveInFlight.current || applyingSuggestion.current) {
      throw new Error(t(applyingSuggestion.current ? 'suggestionInProgress' : !draft ? 'sourceChanged' : 'savingInProgress'))
    }
    applyingSuggestion.current = true
    setSuggestionStatus('')
    setSuggestionError('')
    const source = draftText
    setIsRefining(true)
    try {
      const res = await fetch('/api/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(65000),
        body: JSON.stringify({
          scope: 'passage',
          originalText: source,
          feedback: paragraphRefinementFeedback(comment),
          paragraph: comment.paragraph,
          locale,
          premise,
          instruction: draft.prompt?.slice(0, 4000) || '',
        }),
      })
      if (!res.ok) {
        const details = await res.json().catch(() => null) as { error?: string } | null
        throw new Error(details?.error || (res.status === 429 ? 'RATE_LIMITED' : 'REFINE_INCOMPLETE'))
      }
      const fix = await res.json() as RefinePatch
      if (liveDraft.current?.id !== draft.id || liveDraft.current.content !== source) throw new Error('SOURCE_CHANGED')
      const refined = applyRefinePatch(source, fix)
      const filteredContent = filterProse(refined, locale as 'zh' | 'en' | 'zh-TW').filtered
      if (!filteredContent.trim() || filteredContent === source) throw new Error('NO_CHANGE')
      liveDraft.current = { ...draft, content: filteredContent, localDirty: true }
      setDraft(prev => prev?.id === draft.id ? { ...prev, content: filteredContent, localDirty: true } : prev)
      setCompletion('')
      setSuggestionStatus(t('suggestionApplied'))
      void runEvaluation(filteredContent, undefined, draft)
    } catch (err: unknown) {
      const e = err as Error
      const code = e.message
      const errorMsg = code === 'TARGET_NOT_UNIQUE' ? t('refineTargetMissing')
        : code === 'PATCH_TOO_LARGE' ? t('refineTooLarge')
        : code === 'SOURCE_CHANGED' ? t('sourceChanged')
        : code === 'RATE_LIMITED' || code === 'AI_CONCURRENCY_LIMITED' ? t('refineRateLimited')
        : code === 'NO_CHANGE' ? t('refineNoChange')
        : t('refineFailed')
      throw new Error(errorMsg)
    } finally {
      applyingSuggestion.current = false
      setIsRefining(false)
    }
  }, [draft, draftText, isSaving, runEvaluation, setCompletion, t, locale, premise])

  const handleAcceptAndSave = useCallback(async () => {
    if (!draft || isEvaluating || isSaving || isRefining || isGenerating || isLoading || reviewAndSaveInFlight.current) return
    reviewAndSaveInFlight.current = true
    const current = { ...draft, content: draftText }
    try {
      const review = !saveRequiresReview && evaluatedContent === draftText.trim() && evaluatedSourceId === draft.id && evalResult?.reviewStatus === 'complete' ? evalResult : await runEvaluation(draftText)
      const latest = liveDraft.current
      if (!latest || latest.id !== current.id || latest.sequence !== current.sequence || latest.content !== current.content) {
        setNotice(t('draftChangedDuringReview'))
        return
      }
      if (review?.reviewStatus !== 'complete' || review.needsRevision) return
      if (await persistDraft(current)) {
        setEvalResult(null)
        setEvaluatedContent(null)
        setEvaluatedSourceId(null)
      }
    } finally {
      reviewAndSaveInFlight.current = false
    }
  }, [draft, draftText, evalResult, evaluatedContent, evaluatedSourceId, isEvaluating, isGenerating, isLoading, isRefining, isSaving, persistDraft, runEvaluation, saveRequiresReview, t])

  const handleDirectSave = useCallback(async () => {
    if (!draft || isSaving || isGenerating || isLoading) return
    const current = { ...draft, content: draftText }
    if (!current.content.trim()) return
    await persistDraft(current, true)
  }, [draft, draftText, isGenerating, isLoading, isSaving, persistDraft])

  const handleGenerate = useCallback(async (resume = false, customInstruction?: string) => {
    if (generating.current || isSaving || saveError || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed' || (draft && !resume)) return
    evaluationRequestId.current += 1
    setIsEvaluating(false)
    setRefineMessage('')
    setRefineFailed(false)
    generating.current = true
    paused.current = false
    setIsGenerating(true)
    setMemoryUpdate(null)
    setMemoryStuck(false)
    memoryPendingSince.current = 0
    setNotice('')
    setSelectedId(null)
    setCopied(false)
    const sequence = draft?.sequence || latestSequence + 1
    const prompt = draft?.prompt || (customInstruction || instruction || t('defaultPrompt'))
    const requestDraft: Draft = { id: draft?.id || crypto.randomUUID(), sequence, prompt, content: resume ? draftText : '', cloudRevision: draft?.cloudRevision || 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true }
    setDraft(requestDraft)
    setCompletion('')
    notifyCredits('reserved')
    try {
      const result = await complete('', { body: { requestId: crypto.randomUUID(), storyId, instruction: prompt, length, sequence, continuation: resume ? draftText : undefined } })
      if (typeof result === 'string' && result.trim()) {
        const dedupedResult = requestDraft.content ? deduplicateContinuation(requestDraft.content, result) : result;
        const rawContent = requestDraft.content + dedupedResult;
        const filteredContent = filterProse(rawContent, locale as 'zh' | 'en' | 'zh-TW').filtered;
        const finished = { ...requestDraft, content: filteredContent }
        setDraft(previous => ({ ...finished, cloudRevision: previous?.id === finished.id ? previous.cloudRevision : finished.cloudRevision }))
        setCompletion('')
        void runEvaluation(finished.content, undefined, finished)
      } else {
        setNotice(paused.current ? t('paused') : t('generationIncomplete'))
      }
    } catch (err) {
      if (!paused.current) {
        const msg = err instanceof Error ? err.message : ''
        setNotice(msg.includes('CONTINUITY') ? t('memoryPending') : msg.includes('INSUFFICIENT') ? t('insufficientCredits') : t('generationIncomplete'))
      }
    } finally {
      notifyCredits('settled')
      generating.current = false
      setIsGenerating(false)
    }
  }, [complete, draft, draftText, instruction, isSaving, length, memoryUpdate?.status, runEvaluation, saveError, latestSequence, setCompletion, storyId, t, locale])

  const handleMultiStage = useCallback(async (resume?: Draft) => {
    if (generating.current || isSaving || saveError) return
    const marker = resume?.prompt.match(multiStageMarker)
    if (resume && !marker) return
    if (chapterCount > 0) return
    evaluationRequestId.current += 1
    setIsEvaluating(false)
    generating.current = true
    paused.current = false
    setIsGenerating(true)
    setNotice('')
    setSelectedId(null)
    setCompletion('')
    let workingDraft: Draft = resume || {
      id: crypto.randomUUID(), sequence: 1, prompt: 'MULTI_STAGE:1:0', content: '',
      cloudRevision: 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true,
    }
    setDraft(workingDraft)
    let stage = (marker ? Number(marker[1]) : 1) as 1 | 2 | 3
    let offset = marker ? Number(marker[2]) : 0
    if (offset > workingDraft.content.length) { setNotice(t('invalidStageDraft')); generating.current = false; setIsGenerating(false); return }
    notifyCredits('reserved')
    try {
      for (; stage <= 3; stage = (stage + 1) as 1 | 2 | 3) {
        if (paused.current) throw new Error(t('stopped'))
        setCurrentStage(stage)
        const controller = new AbortController()
        stageAbort.current = controller
        const stagePartial = workingDraft.content.slice(offset)
        const preStreamLength = workingDraft.content.length
        const response = await fetch('/api/generate/stage', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ requestId: crypto.randomUUID(), storyId, stage,
            context: workingDraft.content.slice(0, offset), partial: stagePartial }),
        })
        if (!response.ok) throw new Error(response.status === 402 ? t('insufficientStage', { stage }) : t('stageRequestFailed'))
        notifyCredits('reserved')
        const reader = response.body?.getReader()
        if (!reader) throw new Error(t('connectFailed'))
        const decoder = new TextDecoder()
        let buffer = ''
        let finished = false
        const consumeLine = (line: string) => {
          if (!line.trim()) return
          const event = JSON.parse(line) as { type: 'delta' | 'finish' | 'error'; text?: string; message?: string }
          if (event.type === 'delta' && event.text) {
            workingDraft = { ...workingDraft, content: workingDraft.content + event.text, localDirty: true }
            setDraft(previous => ({ ...workingDraft, cloudRevision: previous?.id === workingDraft.id ? previous.cloudRevision : workingDraft.cloudRevision }))
          } else if (event.type === 'finish') finished = true
          else if (event.type === 'error') throw new Error(event.message?.includes('中断') ? t('stageInterrupted') : t('stageFailed'))
        }
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() || ''
          for (const line of lines) consumeLine(line)
        }
        buffer += decoder.decode()
        if (buffer.trim()) consumeLine(buffer)
        if (!finished) throw new Error(t('stageInterrupted'))
        if (stagePartial) {
          const accumulated = workingDraft.content.slice(preStreamLength)
          const deduped = deduplicateContinuation(stagePartial, accumulated)
          if (deduped !== accumulated) {
            workingDraft = { ...workingDraft, content: workingDraft.content.slice(0, preStreamLength) + deduped, localDirty: true }
            setDraft(previous => ({ ...workingDraft, cloudRevision: previous?.id === workingDraft.id ? previous.cloudRevision : workingDraft.cloudRevision }))
          }
        }
        stageAbort.current = null
        if (stage < 3) {
          workingDraft = { ...workingDraft, content: workingDraft.content + '\n\n', prompt: `MULTI_STAGE:${stage + 1}:${workingDraft.content.length + 2}`, localDirty: true }
          offset = workingDraft.content.length
          setDraft(previous => ({ ...workingDraft, cloudRevision: previous?.id === workingDraft.id ? previous.cloudRevision : workingDraft.cloudRevision }))
        }
      }
      const finishedDraft = { ...workingDraft, content: filterProse(workingDraft.content, locale as 'zh' | 'en' | 'zh-TW').filtered, prompt: '[Multi-stage auto generation]' }
      setDraft(previous => ({ ...finishedDraft, cloudRevision: previous?.id === finishedDraft.id ? previous.cloudRevision : finishedDraft.cloudRevision, localDirty: true }))
      await runEvaluation(finishedDraft.content, undefined, finishedDraft)
    } catch (cause) {
      stageAbort.current?.abort()
      setNotice(paused.current ? t('stoppedWithDraft')
        : cause instanceof Error ? cause.message : t('generationInterrupted'))
    } finally {
      notifyCredits('settled')
      stageAbort.current = null
      setCurrentStage(null)
      generating.current = false
      setIsGenerating(false)
    }
  }, [isSaving, runEvaluation, saveError, chapterCount, setCompletion, storyId, t, locale])

  const handleFetchSuggestions = useCallback(() => {
    if (fetchingSuggestions || latestSequence === 0) return
    const latest = segments.find(segment => segment.sequence === latestSequence)
    if (latest) { void fetchSuggestions(latest.id, true); return }
    void fetchChapterDirectory(`/api/stories/${storyId}/chapters`, { after: latestSequence - 1, limit: 1 })
      .then(chapters => { if (chapters[0]?.sequence === latestSequence) void fetchSuggestions(chapters[0].id, true) })
      .catch(() => setNotice(t('directoryLoadFailed')))
  }, [segments, fetchSuggestions, fetchingSuggestions, latestSequence, storyId, t])

  // "保留本地" handler: do explicit CAS save using server revision so we overwrite cloud with local
  const handleKeepLocal = useCallback(async () => {
    if (!conflictDialog) return
    setConflictSaving(true)
    try {
      const latest = liveDraft.current
      const draftToSave = { ...(latest?.id === conflictDialog.pendingLocal.id ? latest : conflictDialog.pendingLocal), cloudRevision: conflictDialog.server.revision }
      const result = await replaceConflictedDraft(storyId, conflictDialog.server.id, conflictDialog.server.revision, draftToSave)
      if (result.success) {
        if (draftToSave.cleanupPending) {
          const removed = await deleteCloudDraft(storyId, draftToSave.id, result.revision)
          if (!removed) throw new Error('cloud draft changed again')
          setDraft(null)
          liveDraft.current = null
          try { localStorage.removeItem(storageKey) } catch { /* Keep saved chapter. */ }
          setNotice('')
        } else setDraft(current => ({ ...applyCloudSave(current, draftToSave, result.revision, liveDraft.current)!, syncChoiceRequired: false }))
        setConflictDialog(null)
      } else if (result.conflict && result.serverDraft) {
        // CAS failed again — refresh dialog with latest server state
        setConflictDialog({
          local: { content: draftToSave.content, sequence: draftToSave.sequence, deviceId: draftToSave.deviceId },
          server: result.serverDraft as CloudDraft,
          pendingLocal: { ...draftToSave, cloudRevision: result.serverDraft.revision },
        })
      } else if ('missing' in result && result.missing) {
        setDraft({ ...draftToSave, syncChoiceRequired: true })
        setConflictDialog(null)
        setNotice(t('cloudDraftMissing'))
      } else {
        // Network/server error — keep local draft, dismiss dialog, show notice
        setDraft(conflictDialog.pendingLocal)
        setConflictDialog(null)
        setNotice(t('autoSaveFailed'))
      }
    } catch {
      setDraft(conflictDialog.pendingLocal)
      setConflictDialog(null)
      setNotice(t('autoSaveFailed'))
    } finally {
      setConflictSaving(false)
    }
  }, [conflictDialog, storyId, storageKey, t])

  const resaveCloudDraft = async () => {
    const current = liveDraft.current || draft
    if (!current) return
    try {
      const cloud = await getCloudDraft(storyId)
      if (cloud) {
        if (current.cleanupPending && cloud.id === current.id && cloud.content === current.content) {
          if (!await deleteCloudDraft(storyId, cloud.id, cloud.revision)) throw new Error('cloud draft changed')
          setDraft(null); liveDraft.current = null; setNotice('')
          try { localStorage.removeItem(storageKey) } catch { /* Keep saved chapter. */ }
        } else {
          setConflictDialog({ local: { content: current.content, sequence: current.sequence, deviceId: current.deviceId }, server: cloud,
            pendingLocal: { ...current, cloudRevision: cloud.revision } })
        }
        return
      }
      if (current.cleanupPending) {
        setDraft(null); liveDraft.current = null; setNotice('')
        try { localStorage.removeItem(storageKey) } catch { /* Keep saved chapter. */ }
        return
      }
      const result = await saveDraftToCloud(storyId, { ...current, cloudRevision: 0 })
      if (result.success) {
        setDraft(previous => previous?.id === current.id ? { ...previous, cloudRevision: result.revision, syncChoiceRequired: false, localDirty: false } : previous)
        setNotice('')
      } else if (result.conflict && result.serverDraft) {
        setConflictDialog({ local: { content: current.content, sequence: current.sequence, deviceId: current.deviceId }, server: result.serverDraft,
          pendingLocal: { ...current, cloudRevision: result.serverDraft.revision } })
      } else setNotice(t('autoSaveFailed'))
    } catch { setNotice(t('autoSaveFailed')) }
  }

  // "使用云端" handler: switch draft to cloud version; local draft will be overwritten on next sync
  const handleUseCloud = useCallback(() => {
    if (!conflictDialog) return
    const cloud = conflictDialog.server
    setDraft(cloudAsDraft(cloud))
    setConflictDialog(null)
  }, [conflictDialog])

  const handleGachaMode = useCallback(async () => {
    if (gachaStartInFlight.current || gachaMode || generating.current || isSaving || saveError || draft || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed') return
    gachaStartInFlight.current = true
    setGachaStarting(true)
    const requestIds = pendingGachaStart.current || { batchId: crypto.randomUUID(), requests: { psychology: crypto.randomUUID(), action: crypto.randomUUID(), plot: crypto.randomUUID() } }
    pendingGachaStart.current = requestIds
    const requestPrompt = instruction || t('defaultPrompt')
    try {
      const response = await fetch('/api/gacha/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storyId, ...requestIds }) })
      if (!response.ok) { if (response.status === 402 || response.status === 400) pendingGachaStart.current = null; setNotice(response.status === 402 ? t('insufficientGacha') : t('gachaReserveFailed')); return }
      const reservation = await response.json() as GachaReservation
      pendingGachaStart.current = null
      notifyCredits('reserved')
      setGachaPrompt(requestPrompt); setGachaReservation(reservation); setGachaMode(true)
    } catch { setNotice(t('gachaReserveFailed')) }
    finally { gachaStartInFlight.current = false; setGachaStarting(false) }
  }, [draft, gachaMode, instruction, isSaving, memoryUpdate?.status, saveError, storyId, t])

  const acceptGachaResult = useCallback(async (content: string) => {
    if (!content.trim()) return
    if (gachaReservation) watchBatchCredits(gachaReservation.batchId)
    setGachaMode(false)
    setGachaReservation(null)
    const sequence = latestSequence + 1
    const filteredContent = filterProse(content, locale as 'zh' | 'en' | 'zh-TW').filtered;
    const newDraft: Draft = { id: crypto.randomUUID(), sequence, prompt: gachaPrompt, content: filteredContent, cloudRevision: 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true }
    setCompletion('')
    setDraft(newDraft)
    await runEvaluation(newDraft.content)
  }, [gachaPrompt, gachaReservation, runEvaluation, latestSequence, setCompletion, locale])

  const handleFeedbackSubmit = async () => {
    if (!feedbackContent.trim() && feedbackType === 'text') return
    setIsSubmittingFeedback(true)
    try {
      await submitFeedback(storyId, feedbackType, feedbackContent)
      setFeedbackError('')
      setFeedbackSuccess(true)
      setTimeout(() => {
        setIsFeedbackOpen(false)
        setFeedbackSuccess(false)
        setFeedbackContent('')
      }, 2000)
    } catch (e) {
      console.error(e)
      setFeedbackError(t('feedbackSubmitFailed'))
    } finally {
      setIsSubmittingFeedback(false)
    }
  }

  useEffect(() => {
    if (draftReady && !draft && (initAutoStart || initMultiStage) && chapterCount === 0 && !autoStarted.current) {
      autoStarted.current = true
      void handleMultiStage()
    }
  }, [draftReady, draft, initAutoStart, initMultiStage, chapterCount, handleGenerate, handleMultiStage])

  const busy = isGenerating || isLoading || isSaving
  const nextSequence = latestSequence + 1
  const selectedIndex = segments.findIndex(segment => segment.id === selectedId)
  const selectedChapter = segments[selectedIndex]
  useEffect(() => {
    if (!selectedChapter || selectedChapter.content) return
    let active = true
    setChapterLoadError(false)
    fetchChapterBatch(`/api/stories/${storyId}/chapters`, selectedChapter.sequence - 1, 1)
      .then(chapters => {
        if (!active || chapters[0]?.id !== selectedChapter.id) throw new Error('CHAPTERS_UNAVAILABLE')
        setSegments(previous => previous.map(segment => segment.id === selectedChapter.id ? { ...segment, content: chapters[0].content } : segment))
      }).catch(() => { if (active) setChapterLoadError(true) })
    return () => { active = false }
  }, [selectedChapter, storyId])
  const isLatestChapter = !selectedChapter || selectedChapter.sequence === latestSequence
  const visibleText = selectedChapter?.content || draftText
  const currentEvalResult = evaluatedContent === visibleText.trim() && evaluatedSourceId === (selectedChapter?.id || draft?.id || null) ? evalResult : null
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

  const handleApplySavedChapterSuggestion = useCallback(async (comment: ParagraphComment) => {
    if (!selectedChapter || isSaving || applyingSuggestion.current) {
      throw new Error(t(applyingSuggestion.current ? 'suggestionInProgress' : !selectedChapter ? 'sourceChanged' : 'savingInProgress'))
    }
    applyingSuggestion.current = true
    setSuggestionStatus('')
    setSuggestionError('')
    const source = selectedChapter.content || ''
    const reviewEpoch = evaluationRequestId.current
    let reviewFeedback = ''
    try {
      const res = await fetch('/api/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(65000),
        body: JSON.stringify({
          scope: 'passage',
          originalText: source,
          feedback: paragraphRefinementFeedback(comment),
          paragraph: comment.paragraph,
          locale,
          premise,
        }),
      })
      if (!res.ok) {
        const details = await res.json().catch(() => null) as { error?: string } | null
        throw new Error(details?.error || (res.status === 429 ? 'RATE_LIMITED' : 'REFINE_INCOMPLETE'))
      }
      const fix = await res.json() as RefinePatch
      if (reviewEpoch !== evaluationRequestId.current) throw new Error('SOURCE_CHANGED')
      const updated = applyRefinePatch(source, fix)
      if (!updated.trim() || updated === source) throw new Error('NO_CHANGE')
      // The database requires a receipt for these exact revised bytes, reviewed
      // against the snapshot before this saved chapter. Review before writing.
      setSuggestionStatus(t('suggestionReviewing'))
      const reviewResponse = await fetch('/api/evaluate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(130000),
        body: JSON.stringify({ storyId, locale, sequence: selectedChapter.sequence, replacementSegmentId: selectedChapter.id, text: updated, revisionSuggestion: comment }),
      }).catch(() => null)
      if (reviewEpoch !== evaluationRequestId.current) throw new Error('SOURCE_CHANGED')
      if (!reviewResponse?.ok) {
        const details = await reviewResponse?.json().catch(() => null)
        if (details?.error === 'SOURCE_CHANGED' || details?.error === 'INVALID_SUGGESTION_PATCH') throw new Error(details.error)
        throw new Error('REVIEW_INCOMPLETE')
      }
      const review = await reviewResponse.json() as EvalResult
      if (reviewEpoch !== evaluationRequestId.current) throw new Error('SOURCE_CHANGED')
      if (review.reviewStatus !== 'complete' || !review.suggestionReview) throw new Error('REVIEW_INCOMPLETE')
      reviewFeedback = review.suggestionReview.detail
      if (review.suggestionReview.canSave !== true) throw new Error('REVIEW_NOT_PASSED')
      const result = await tryReplaceSavedSegment(storyId, selectedChapter.id, source, updated)
      if (!result.ok) throw new Error(result.error)
      const saved = result.segment
      setSegments(previous => previous.map(seg => seg.id === saved.id ? { ...seg, content: saved.content } : seg))
      if (reviewEpoch === evaluationRequestId.current) {
        setEvalResult(review)
        setEvaluatedContent(saved.content.trim())
        setEvaluatedSourceId(saved.id)
        setSuggestionStatus(t(review.needsRevision ? 'suggestionSavedWithIssues' : 'suggestionSaved'))
      }
      setIsPublic(false)
      setDiagnosis(null)
      setMemoryUpdate({ sequence: latestSequence, status: 'pending' })
    } catch (err: unknown) {
      const e = err as Error
      const code = e.message
      const errorMsg = code === 'TARGET_NOT_UNIQUE' ? t('refineTargetMissing')
        : code === 'PATCH_TOO_LARGE' ? t('refineTooLarge')
        : code === 'INVALID_SUGGESTION_PATCH' ? t('refineFailed')
        : code === 'SOURCE_CHANGED' ? t('sourceChanged')
        : code === 'RATE_LIMITED' || code === 'AI_CONCURRENCY_LIMITED' ? t('refineRateLimited')
        : code === 'NO_CHANGE' ? t('refineNoChange')
        : code === 'REVIEW_INCOMPLETE' ? `${t('suggestionReviewIncomplete')} ${reviewFeedback}`.trim()
        : code === 'REVIEW_NOT_PASSED' ? `${t('suggestionReviewNotPassed')} ${reviewFeedback}`.trim()
        : code === 'REVIEW_REQUIRED' ? t('reviewRequired')
        : code === 'CONTINUITY_CONTEXT_PENDING' ? t('contextPending')
        : code === 'MEMORY_UPDATE_IN_PROGRESS' ? t('suggestionMemoryBusy')
        : code === 'VERSION_ARCHIVE_UNAVAILABLE' ? t('versionArchiveUnavailable')
        : code === 'SAVE_PERMISSION_DENIED' ? t('savePermissionDenied')
        : code === 'INVALID_SEGMENT' ? t('invalidSegment')
        : code === 'SAVE_WRITE_FAILED' ? t('suggestionSaveFailed')
        : t('refineFailed')
      setSuggestionStatus('')
      setSuggestionError(errorMsg)
      throw new Error(errorMsg)
    } finally {
      applyingSuggestion.current = false
    }
  }, [selectedChapter, isSaving, premise, storyId, t, locale, latestSequence])

  const proseParagraphs = useMemo(() => reviewParagraphs(visibleText), [visibleText])
  const stageLabel = currentStage ? t(currentStage === 1 ? 'stageDaily' : currentStage === 2 ? 'stagePsychological' : 'stageResolution') : ''
  const statusLabel = isSaving ? t('savingCurrent') : currentStage ? `${stageLabel} (${currentStage}/3)` : draftText ? t('statusStreaming') : t('statusWaiting')

  useEffect(() => {
    setEditSelection(null)
    setRewritePreview(null)
    setRewriteError('')
    setSuggestionStatus('')
    setSuggestionError('')
  }, [selectedId, draft?.id])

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

  const startSelectionRewrite = async (mode: RewriteMode, wholeChapter = false) => {
    const selection = wholeChapter && (selectedChapter || draft) ? { text: visibleText, source: visibleText, span: { start: 0, end: visibleText.length }, segmentId: selectedChapter?.id || null, draftId: selectedChapter ? null : draft?.id || null, x: 0, y: 0 } : editSelection
    if (!selection?.span || rewriteBusy || (mode === 'custom' && !revisionInstruction.trim())) return
    setRewriteBusy(true)
    setRewritePreview(null)
    setRewriteError('')
    setRewriteStatus('')
    try {
      const response = await fetch(wholeChapter ? '/api/refine' : '/api/rewrite-selection', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wholeChapter ? {
          storyId, sequence: selectedChapter?.sequence || draft?.sequence, replacementSegmentId: selection.segmentId || undefined, scope: 'chapter',
          originalText: selection.source, feedback: '无额外质检建议', revisionInstruction, locale,
        } : {
          storyId, mode, instruction: revisionInstruction, selectedText: selection.text,
          before: selection.source.slice(Math.max(0, selection.span.start - 300), selection.span.start),
          after: selection.source.slice(selection.span.end, selection.span.end + 300),
        }),
      })
      if (!response.ok) throw new Error(response.status === 429 ? t('rewriteRateLimit') : t('rewriteFailed'))
      const result = await response.json() as { replacement?: string; content?: string }
      const replacement = (result.replacement || result.content)?.trim()
      if (!replacement) throw new Error(t('rewriteEmpty'))
      setRewritePreview({ selection, replacement, instruction: revisionInstruction.trim() })
      setEditSelection(null)
      window.getSelection()?.removeAllRanges()
    } catch (error) {
      setRewriteError(error instanceof Error && (error.message === t('rewriteRateLimit') || error.message === t('rewriteFailed') || error.message === t('rewriteEmpty')) ? error.message : t('rewriteFailed'))
    } finally { setRewriteBusy(false) }
  }

  const reviewRewrite = async () => {
    const preview = rewritePreview
    if (!preview?.selection.span || rewriteBusy || !preview.selection.segmentId || !selectedChapter) return
    setRewriteBusy(true)
    setRewriteError('')
    try {
      const updated = replaceSourceSpan(preview.selection.source, preview.selection.span, preview.replacement)
      const response = await fetch('/api/evaluate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyId, locale, sequence: selectedChapter.sequence, replacementSegmentId: preview.selection.segmentId, text: updated, instruction: preview.instruction, revisionScope: preview.selection.span.start === 0 && preview.selection.span.end === preview.selection.source.length ? 'chapter' : 'selection', revisionSelection: preview.selection.span.end - preview.selection.span.start <= 2000 ? preview.selection.text : undefined }) })
      if (!response.ok) throw new Error(t('reviewFailed'))
      const review = await response.json() as EvalResult
      setRewritePreview(current => current === preview ? { ...current, review } : current)
      setEvalResult(review)
      setEvaluatedContent(updated.trim())
      setEvaluatedSourceId(preview.selection.segmentId)
    } catch { setRewriteError(t('reviewFailed')) } finally { setRewriteBusy(false) }
  }

  const applySelectionRewrite = async () => {
    if (!rewritePreview) return
    const { selection, replacement } = rewritePreview
    if (!selection.span) return
    const currentSource = selection.segmentId ? selectedChapter?.content : draftText
    const currentId = selection.segmentId ? selectedChapter?.id : draft?.id
    if (currentSource !== selection.source || currentId !== (selection.segmentId || selection.draftId)) {
      setRewriteError(t('sourceChanged'))
      setRewritePreview(null)
      return
    }
    const updated = replaceSourceSpan(selection.source, selection.span, replacement)
    if (!updated.trim() || updated.length > 50000) { setRewriteError(t('rewriteTooLong')); return }
    setRewriteBusy(true)
    setRewriteError('')
    try {
      if (selection.segmentId) {
        if (!rewritePreview.review || rewritePreview.review.reviewStatus !== 'complete' || rewritePreview.review.needsRevision) throw new Error(t('reviewNotPassed'))
        const result = await tryReplaceSavedSegment(storyId, selection.segmentId, selection.source, updated)
        if (!result.ok) throw new Error(t(result.error === 'SOURCE_CHANGED' ? 'sourceChanged'
          : result.error === 'REVIEW_REQUIRED' ? 'reviewRequired'
          : result.error === 'CONTINUITY_CONTEXT_PENDING' ? 'contextPending'
          : result.error === 'MEMORY_UPDATE_IN_PROGRESS' ? 'suggestionMemoryBusy'
          : result.error === 'VERSION_ARCHIVE_UNAVAILABLE' ? 'versionArchiveUnavailable' : 'suggestionSaveFailed'))
        const saved = result.segment
        setSegments(previous => previous.map(segment => segment.id === saved.id ? { ...segment, content: saved.content } : segment))
        setEvaluatedContent(saved.content.trim())
        setEvaluatedSourceId(saved.id)
        setIsPublic(false)
        setDiagnosis(null)
        // Editing a saved chapter rewinds and rebuilds this and all later memory.
        setMemoryUpdate({ sequence: latestSequence, status: 'pending' })
        setNotice(t('rewriteSaved'))
      } else {
        evaluationRequestId.current += 1
        setIsEvaluating(false)
        setDraft(previous => previous?.id === selection.draftId ? { ...previous, content: updated, localDirty: true } : previous)
        setCompletion('')
        setEvalResult(null)
        setEvaluatedContent(null)
        setEvaluatedSourceId(null)
      }
      setRewritePreview(null)
      setEditSelection(null)
      setRewriteStatus(t('replaced'))
    } catch (error) {
      setRewriteError(error instanceof Error && [t('reviewFailed'), t('reviewNotPassed'), t('sourceChanged'), t('reviewRequired'), t('contextPending'), t('suggestionMemoryBusy'), t('versionArchiveUnavailable'), t('suggestionSaveFailed')].includes(error.message) ? error.message : t('replaceFailed'))
    } finally { setRewriteBusy(false) }
  }
  const discardDraft = async () => {
    if (draftText && !confirmDiscard) { setConfirmDiscard(true); return }
    setConfirmDiscard(false)
    discardingDraft.current = true
    try {
      if (cloudSyncInFlight.current) await cloudSyncInFlight.current
      const current = liveDraft.current || draft
      if (current?.cloudRevision) {
        const deleted = await deleteCloudDraft(storyId, current.id, current.cloudRevision)
        if (!deleted && !current.syncChoiceRequired) {
          setNotice(t('cloudDraftChangedAfterSave'))
          discardingDraft.current = false
          return
        }
      }
    } catch {
      setNotice(t('draftDeleteFailed'))
      discardingDraft.current = false
      return
    }
    autoStarted.current = true
    setDraft(null); setCompletion(''); setNotice(''); setSaveError('')
    liveDraft.current = null
    void openChapter(latestSequence)
    try { localStorage.removeItem(storageKey) } catch { /* No stored draft. */ }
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
        ? { sequence: current.sequence, status: target < current.sequence ? 'pending' : result.status } : current)
    } catch {
      setNotice(t('memoryRetryFailed'))
    } finally { memoryActionInFlight.current = false }
  }

  const wakeMemory = async () => {
    if (!memoryUpdate || memoryUpdate.status === 'complete') return
    try {
      const result = await wakeStuckMemoryJob(storyId, memoryUpdate.sequence)
      if (result.status === 'complete') {
        setMemoryUpdate({ sequence: memoryUpdate.sequence, status: 'complete' })
        setMemoryStuck(false)
        memoryPendingSince.current = 0
      } else if (result.status === 'failed') {
        setMemoryUpdate({ sequence: memoryUpdate.sequence, status: 'failed' })
        setMemoryStuck(false)
      } else {
        memoryPendingSince.current = Date.now()
        setMemoryStuck(false)
        setMemoryUpdate({ sequence: memoryUpdate.sequence, status: 'pending' })
      }
    } catch {
      setNotice(t('memoryRetryFailed'))
    }
  }

  const skipMemory = async () => {
    if (!memoryUpdate || memoryUpdate.status === 'complete' || memoryActionInFlight.current) return
    const stuckPending = memoryUpdate.status === 'pending' && memoryStuck
    if (memoryUpdate.status !== 'failed' && !stuckPending) return
    memoryActionInFlight.current = true
    try {
      const target = memoryUpdate.failedSequence || memoryUpdate.sequence
      await forceSkipMemory(storyId, target)
      setMemoryStuck(false)
      setMemoryUpdate(current => current?.sequence === memoryUpdate.sequence
        ? { sequence: current.sequence, status: target < current.sequence ? 'pending' : 'complete' } : current)
      setNotice(t(target < memoryUpdate.sequence ? 'memoryPending' : 'forceSkipSuccess'))
    } catch {
      setNotice(t('forceSkipFailed'))
    } finally { memoryActionInFlight.current = false; setSkipMemoryOpen(false) }
  }

  useEffect(() => {
    const dialog = skipMemoryDialog.current
    if (skipMemoryOpen && (memoryUpdate?.status === 'failed' || (memoryUpdate?.status === 'pending' && memoryStuck))) dialog?.showModal()
    else dialog?.close()
  }, [skipMemoryOpen, memoryUpdate?.status, memoryStuck])

  return (
    <>
    <button type="button" onClick={() => setIsSettingsOpen(true)}
      className="fixed bottom-4 left-4 z-40 flex items-center gap-1.5 rounded-full border border-amber-300 bg-white/95 px-3 py-2 text-xs font-semibold text-amber-900 shadow-lg backdrop-blur hover:bg-amber-50"
      aria-label={t('mySettings')}>
      <BookOpen className="h-3.5 w-3.5" />{t('mySettings')}
    </button>
    <div className="space-y-5 pb-48 sm:pb-32">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-500">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5"><BookOpen aria-hidden="true" className="h-4 w-4" /> {t('savedCount', { count: chapterCount.toLocaleString(locale) })}</span>
          <span className="text-stone-300">·</span>
          <span>{visibleText.length.toLocaleString(locale)} {locale === 'en' ? 'characters' : locale === 'zh-TW' ? '字元' : '字符'} · {draft && !selectedChapter ? t('draftUnsaved') : t('savedText')}</span>
        </div>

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
          <Button
            id="critic-toggle-btn"
            variant="outline"
            size="sm"
            onClick={() => {
              setIsCriticOpen(prev => !prev)
              if (!isCriticOpen && !currentEvalResult && visibleText.trim() && !isEvaluating) {
                void runEvaluation(visibleText, selectedChapter)
              }
            }}
            className={`h-8 gap-1.5 text-xs ${
              currentEvalResult && currentEvalResult.final_score < 85
                ? 'border-rose-300 text-rose-600 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40'
                : 'text-stone-700'
            }`}
          >
            <Flame className="h-3.5 w-3.5 text-rose-500" />
            {currentEvalResult?.reviewStatus === 'incomplete' ? t('reviewIncomplete') : currentEvalResult ? t('criticScore', { score: currentEvalResult.final_score }) : selectedChapter ? t('generateParagraphComments') : t('critic')}
          </Button>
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
              title={inlineCommentsCollapsed ? "展开所有批注" : "一键折叠所有批注"}
            >
              {inlineCommentsCollapsed ? <UnfoldVertical className="h-3.5 w-3.5" /> : <FoldVertical className="h-3.5 w-3.5" />}
              {inlineCommentsCollapsed ? "展开所有" : "一键折叠"}
            </Button>
          )}
          {currentEvalResult && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCritic}
              className="h-8 gap-1.5 text-xs text-emerald-700 hover:text-emerald-900 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-200"
              title="一键导出当前所有的质检意见"
            >
              <Copy className="h-3.5 w-3.5" /> 导出意见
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
        </div>
      </div>

      {(chapterCount > 0 || draft) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white p-3">
          {segments.length > 0 && segments[0].sequence > 1 && <Button variant="outline" size="sm" disabled={directoryBusy || busy} onClick={() => void loadDirectory('older')}>{t('loadOlder')}</Button>}
          <label htmlFor="chapter-select" className="shrink-0 text-sm font-medium">{t('chapterDirectory')}</label>
          <select id="chapter-select" value={selectedChapter?.id || ''} disabled={busy}
            onChange={event => { const chapter = segments.find(segment => segment.id === event.target.value); if (chapter) selectChapter(chapter); else { evaluationRequestId.current += 1; setIsEvaluating(false); setSelectedId(null) } }}
            className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50 p-2 text-sm disabled:opacity-60">
            {segments.map(segment => <option key={segment.id} value={segment.id}>{t('chapterOption', { sequence: segment.sequence.toLocaleString(locale) })} {segment.title ? `- ${segment.title}` : ''}</option>)}
            {draft && <option value="">{t('draftOption', { sequence: draft.sequence.toLocaleString(locale), status: busy ? t('generating') : t('draft') })}</option>}
          </select>
          {segments.length > 0 && segments.at(-1)!.sequence < latestSequence && <Button variant="outline" size="sm" disabled={directoryBusy || busy} onClick={() => void loadDirectory('newer')}>{t('loadNewer')}</Button>}
          <input type="number" min={1} max={latestSequence} value={jumpSequence} onChange={event => setJumpSequence(event.target.value)} aria-label={t('jumpChapter')} className="w-20 rounded-lg border border-stone-200 p-2 text-sm" />
          <Button variant="outline" size="sm" disabled={directoryBusy || busy || !Number.isSafeInteger(Number(jumpSequence)) || Number(jumpSequence) < 1 || Number(jumpSequence) > latestSequence} onClick={() => void openChapter(Number(jumpSequence))}>{t('jump')}</Button>
        </div>
      )}

      {busy && <ProgressStatus compact label={statusLabel} activeText={!!draftText && !isSaving}
        hint={isSaving ? t('savingCurrent') : draftText ? t('streamingHint') : t('connectingHint')} />}
      {currentStage && <div role="status" className="space-y-1 text-xs text-amber-800">
        <span>{t('stageProgress', { completed: currentStage - 1, stage: currentStage })}</span>
        <div className="h-1.5 overflow-hidden rounded-full bg-amber-100"><div className="h-full bg-amber-600 transition-all" style={{ width: `${((currentStage - 1) / 3) * 100}%` }} /></div>
      </div>}
      {!busy && memoryUpdate && (
        <div role="status" className={`flex flex-wrap items-center gap-2 text-sm ${memoryUpdate.status === 'complete' ? 'text-emerald-700' : 'text-amber-800'}`}>
          {memoryUpdate.status === 'complete' ? <Check aria-hidden="true" className="h-4 w-4" /> : <Loader2 aria-hidden="true" className={`h-4 w-4 ${memoryUpdate.status === 'pending' ? 'animate-spin' : ''}`} />}
          <span>{memoryUpdate.status === 'complete' ? t('memorySaved') : memoryUpdate.status === 'failed' ? t('memoryFailed') : memoryStuck ? t('memoryStuck') : t('memoryPending')}</span>
          {memoryUpdate.status === 'failed' && <><Button size="sm" variant="outline" onClick={() => void retryMemory()}>{t('retryMemory')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setSkipMemoryOpen(true)}>{t('forceSkipMemory')}</Button></>}
          {memoryUpdate.status === 'pending' && memoryStuck && <><Button size="sm" variant="outline" onClick={() => void wakeMemory()}>{t('wakeMemory')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setSkipMemoryOpen(true)}>{t('forceSkipMemory')}</Button></>}
        </div>
      )}
      {!busy && !draft && notice && <p role="alert" className="text-sm text-amber-800">{notice}</p>}

      {!busy && draft && (saveError || notice || error) && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <p role="alert" className="text-sm leading-relaxed text-amber-900">
            {(() => {
              const generationMessage = error?.message.includes('INSUFFICIENT_CREDITS')
                ? t('insufficientCredits')
                : error?.message.includes('CONTINUITY_CONTEXT_PENDING')
                  ? t('memoryPending')
                : error?.message.includes('长度上限')
                ? t('generationOutputLimit')
                : error?.message.includes('没有收到正文')
                  ? t('generationNoBody')
                  : t('generationError')
              const msg = saveError || (paused.current || multiStageMarker.test(draft.prompt) ? notice : error ? generationMessage : notice) || ''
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
              <Button onClick={() => void (saveRequiresReview ? handleAcceptAndSave() : persistDraft({ ...draft, content: draftText }))}>{saveRequiresReview ? t('reviewAndSave') : t('retrySave')}</Button>
              {saveRequiresReview && <Button variant="outline" onClick={() => void handleDirectSave()}><Save className="h-4 w-4" />{t('directSave')}</Button>}
            </> : <Button disabled={memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed'} onClick={() => void (multiStageMarker.test(draft.prompt) ? handleMultiStage(draft) : handleGenerate(true))}><RotateCcw aria-hidden="true" className="h-4 w-4" />{multiStageMarker.test(draft.prompt) ? t('resumeStage') : draftText.trim() ? t('continueChapter') : t('retryChapter')}</Button>}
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

      {(selectedChapter || draft) && !rewritePreview && <section className="space-y-2 rounded-xl border p-4">
        <label htmlFor="revision-instruction" className="text-sm font-medium">{t('revisionInstruction')}</label>
        <Textarea id="revision-instruction" maxLength={4000} value={revisionInstruction} onChange={event => setRevisionInstruction(event.target.value)} placeholder={t('revisionPlaceholder')} />
        <p className="text-xs text-stone-500">{revisionInstruction.length}/4000</p>
        <div className="flex gap-2">
          <Button type="button" disabled={busy || rewriteBusy || !revisionInstruction.trim()} onClick={() => void startSelectionRewrite('custom', true)}>{t('reviseChapter')}</Button>
          <Button type="button" variant="outline" disabled={busy || rewriteBusy || !editSelection?.span || !revisionInstruction.trim()} onClick={() => void startSelectionRewrite('custom')}>{t('reviseSelection')}</Button>
        </div>
      </section>}
      <section className="space-y-2">
        <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => {
          setRewriteBusy(true)
          void getSeriesDiagnosis(storyId).then(setDiagnosis).catch(() => setRewriteError(t('diagnosisFailed'))).finally(() => setRewriteBusy(false))
        }}>{t('seriesDiagnosis')}</Button>
        {diagnosis && <div className="space-y-2 text-sm">
          {diagnosis.truncated && <p>{t('diagnosisTruncated')}</p>}{diagnosis.memoryPending && <p>{t('diagnosisMemoryPending')}</p>}
          {!diagnosis.findings.length && <p>{t('diagnosisEmpty')}</p>}
          {diagnosis.findings.map((finding, index) => <div key={index} className="rounded border p-2">
            <p>{finding.kind === 'repetition' ? t('seriesRepetition') : t('seriesOverdue')} · {t('chapterLabel')} {finding.chapters.join(' / ')}</p>
            <p>{finding.detail}</p><blockquote className="whitespace-pre-wrap">{finding.evidence}</blockquote>
          </div>)}
        </div>}
      </section>
      {selectedChapter && !rewritePreview && <section className="space-y-2">
        <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => {
          setRewriteBusy(true)
          void getChapterVersions(storyId, selectedChapter.id).then(setVersions).catch(() => setRewriteError(t('versionLoadFailed'))).finally(() => setRewriteBusy(false))
        }}>{t('viewVersions')}</Button>
        {versions && <div><h3>{t('versionHistory')}</h3>{versions.map(version => <div key={version.id} className="my-2 rounded border p-2">
          <p>{new Date(version.created_at).toLocaleString(locale)}</p>
          <Button type="button" variant="outline" onClick={() => {
            setRewritePreview({ selection: { text: selectedChapter.content, source: selectedChapter.content, span: { start: 0, end: selectedChapter.content.length }, segmentId: selectedChapter.id, draftId: null, x: 0, y: 0 }, replacement: version.content, instruction: '' })
            setVersions(null)
          }}>{t('useVersion')}</Button>
        </div>)}</div>}
      </section>}
      {rewriteStatus && <p role="status" className="text-sm text-emerald-700">{rewriteStatus}</p>}
      {rewriteError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{rewriteError}</p>}
      {rewritePreview && <section aria-label={t('rewritePreview')} className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h3 className="text-sm font-semibold text-amber-950">{t('rewritePreview')}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="mb-1 text-xs text-stone-500">{t('original')}</p><p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm text-stone-700">{rewritePreview.selection.text}</p></div>
          <div><p className="mb-1 text-xs text-stone-500">{t('suggestedReplacement')}</p><p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm text-stone-900">{rewritePreview.replacement}</p></div>
        </div>
        {rewritePreview.selection.segmentId && <div className="space-y-2 text-sm">
          <p>{rewritePreview.review ? (rewritePreview.review.reviewStatus !== 'complete' ? t('revisionReviewIncomplete') : rewritePreview.review.needsRevision ? t('revisionReviewIssues') : t('revisionReviewComplete')) : t('revisionReviewPending')}</p>
          {rewritePreview.review && <div className="space-y-2">
            <p className="whitespace-pre-wrap">{rewritePreview.review.feedback}</p>
            {rewritePreview.review.requestAdherence && <p>{rewritePreview.review.requestAdherence.detail}</p>}
            {(rewritePreview.review.continuityIssues || []).map((issue, index) => <p key={`c${index}`}>{issue.detail} {issue.evidence}</p>)}
            {(rewritePreview.review.paragraphComments || []).map((comment, index) => <p key={`p${index}`}>P{comment.paragraph} “{comment.quote}” — {comment.issue} {comment.suggestion}</p>)}
          </div>}
          {selectedChapter && selectedChapter.sequence < latestSequence && <p>{t('revisionImpact', { first: selectedChapter.sequence + 1, last: latestSequence })}</p>}
          <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => void reviewRewrite()}>{t('reviewRevision')}</Button>
        </div>}
        <div className="flex gap-2">
          <Button type="button" disabled={rewriteBusy || (!!rewritePreview.selection.segmentId && (!rewritePreview.review || rewritePreview.review.reviewStatus !== 'complete' || !!rewritePreview.review.needsRevision))} onClick={() => void applySelectionRewrite()}>{rewriteBusy ? t('replacing') : t('replaceSelection')}</Button>
          <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => { setEditSelection(rewritePreview.selection); setRewritePreview(null) }}>{t('continueRevision')}</Button>
          <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => setRewritePreview(null)}>{t('cancel')}</Button>
        </div>
      </section>}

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
            <h2 className={`text-xl font-semibold ${theme === 'night' ? 'text-stone-100' : 'text-stone-800'}`}>
              {t('chapterSequence', { sequence: (selectedChapter?.sequence || draft?.sequence || 0).toLocaleString(locale) })}
            </h2>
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
                    <span>{inlineCommentsCollapsed ? "展开所有" : "一键折叠"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          {suggestionStatus && <p role="status" className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">{suggestionStatus}</p>}
          {suggestionError && <p role="alert" className="mb-4 text-sm text-rose-700 dark:text-rose-300">{suggestionError}</p>}
          {selectedChapter?.title && <h2 className="mb-6 mt-0 inline-block border-b border-stone-200 pb-2 text-xl font-bold opacity-80">{selectedChapter.title}</h2>}
          <div ref={proseRef} className={`prose max-w-none prose-p:indent-8 ${
            theme === 'night' ? 'prose-invert text-stone-300' : 'prose-stone'
          } ${
            fontSize === 'sm'
              ? 'prose-p:text-base prose-p:leading-relaxed'
              : fontSize === 'lg'
              ? 'prose-p:text-xl prose-p:leading-loose'
              : 'prose-p:text-lg prose-p:leading-loose'
          }`}>
            {selectedChapter && !selectedChapter.content ? <p role={chapterLoadError ? 'alert' : 'status'}>{chapterLoadError ? '章节加载失败，请重新选择。' : '…'}</p> : !selectedChapter && draft && editingDraft ? <Textarea
              aria-label={t('editDraftAria')}
              value={draftText}
              disabled={isSaving}
              onChange={event => {
                evaluationRequestId.current += 1
                setIsEvaluating(false)
                const content = event.target.value
                setCompletion('')
                setDraft(previous => previous ? { ...previous, content, prompt: multiStageMarker.test(previous.prompt) ? '手工编辑草稿' : previous.prompt, localDirty: true } : null)
                setEvalResult(null)
                setEvaluatedContent(null)
                setEvaluatedSourceId(null)
                setSaveRequiresReview(true)
                setNotice(t('draftEdited'))
              }}
              rows={18} maxLength={50000} className="min-h-96 w-full bg-white text-base leading-relaxed text-stone-900"
            /> : proseParagraphs.length === 0 ? (
              <ReactMarkdown>{visibleText}</ReactMarkdown>
            ) : (
              proseParagraphs.map((paragraph, index) => {
                const pNum = index + 1
                const pComments = commentsByParagraph.get(pNum) || []
                const hasComments = pComments.length > 0
                const hasBlocking = pComments.some(c => c.severity === 'blocking')
                const hasMajor = pComments.some(c => c.severity === 'major')

                return (
                  <div key={pNum} className="relative group/paragraph my-3" data-paragraph-block={pNum}>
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
                      <ReactMarkdown>{paragraph}</ReactMarkdown>
                    </div>

                    {showInlineComments && hasComments && (
                      <div className="not-prose my-3 space-y-2.5">
                        {pComments.map((comment, cIdx) => (
                          <InlineReviewCard
                            key={`inline-cr-${pNum}-${cIdx}`}
                            comment={comment}
                            commentIndex={cIdx}
                            isCollapsedAll={inlineCommentsCollapsed}
                            theme={theme}
                            disabled={busy || isRefining || isEvaluating}
                            onApplySuggestion={!selectedChapter && draft ? handleApplyParagraphSuggestion : selectedChapter?.content ? handleApplySavedChapterSuggestion : undefined}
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
              <Button variant="ghost" size="sm" className={theme === 'night' ? 'text-stone-500 hover:text-stone-300' : 'text-stone-400 hover:text-stone-600'} onClick={() => { setFeedbackError(''); setIsFeedbackOpen(true) }}>
                <MessageSquare className="h-4 w-4 mr-1.5" />
                {t('feedback')}
              </Button>
            </div>
          )}
        </article>
      )}

      <CriticPanel
        evalReport={currentEvalResult}
        isEvaluating={isEvaluating}
        isRefining={isRefining}
        onStopRefine={() => refinementController.current?.abort()}
        stopRefineLabel={t('refineStop')}
        canRefine={!!draft && !selectedChapter}
        refineMessage={refineMessage}
        refineFailed={refineFailed}
        isOpen={isCriticOpen}
        onClose={() => setIsCriticOpen(false)}
        onRefine={() => void handleRefine()}
        onReEvaluate={() => { setRefineMessage(''); setRefineFailed(false); void runEvaluation(visibleText, selectedChapter) }}
        onAcceptAndSave={draft && !selectedChapter ? () => void handleAcceptAndSave() : undefined}
        onDirectSave={draft && !selectedChapter ? () => void handleDirectSave() : undefined}
        isSaving={isSaving}
        theme={theme}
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
      />

      {selectedChapter && <nav aria-label={t('chapterNavigation')} className="flex items-center justify-between">
        <Button variant="outline" disabled={busy || directoryBusy || selectedChapter.sequence <= 1} onClick={() => void moveChapter('previous', selectedChapter.sequence)}><ChevronLeft aria-hidden="true" className="h-4 w-4" />{t('previous')}</Button>
        <span className="text-sm text-stone-500">{selectedChapter.sequence} / {latestSequence}</span>
        <Button variant="outline" disabled={busy || directoryBusy || selectedChapter.sequence >= latestSequence} onClick={() => void moveChapter('next', selectedChapter.sequence)}>{t('next')}<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
      </nav>}
      {draftReady && !chapterCount && !draft && !busy && <div className="rounded-2xl border border-dashed border-stone-300 p-12 text-center text-stone-500">{t('emptyStory')}</div>}

      {/* 历史章节阅读提示 */}
      {!isLatestChapter && !draft && !showStudioForPast && (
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
      {(isLatestChapter || draft || showStudioForPast || !chapterCount) && (
        <div className={`mt-8 rounded-2xl border p-4 sm:p-6 shadow-xs transition-colors ${
          theme === 'night'
            ? 'border-stone-800 bg-[#1c1917] text-stone-200'
            : theme === 'eye'
            ? 'border-emerald-200/70 bg-[#f4f8f3] text-stone-900'
            : 'border-stone-200/90 bg-white text-stone-900'
        }`}>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="chapter-instruction" className={`text-xs font-medium ${theme === 'night' ? 'text-stone-400' : 'text-stone-500'}`}>
                {draft ? t('currentChapter') : t('nextDirection')}
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsLorebookOpen(true)}
                  className={`flex items-center gap-1.5 text-xs font-medium transition-colors hover:underline ${
                    theme === 'night' ? 'text-amber-400 hover:text-amber-300' : 'text-amber-600 hover:text-amber-700'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {t('memorySettings')}
                </button>
                <label className={`flex items-center gap-2 text-xs ${theme === 'night' ? 'text-stone-400' : 'text-stone-500'}`}>{t('length')}
                  <select
                    aria-label={t('lengthAria')}
                    value={length}
                    disabled={busy}
                    onChange={event => setLength(event.target.value as ChapterLength)}
                    className={`rounded-lg border px-2 py-1 text-xs ${
                      theme === 'night'
                        ? 'border-stone-700 bg-stone-900 text-stone-200'
                        : 'border-stone-200 bg-stone-50 text-stone-700'
                    }`}
                  >
                    {Object.entries(chapterLengths).map(([key, value]) => <option key={key} value={key}>{value.label} · {value.range}</option>)}
                  </select>
                </label>
              </div>
            </div>
            {plotSuggestions.length > 0 && !draft && !busy && (
              <div className="flex flex-wrap gap-2 mb-2">
                <span className="text-[10px] uppercase text-stone-400 font-semibold tracking-wider self-center mr-1">{t('inspiration')}</span>
                {plotSuggestions.map((suggestion, idx) => (
                  <button key={idx} onClick={() => setInstruction(suggestion)}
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
            <div className="flex items-end gap-3">
              <Textarea
                id="chapter-instruction"
                value={instruction}
                onChange={event => setInstruction(event.target.value)}
                rows={2}
                placeholder={fetchingSuggestions ? t('suggestingPlaceholder') : t('instructionPlaceholder')}
                disabled={busy || !!draft}
                className={`min-w-0 flex-1 resize-none text-sm ${
                  theme === 'night'
                    ? 'bg-stone-900 border-stone-700 text-stone-200 placeholder:text-stone-500 focus:bg-stone-950'
                    : 'bg-stone-50 border-stone-200 text-stone-900 focus:bg-white'
                }`}
              />
              {isGenerating || isLoading ? <Button variant="outline" onClick={() => { paused.current = true; stageAbort.current?.abort(); stop() }} className="mb-0.5 h-10"><Square aria-hidden="true" className="h-3 w-3" />{t('stop')}</Button>
                : (
                  <div className="flex flex-col gap-2">
                    <Button
                      onClick={() => draft ? (saveError ? saveRequiresReview ? void handleAcceptAndSave() : void persistDraft({ ...draft, content: draftText }) : multiStageMarker.test(draft.prompt) ? void handleMultiStage(draft) : void handleGenerate(true)) : !chapterCount ? void handleMultiStage() : void handleGenerate()}
                      disabled={isSaving || !draftReady || (!saveError && memoryUpdate?.status !== undefined && memoryUpdate.status !== 'complete')}
                      className={`mb-0.5 h-10 text-white shadow-xs ${
                        theme === 'night' ? 'bg-amber-600 hover:bg-amber-500' : 'bg-stone-900 hover:bg-stone-800'
                      }`}
                    >
                      {isSaving && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                      {isSaving ? t('saving') : saveError ? saveRequiresReview ? t('reviewAndSave') : t('retrySave') : memoryUpdate?.status === 'pending' ? (memoryStuck ? t('memoryStuck') : t('memoryUpdating')) : memoryUpdate?.status === 'failed' ? t('memoryUpdateFailed') : draft ? (multiStageMarker.test(draft.prompt) ? t('resumeStage') : draftText.trim() ? t('continueChapterAction') : t('retryChapterAction')) : !chapterCount ? t('startFirst') : t('createChapter', { sequence: nextSequence.toLocaleString(locale) })}
                    </Button>
                    {draft && !!draftText.trim() && !saveError && (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setIsCriticOpen(true)}
                            className="flex-1 h-8 text-xs border-rose-200 bg-rose-50/50 hover:bg-rose-100/60 text-rose-700"
                          >
                            <Flame className="w-3.5 h-3.5 mr-1 text-rose-500" />
                            {t('critic')} {currentEvalResult ? `(${currentEvalResult.final_score})` : ''}
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => void handleAcceptAndSave()}
                            disabled={isEvaluating || isRefining || isSaving || isGenerating || isLoading}
                            className="flex-1 h-8 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
                          >
                            {isEvaluating || isSaving ? (
                              <>
                                <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                                {isEvaluating ? t('evaluating') : t('saveLoading')}
                              </>
                            ) : (
                              t('criticSave')
                            )}
                          </Button>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDirectSave()}
                          disabled={isSaving || isGenerating || isLoading}
                          className="w-full h-7 text-xs border-stone-300 text-stone-600 hover:bg-stone-100"
                        >
                          <Save className="w-3 h-3 mr-1" />
                          {isSaving ? t('saving') : t('directSave')}
                        </Button>
                      </div>
                    )}
                    {!draft && !saveError && (
                      <div className="flex gap-2">
                        <Button onClick={handleFetchSuggestions} variant="outline" size="sm" disabled={fetchingSuggestions || !draftReady} className="flex-1 h-8 text-xs border-blue-200 bg-blue-50/50 hover:bg-blue-100/50 text-blue-700 px-2">
                          {fetchingSuggestions ? <Loader2 aria-hidden="true" className="h-3 w-3 mr-1 animate-spin" /> : <Sparkles aria-hidden="true" className="h-3 w-3 mr-1" />}
                          {fetchingSuggestions ? t('suggesting') : t('plotDirection')}
                        </Button>
                        <Button onClick={handleGachaMode} variant="outline" size="sm" disabled={isSaving || gachaStarting || !draftReady} className="flex-1 h-8 text-xs border-amber-200 bg-amber-50/50 hover:bg-amber-100/50 text-amber-700 px-2">
                          <Dices aria-hidden="true" className="h-3 w-3 mr-1" />
                          {t('gachaCost')}
                        </Button>
                      </div>
                    )}
                  </div>
                )
              }
            </div>
            <p className={`text-[11px] text-center ${theme === 'night' ? 'text-stone-500' : 'text-stone-400'}`}>
              {t('studioHint')}
            </p>
          </div>
        </div>
      )}

      <dialog ref={skipMemoryDialog} onClose={() => setSkipMemoryOpen(false)} aria-labelledby="skip-memory-title" aria-describedby="skip-memory-description"
        className="w-full max-w-md rounded-xl bg-white p-6 text-stone-900 shadow-xl backdrop:bg-stone-900/50">
        <h2 id="skip-memory-title" className="font-semibold">{t('forceSkipMemory')}</h2>
        <p id="skip-memory-description" className="mt-3 text-sm">{t('forceSkipConfirm')}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setSkipMemoryOpen(false)}>{t('cancel')}</Button>
          <Button onClick={() => void skipMemory()}>{t('forceSkipMemory')}</Button>
        </div>
      </dialog>

      <StoryExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        title={title}
        premise={premise}
        segments={segments}
        expectedCount={chapterCount}
        chaptersEndpoint={`/api/stories/${storyId}/chapters`}
        currentChapter={selectedChapter}
      />

      {isShareOpen && <StoryShareModal
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
        storyId={storyId}
        isPublic={isPublic}
        onStatusChange={setIsPublic}
        storyTitle={title}
      />}

      {isLorebookOpen && <LorebookPanel storyId={storyId} onClose={() => setIsLorebookOpen(false)} />}
      {isSettingsOpen && <StorySettingsPanel storyId={storyId} initialPremise={premise} initialOutline={initialOutline}
        onClose={() => setIsSettingsOpen(false)} onLorebook={() => { setIsSettingsOpen(false); setIsLorebookOpen(true) }} />}

      {gachaMode && gachaReservation && (
        <GachaPanel
          storyId={storyId}
          length={length}
          sequence={latestSequence + 1}
          requestPrompt={gachaPrompt}
          batchId={gachaReservation.batchId}
          requestIds={gachaReservation.requests}
          onSelect={acceptGachaResult}
          onCancel={() => {
            watchBatchCredits(gachaReservation.batchId)
            void fetch(`/api/gacha/${gachaReservation.batchId}/cancel`, { method: 'POST' }).then(response => {
              if (!response.ok) setNotice(t('refundPending'))
            }).catch(() => setNotice(t('cancelGachaPending')))
            setGachaMode(false); setGachaReservation(null)
          }}
        />
      )}

      {isFeedbackOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-800">{t('feedbackTitle')}</h3>
              <a 
                href="https://atang-sp.run.place" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="text-xs text-amber-700 hover:text-amber-900 hover:underline"
              >
                {t('forum')}
              </a>
            </div>
            {!feedbackSuccess ? (
              <>
                <div className="flex gap-2">
                  <Button variant={feedbackType === 'thumbs_up' ? 'default' : 'outline'} size="sm" className={feedbackType === 'thumbs_up' ? 'bg-amber-600 hover:bg-amber-700' : ''} onClick={() => setFeedbackType('thumbs_up')}>
                    <ThumbsUp className="w-4 h-4 mr-1.5" /> {t('good')}
                  </Button>
                  <Button variant={feedbackType === 'thumbs_down' ? 'default' : 'outline'} size="sm" className={feedbackType === 'thumbs_down' ? 'bg-stone-800 hover:bg-stone-900' : ''} onClick={() => setFeedbackType('thumbs_down')}>
                    <ThumbsDown className="w-4 h-4 mr-1.5" /> {t('poor')}
                  </Button>
                  <Button variant={feedbackType === 'text' ? 'default' : 'outline'} size="sm" onClick={() => setFeedbackType('text')}>
                    {t('otherFeedback')}
                  </Button>
                </div>
                <Textarea 
                  placeholder={t('feedbackPlaceholder')}
                  value={feedbackContent} 
                  onChange={e => setFeedbackContent(e.target.value)}
                  className="resize-none h-24"
                />
                {feedbackError && <p role="alert" className="text-sm text-rose-700">{feedbackError}</p>}
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="ghost" onClick={() => setIsFeedbackOpen(false)}>{t('cancel')}</Button>
                  <Button onClick={handleFeedbackSubmit} disabled={isSubmittingFeedback || (feedbackType === 'text' && !feedbackContent.trim())} className="bg-stone-900 text-white hover:bg-stone-800">
                    {isSubmittingFeedback ? <Loader2 className="w-4 h-4 animate-spin" /> : t('submitFeedback')}
                  </Button>
                </div>
              </>
            ) : (
              <div className="py-8 text-center text-emerald-600 flex flex-col items-center gap-2">
                <Check className="w-8 h-8" />
                <p>{t('thanks')}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>

    {/* Draft version conflict dialog — shown instead of window.confirm */}
    {conflictDialog && (
      <DraftConflictDialog
        local={conflictDialog.local}
        server={conflictDialog.server}
        onKeepLocal={() => void handleKeepLocal()}
        onUseCloud={handleUseCloud}
        isSaving={conflictSaving}
      />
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
                setDraft(current => current ? { ...current, sequence: seqConflict.latest + 1, localDirty: true } : current)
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
  </>
  )
}
