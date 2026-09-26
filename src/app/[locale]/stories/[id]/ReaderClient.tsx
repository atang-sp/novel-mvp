'use client'

import { useCompletion } from '@ai-sdk/react'
import { useState, useEffect, useRef, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { saveSegment, submitFeedback, saveDraftToCloud, deleteCloudDraft, replaceSavedSegment, retryMemoryUpdate, getCommittedChapter, getStoryShareStatus } from './actions'
import ReactMarkdown from 'react-markdown'
import { BookOpen, ChevronLeft, ChevronRight, Loader2, Square, RotateCcw, Check, Copy, Share2, Download, Dices, Sparkles, MessageSquare, ThumbsUp, ThumbsDown, Flame } from 'lucide-react'
import ProgressStatus from '@/components/ProgressStatus'
import { chapterLengths, type ChapterLength } from '@/lib/chapter-lengths'
import StoryExportModal from '@/components/StoryExportModal'
import StoryShareModal from '@/components/StoryShareModal'
import GachaPanel from './GachaPanel'
import LorebookPanel from './LorebookPanel'
import DraftConflictDialog from './DraftConflictDialog'
import CriticPanel from './CriticPanel'
import type { EvalResult } from '@/lib/eval-judge'
import type { CloudDraft } from './actions'
import { filterProse } from '@/lib/prose-filter'
import { findUniqueSelectedSpan, replaceSourceSpan, type SourceSpan } from '@/lib/selection-rewrite'
import { applyCloudSave, canFastForwardDraft, cloudAsDraft, reconcileStoredDraft, sameDraftContent } from '@/lib/draft-sync'
import { notifyCredits, watchBatchCredits } from '@/lib/credits-client'

interface Segment {
  id: string
  content: string
  sequence: number
  title?: string
}
type Draft = { id: string; content: string; prompt: string; sequence: number; cloudRevision: number; deviceId: string; localDirty: boolean }
type GachaReservation = { batchId: string; requests: Record<'psychology' | 'action' | 'plot', string> }
type RewriteMode = 'pressure' | 'sensory' | 'show'
type EditSelection = { text: string; source: string; span: SourceSpan | null; segmentId: string | null; draftId: string | null; x: number; y: number }
const multiStageMarker = /^MULTI_STAGE:([123]):(\d+)$/
const stageLabels = ['正在生成第一阶段：日常铺垫', '正在生成第二阶段：心理对峙', '正在生成第三阶段：清算落地']
const incompleteReview = (): EvalResult => ({ base_score: 100, evaluations: [], final_score: 0, feedback: '未完成评审，请重试。', needsRevision: true, reviewStatus: 'incomplete' })

export default function ReaderClient({ storyId, title, initialSegments, initialCloudDraft, premise, initAutoStart, initMultiStage, initialChapter, initialIsPublic = false, initialMemoryUpdate = null }: {
  storyId: string
  title: string
  initialSegments: Segment[]
  initialCloudDraft?: { id: string; content: string; prompt: string; sequence: number; revision: number; device_id: string } | null
  premise: string
  initAutoStart?: boolean
  initMultiStage?: boolean
  initialChapter?: number
  initialIsPublic?: boolean
  initialMemoryUpdate?: { sequence: number; status: 'pending' | 'failed'; failedSequence?: number } | null
}) {
  const [segments, setSegments] = useState<Segment[]>(initialSegments)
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
  const [rewritePreview, setRewritePreview] = useState<{ selection: EditSelection; replacement: string } | null>(null)
  const [rewriteBusy, setRewriteBusy] = useState(false)
  const [rewriteError, setRewriteError] = useState('')
  const [rewriteStatus, setRewriteStatus] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveRequiresReview, setSaveRequiresReview] = useState(false)
  const [notice, setNotice] = useState('')
  const [memoryUpdate, setMemoryUpdate] = useState<{ sequence: number; status: 'pending' | 'complete' | 'failed'; failedSequence?: number } | null>(initialMemoryUpdate)
  const [copied, setCopied] = useState(false)
  const [isShareOpen, setIsShareOpen] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [isLorebookOpen, setIsLorebookOpen] = useState(false)
  const [isPublic, setIsPublic] = useState(initialIsPublic)
  const [theme, setTheme] = useState<'paper' | 'eye' | 'night'>('paper')
  const [fontSize, setFontSize] = useState<'sm' | 'base' | 'lg'>('base')
  const [gachaMode, setGachaMode] = useState(false)
  const [gachaPrompt, setGachaPrompt] = useState('')
  const [gachaReservation, setGachaReservation] = useState<GachaReservation | null>(null)
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false)
  const [feedbackType, setFeedbackType] = useState<'thumbs_up' | 'thumbs_down' | 'text'>('text')
  const [feedbackContent, setFeedbackContent] = useState('')
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false)
  const [feedbackSuccess, setFeedbackSuccess] = useState(false)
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
  const [isEvaluating, setIsEvaluating] = useState(false)
  const [isRefining, setIsRefining] = useState(false)
  const [isCriticOpen, setIsCriticOpen] = useState(false)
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
        const status = await getStoryShareStatus(storyId)
        if (active) setIsPublic(status.isPublic)
      } catch { /* Keep the last confirmed state; the modal shows a read error before offering a link. */ }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    window.addEventListener('focus', refresh)
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [storyId])
  useEffect(() => {
    if (restored.current) return
    restored.current = true

    try {
      deviceId.current = localStorage.getItem(deviceKey) || crypto.randomUUID()
      localStorage.setItem(deviceKey, deviceId.current)
      const raw = localStorage.getItem(storageKey)
      const local = raw ? JSON.parse(raw) as Partial<Draft> : null
      const validLocal = local && typeof local.id === 'string' && /^[0-9a-f-]{36}$/i.test(local.id)
        && typeof local.content === 'string' && typeof local.prompt === 'string' && Number.isInteger(local.sequence) && Number(local.sequence) > 0
      const cloud = initialCloudDraft || null
      if (validLocal && !initialSegments.some(segment => segment.id === local.id)) {
        const normalizedLocal: Draft = { id: local.id!, content: local.content!, prompt: local.prompt!, sequence: Number(local.sequence), cloudRevision: Number(local.cloudRevision || 0), deviceId: String(local.deviceId || deviceId.current), localDirty: local.localDirty !== false }
        const restoredDraft = reconcileStoredDraft(normalizedLocal, cloud)
        if (cloud && restoredDraft.conflict) {
          setConflictDialog({
            local: { content: normalizedLocal.content, sequence: normalizedLocal.sequence, deviceId: normalizedLocal.deviceId },
            server: cloud,
            pendingLocal: { ...normalizedLocal, cloudRevision: cloud.revision },
          })
        }
        setDraft(restoredDraft.draft)
        setSelectedId(null)
      } else if (cloud && !initialSegments.some(segment => segment.id === cloud.id)) {
        setDraft(cloudAsDraft(cloud)); setSelectedId(null)
      }
    } catch { /* Keep server state when local storage is unavailable. */ }
    setDraftReady(true)
  }, [storageKey, initialSegments, setCompletion, initialCloudDraft, storyId])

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
      if (liveDraft.current?.localDirty && !conflictDialog && !discardingDraft.current && !cloudSyncInFlight.current) {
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
          } else setNotice('草稿自动暂存失败，请稍后重试；当前正文仍可编辑。')
        }).catch(() => setNotice('草稿自动暂存失败，请稍后重试；当前正文仍可编辑。'))
          .finally(() => { cloudSyncInFlight.current = null })
      }
    }, 3000)

    window.addEventListener('pagehide', checkpoint)
    return () => { 
      window.clearTimeout(timer)
      window.clearTimeout(cloudTimer)
      window.removeEventListener('pagehide', checkpoint)
    }
  }, [storageKey, draftReady, draft, draftText, storyId, conflictDialog])

  useEffect(() => {
    if (memoryUpdate?.status !== 'pending') return
    const sequence = memoryUpdate.sequence
    let stopped = false
    const check = async () => {
      try {
        const url = new URL('/api/memory', window.location.origin)
        url.searchParams.set('storyId', storyId)
        url.searchParams.set('sequence', String(sequence))
        const response = await fetch(url)
        if (!response.ok) return
        const result = await response.json() as { status?: 'pending' | 'complete' | 'failed'; failedSequence?: number }
        if (!stopped && (result.status === 'complete' || result.status === 'failed')) {
          setMemoryUpdate(current => current?.sequence === sequence ? { sequence, status: result.status as 'complete' | 'failed', failedSequence: result.failedSequence } : current)
        }
      } catch { /* Keep showing pending status until the next check. */ }
    }
    void check()
    const timer = window.setInterval(() => void check(), 5000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [memoryUpdate?.sequence, memoryUpdate?.status, storyId])

  const selectChapter = useCallback((chapter: Segment) => {
    setSelectedId(chapter.id)
    setShowStudioForPast(false)
    const url = new URL(window.location.href)
    url.searchParams.set('chapter', String(chapter.sequence))
    url.searchParams.delete('init')
    window.history.replaceState(null, '', url)
  }, [])

  const fetchSuggestions = useCallback(async (segmentId: string) => {
    setFetchingSuggestions(true)
    try {
      const res = await fetch('/api/suggest-plot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyId, segmentId })
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data) && data.length > 0) setPlotSuggestions(data)
      }
    } catch (err) {
      console.error('Failed to fetch plot suggestions', err)
    } finally {
      setFetchingSuggestions(false)
    }
  }, [storyId])

  const persistDraft = useCallback(async (finished: Draft): Promise<boolean> => {
    if (!finished.content.trim()) return false
    setIsSaving(true)
    setSaveError('')
    let saved: Segment | null = null
    let saveFailure: unknown
    try {
      saved = await saveSegment(storyId, finished.content, finished.prompt, finished.sequence, finished.id)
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
        setSaveError(message === 'CONTINUITY_CONTEXT_PENDING' ? '上一章记忆仍在更新，请稍后重试。' : '章节尚未通过连续性评审，请查看主编质检。')
      } else if (message === 'SAVE_SERVICE_UNAVAILABLE') {
        setSaveRequiresReview(false)
        setSaveError('保存服务尚未就绪，章节未提交。请联系管理员检查数据库迁移和服务配置。')
      } else if (message === 'STORY_NOT_FOUND') {
        setSaveRequiresReview(false)
        setSaveError('小说不存在或当前账号无权保存，章节未提交。')
      } else if (message === 'SAVE_PERMISSION_DENIED' || message === 'Not logged in') {
        setSaveRequiresReview(false)
        setSaveError('登录状态已失效或无权保存，章节未提交。请重新登录后再试。')
      } else if (message === 'Invalid segment') {
        setSaveRequiresReview(false)
        setSaveError('章节内容或长度不符合保存要求，章节未提交。')
      } else if (message === 'SAVE_WRITE_FAILED') {
        setSaveRequiresReview(false)
        setSaveError('数据库拒绝了章节提交，草稿仍在。请刷新后重试；若持续出现，请联系管理员查看保存日志。')
      } else if (message === 'SAVE_UNCONFIRMED') {
        setSaveRequiresReview(false)
        setSaveError('保存请求的结果尚未确认，草稿仍在。请检查网络后重试；重复提交不会创建两章。')
      } else {
        setSaveRequiresReview(false)
        setSaveError('保存未确认，正文已保留。请重试保存，不会重复创建本章。')
      }
      setIsSaving(false)
      return false
    }
    discardingDraft.current = true
    try {
      if (cloudSyncInFlight.current) await cloudSyncInFlight.current
      await deleteCloudDraft(storyId)
    } catch (error) {
      console.error('[chapter.save.draft-cleanup]', error)
    } finally {
      discardingDraft.current = false
    }
    setSegments(previous => previous.some(segment => segment.id === saved.id) ? previous : [...previous, saved])
    selectChapter(saved)
    setDraft(null)
    setEditingDraft(false)
    liveDraft.current = null
    setSaveRequiresReview(false)
    setCompletion('')
    setInstruction('')
    setIsPublic(false)
    setNotice(isPublic ? '新章节保存后分享已暂停，连续性复核完成后可重新开启。' : '')
    setPlotSuggestions([])
    setMemoryUpdate({ sequence: saved.sequence, status: 'pending' })
    try { localStorage.removeItem(storageKey) } catch { /* Chapter is already committed. */ }
    setIsSaving(false)
    void fetchSuggestions(saved.id)
    return true
  }, [storyId, storageKey, selectChapter, setCompletion, fetchSuggestions, isPublic])

  const runEvaluation = useCallback(async (text: string, saved?: { id: string; sequence: number }): Promise<EvalResult | null> => {
    if (text.trim().length < 10) {
      setEvalResult(incompleteReview())
      setEvaluatedContent(text.trim())
      setIsCriticOpen(true)
      return null
    }
    setIsEvaluating(true)
    setEvalResult(null)
    setEvaluatedContent(null)
    setIsCriticOpen(true)
    try {
      const res = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, storyId, sequence: saved?.sequence || draft?.sequence || segments.length + 1, ...(saved ? { replacementSegmentId: saved.id } : {}) }),
      })
      if (res.ok) {
        const data = await res.json() as EvalResult
        setEvalResult(data)
        setEvaluatedContent(text.trim())
        return data
      }
      throw new Error('Evaluation request failed')
    } catch (e) {
      console.error('Failed to evaluate chapter', e)
      setEvalResult(incompleteReview())
      setEvaluatedContent(text.trim())
      return null
    } finally {
      setIsEvaluating(false)
    }
  }, [storyId, draft?.sequence, segments.length])

  const handleRefine = useCallback(async () => {
    if (!draft || isRefining || evalResult?.reviewStatus !== 'complete' || evaluatedContent !== draftText.trim()) return
    const feedback = evalResult
      ? evalResult.feedback + '\n' + evalResult.evaluations.filter(e => e.violated).map(e => `[${e.rule}] ${e.detail}`).join('\n')
      : '请修复逻辑与动作硬伤，提升心理描写细腻度。'
    const firstIssue = evalResult?.continuityIssues?.find(issue => issue.blocking)
    setIsRefining(true)
    try {
      const res = await fetch('/api/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originalText: draft.content, feedback, issueCode: firstIssue?.code, evidence: firstIssue?.evidence }),
      })
      if (!res.ok) throw new Error('Refine request failed')
      const fix = await res.json() as { old: string; replacement: string }
      if (draft.content.split(fix.old).length !== 2) throw new Error('Refine target is no longer unique')
      const refined = draft.content.replace(fix.old, fix.replacement)
      if (refined.trim()) {
        const filteredContent = filterProse(refined, 'zh').filtered
        setDraft(prev => prev ? { ...prev, content: filteredContent, localDirty: true } : null)
        void runEvaluation(filteredContent)
      }
    } catch (e) {
      console.error('Failed to refine draft', e)
    } finally {
      setIsRefining(false)
    }
  }, [draft, draftText, evalResult, evaluatedContent, isRefining, runEvaluation])

  const handleAcceptAndSave = useCallback(async () => {
    if (!draft || isEvaluating || isSaving) return
    const current = { ...draft, content: draftText }
    const review = !saveRequiresReview && evaluatedContent === draftText.trim() && evalResult?.reviewStatus === 'complete' ? evalResult : await runEvaluation(draftText)
    if (review?.reviewStatus !== 'complete' || review.needsRevision) return
    if (await persistDraft(current)) {
      setEvalResult(null)
      setEvaluatedContent(null)
    }
  }, [draft, draftText, evalResult, evaluatedContent, isEvaluating, isSaving, persistDraft, runEvaluation, saveRequiresReview])

  const handleGenerate = useCallback(async (resume = false, customInstruction?: string) => {
    if (generating.current || isSaving || saveError || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed' || (draft && !resume)) return
    generating.current = true
    paused.current = false
    setIsGenerating(true)
    setMemoryUpdate(null)
    setNotice('')
    setSelectedId(null)
    setCopied(false)
    const sequence = draft?.sequence || (segments.length ? Math.max(...segments.map(segment => segment.sequence)) + 1 : 1)
    const prompt = draft?.prompt || (customInstruction || instruction || '继续推进剧情，刻画人物的动作、对话和心理。')
    const requestDraft: Draft = { id: draft?.id || crypto.randomUUID(), sequence, prompt, content: resume ? draftText : '', cloudRevision: draft?.cloudRevision || 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true }
    setDraft(requestDraft)
    setCompletion('')
    notifyCredits('reserved')
    try {
      const result = await complete('', { body: { requestId: crypto.randomUUID(), storyId, instruction: prompt, length, sequence, continuation: resume ? draftText : undefined } })
      if (typeof result === 'string' && result.trim()) {
        const rawContent = requestDraft.content + result;
        const filteredContent = filterProse(rawContent, 'zh').filtered;
        const finished = { ...requestDraft, content: filteredContent }
        setDraft(previous => ({ ...finished, cloudRevision: previous?.id === finished.id ? previous.cloudRevision : finished.cloudRevision }))
        setCompletion('')
        void runEvaluation(finished.content)
      } else {
        setNotice(paused.current ? '已暂停。正文保留在这里，准备好后可以接着写。'
          : '本次生成未完成。已有内容已保留，可以接着写或重试本章。')
      }
    } finally {
      notifyCredits('settled')
      generating.current = false
      setIsGenerating(false)
    }
  }, [complete, draft, draftText, instruction, isSaving, length, memoryUpdate?.status, runEvaluation, saveError, segments, setCompletion, storyId])

  const handleMultiStage = useCallback(async (resume?: Draft) => {
    if (generating.current || isSaving || saveError) return
    const marker = resume?.prompt.match(multiStageMarker)
    if (resume && !marker) return
    if (segments.length > 0) return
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
    if (offset > workingDraft.content.length) { setNotice('阶段草稿状态无效，请先保存或放弃草稿。'); generating.current = false; setIsGenerating(false); return }
    notifyCredits('reserved')
    try {
      for (; stage <= 3; stage = (stage + 1) as 1 | 2 | 3) {
        if (paused.current) throw new Error('已停止')
        setCurrentStage(stage)
        const controller = new AbortController()
        stageAbort.current = controller
        const response = await fetch('/api/generate/stage', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ requestId: crypto.randomUUID(), storyId, stage,
            context: workingDraft.content.slice(0, offset), partial: workingDraft.content.slice(offset) }),
        })
        if (!response.ok) throw new Error(response.status === 402 ? `额度不足，第 ${stage} 阶段尚未生成；已收到的正文仍在草稿中。` : '阶段请求失败，已收到的正文仍在草稿中。')
        notifyCredits('reserved')
        const reader = response.body?.getReader()
        if (!reader) throw new Error('未能连接创作服务，草稿已保留。')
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
          else if (event.type === 'error') throw new Error(event.message || '本阶段生成失败，草稿已保留。')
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
        if (!finished) throw new Error('阶段连接中断，已收到的正文保留在草稿中。')
        stageAbort.current = null
        if (stage < 3) {
          workingDraft = { ...workingDraft, content: workingDraft.content + '\n\n', prompt: `MULTI_STAGE:${stage + 1}:${workingDraft.content.length + 2}`, localDirty: true }
          offset = workingDraft.content.length
          setDraft(previous => ({ ...workingDraft, cloudRevision: previous?.id === workingDraft.id ? previous.cloudRevision : workingDraft.cloudRevision }))
        }
      }
      const finishedDraft = { ...workingDraft, content: filterProse(workingDraft.content, 'zh').filtered, prompt: '[Multi-stage auto generation]' }
      setDraft(previous => ({ ...finishedDraft, cloudRevision: previous?.id === finishedDraft.id ? previous.cloudRevision : finishedDraft.cloudRevision, localDirty: true }))
      await runEvaluation(finishedDraft.content)
    } catch (cause) {
      stageAbort.current?.abort()
      setNotice(paused.current ? '已停止。正文保留在草稿中，可继续当前阶段。'
        : cause instanceof Error ? cause.message : '生成中断，正文已保留在草稿中。')
    } finally {
      notifyCredits('settled')
      stageAbort.current = null
      setCurrentStage(null)
      generating.current = false
      setIsGenerating(false)
    }
  }, [isSaving, runEvaluation, saveError, segments.length, setCompletion, storyId])

  const handleFetchSuggestions = useCallback(() => {
    if (fetchingSuggestions || segments.length === 0) return
    void fetchSuggestions(segments.at(-1)!.id)
  }, [segments, fetchSuggestions, fetchingSuggestions])

  // "保留本地" handler: do explicit CAS save using server revision so we overwrite cloud with local
  const handleKeepLocal = useCallback(async () => {
    if (!conflictDialog) return
    setConflictSaving(true)
    try {
      const latest = liveDraft.current
      const draftToSave = { ...(latest?.id === conflictDialog.pendingLocal.id ? latest : conflictDialog.pendingLocal), cloudRevision: conflictDialog.server.revision }
      const result = await saveDraftToCloud(storyId, draftToSave)
      if (result.success) {
        setDraft(current => applyCloudSave(current, draftToSave, result.revision, liveDraft.current))
        setConflictDialog(null)
      } else if (result.conflict && result.serverDraft) {
        // CAS failed again — refresh dialog with latest server state
        setConflictDialog({
          local: { content: draftToSave.content, sequence: draftToSave.sequence, deviceId: draftToSave.deviceId },
          server: result.serverDraft as CloudDraft,
          pendingLocal: { ...draftToSave, cloudRevision: result.serverDraft.revision },
        })
      } else {
        // Network/server error — keep local draft, dismiss dialog, show notice
        setDraft(conflictDialog.pendingLocal)
        setConflictDialog(null)
        setNotice('草稿自动暂存失败，请稍后重试；当前正文仍可编辑。')
      }
    } catch {
      setDraft(conflictDialog.pendingLocal)
      setConflictDialog(null)
      setNotice('草稿自动暂存失败，请稍后重试；当前正文仍可编辑。')
    } finally {
      setConflictSaving(false)
    }
  }, [conflictDialog, storyId])

  // "使用云端" handler: switch draft to cloud version; local draft will be overwritten on next sync
  const handleUseCloud = useCallback(() => {
    if (!conflictDialog) return
    const cloud = conflictDialog.server
    setDraft(cloudAsDraft(cloud))
    setConflictDialog(null)
  }, [conflictDialog])

  const handleGachaMode = useCallback(async () => {
    if (generating.current || isSaving || saveError || draft || memoryUpdate?.status === 'pending' || memoryUpdate?.status === 'failed') return
    const requestPrompt = instruction || '继续推进剧情，刻画人物的动作、对话和心理。'
    try {
      const response = await fetch('/api/gacha/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storyId }) })
      if (!response.ok) { setNotice(response.status === 402 ? '额度不足，抽卡需要 3 点额度。' : '抽卡预留失败，请稍后重试。'); return }
      const reservation = await response.json() as GachaReservation
      notifyCredits('reserved')
      setGachaPrompt(requestPrompt); setGachaReservation(reservation); setGachaMode(true)
    } catch { setNotice('抽卡预留失败，请稍后重试。') }
  }, [draft, instruction, isSaving, memoryUpdate?.status, saveError, storyId])

  const acceptGachaResult = useCallback(async (content: string) => {
    if (!content.trim()) return
    if (gachaReservation) watchBatchCredits(gachaReservation.batchId)
    setGachaMode(false)
    setGachaReservation(null)
    const sequence = segments.length ? Math.max(...segments.map(segment => segment.sequence)) + 1 : 1
    const filteredContent = filterProse(content, 'zh').filtered;
    const newDraft: Draft = { id: crypto.randomUUID(), sequence, prompt: gachaPrompt, content: filteredContent, cloudRevision: 0, deviceId: deviceId.current || crypto.randomUUID(), localDirty: true }
    setCompletion('')
    setDraft(newDraft)
    await runEvaluation(newDraft.content)
  }, [gachaPrompt, gachaReservation, runEvaluation, segments, setCompletion])

  const handleFeedbackSubmit = async () => {
    if (!feedbackContent.trim() && feedbackType === 'text') return
    setIsSubmittingFeedback(true)
    try {
      await submitFeedback(storyId, feedbackType, feedbackContent)
      setFeedbackSuccess(true)
      setTimeout(() => {
        setIsFeedbackOpen(false)
        setFeedbackSuccess(false)
        setFeedbackContent('')
      }, 2000)
    } catch (e) {
      console.error(e)
    } finally {
      setIsSubmittingFeedback(false)
    }
  }

  useEffect(() => {
    if (draftReady && !draft && (initAutoStart || initMultiStage) && segments.length === 0 && !autoStarted.current) {
      autoStarted.current = true
      void handleMultiStage()
    }
  }, [draftReady, draft, initAutoStart, initMultiStage, segments.length, handleGenerate, handleMultiStage])

  const busy = isGenerating || isLoading || isSaving
  const nextSequence = segments.length ? Math.max(...segments.map(segment => segment.sequence)) + 1 : 1
  const selectedIndex = segments.findIndex(segment => segment.id === selectedId)
  const selectedChapter = segments[selectedIndex]
  const isLatestChapter = !selectedChapter || selectedIndex === segments.length - 1
  const visibleText = selectedChapter?.content || draftText
  const currentEvalResult = evaluatedContent === visibleText.trim() ? evalResult : null
  const statusLabel = isSaving ? '正在保存本章…' : currentStage ? `${stageLabels[currentStage - 1]}（${currentStage}/3）` : draftText ? '正文正在逐段送达' : '正在等待第一段正文…'

  useEffect(() => {
    setEditSelection(null)
    setRewritePreview(null)
    setRewriteError('')
  }, [selectedId, draft?.id])

  const captureSelection = useCallback(() => {
    if (busy || rewriteBusy || rewritePreview) return
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!proseRef.current?.contains(range.commonAncestorContainer)) return
    const text = selection.toString().trim()
    if (text.length < 2) return
    if (text.length > 2000) { setRewriteError('一次最多选中 2000 字。'); return }
    const rect = range.getBoundingClientRect()
    const span = findUniqueSelectedSpan(visibleText, text)
    setEditSelection({
      text, source: visibleText, span,
      segmentId: selectedChapter?.id || null, draftId: selectedChapter ? null : draft?.id || null,
      x: Math.min(Math.max(rect.left + rect.width / 2, 170), window.innerWidth - 170),
      y: Math.max(8, rect.top - 48),
    })
    setRewriteStatus('')
    setRewriteError(span ? '' : '这段文字无法在原文中唯一定位，请缩小选择范围。')
  }, [busy, rewriteBusy, rewritePreview, visibleText, selectedChapter, draft])

  useEffect(() => {
    document.addEventListener('selectionchange', captureSelection)
    return () => document.removeEventListener('selectionchange', captureSelection)
  }, [captureSelection])

  const startSelectionRewrite = async (mode: RewriteMode) => {
    const selection = editSelection
    if (!selection?.span || rewriteBusy) return
    setRewriteBusy(true)
    setRewritePreview(null)
    setRewriteError('')
    setRewriteStatus('')
    try {
      const response = await fetch('/api/rewrite-selection', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storyId, mode, selectedText: selection.text,
          before: selection.source.slice(Math.max(0, selection.span.start - 300), selection.span.start),
          after: selection.source.slice(selection.span.end, selection.span.end + 300),
        }),
      })
      if (!response.ok) throw new Error(response.status === 429 ? '改写请求太频繁，请稍后再试。' : '局部改写失败，请重试。')
      const result = await response.json() as { replacement?: string }
      if (!result.replacement?.trim()) throw new Error('模型没有返回可用正文，请重试。')
      setRewritePreview({ selection, replacement: result.replacement.trim() })
      setEditSelection(null)
      window.getSelection()?.removeAllRanges()
    } catch (error) {
      setRewriteError(error instanceof Error ? error.message : '局部改写失败，请重试。')
    } finally { setRewriteBusy(false) }
  }

  const applySelectionRewrite = async () => {
    if (!rewritePreview) return
    const { selection, replacement } = rewritePreview
    if (!selection.span) return
    const currentSource = selection.segmentId ? selectedChapter?.content : draftText
    const currentId = selection.segmentId ? selectedChapter?.id : draft?.id
    if (currentSource !== selection.source || currentId !== (selection.segmentId || selection.draftId)) {
      setRewriteError('正文已发生变化，请重新划线。')
      setRewritePreview(null)
      return
    }
    const updated = replaceSourceSpan(selection.source, selection.span, replacement)
    if (!updated.trim() || updated.length > 50000) { setRewriteError('改写后章节长度超出限制。'); return }
    setRewriteBusy(true)
    setRewriteError('')
    try {
      if (selection.segmentId) {
        const reviewResponse = await fetch('/api/evaluate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storyId, sequence: selectedChapter?.sequence, replacementSegmentId: selection.segmentId, text: updated }),
        })
        if (!reviewResponse.ok) throw new Error('改写后的章节未完成评审，请重试。')
        const review = await reviewResponse.json() as EvalResult
        setEvalResult(review)
        setIsCriticOpen(true)
        if (review.reviewStatus !== 'complete' || review.needsRevision) throw new Error('改写后的章节未通过连续性评审，请查看主编质检。')
        const saved = await replaceSavedSegment(storyId, selection.segmentId, selection.source, updated)
        setSegments(previous => previous.map(segment => segment.id === saved.id ? { ...segment, content: saved.content } : segment))
        setEvaluatedContent(saved.content.trim())
        setIsPublic(false)
        setNotice('局部改写已保存；本章及后续章节的记忆正在重新抽取。若故事曾公开，复核完成后需由作者重新开启分享。')
      } else {
        setDraft(previous => previous?.id === selection.draftId ? { ...previous, content: updated, localDirty: true } : previous)
        setCompletion('')
        setEvalResult(null)
        setEvaluatedContent(null)
      }
      setRewritePreview(null)
      setEditSelection(null)
      setRewriteStatus('选中片段已替换。')
    } catch (error) {
      setRewriteError(error instanceof Error ? error.message : '替换失败，原文未改变。')
    } finally { setRewriteBusy(false) }
  }
  const discardDraft = async () => {
    if (draftText && !confirmDiscard) { setConfirmDiscard(true); return }
    setConfirmDiscard(false)
    discardingDraft.current = true
    try {
      if (cloudSyncInFlight.current) await cloudSyncInFlight.current
      await deleteCloudDraft(storyId)
    } catch {
      setNotice('草稿删除失败，正文仍保留；请稍后重试。')
      discardingDraft.current = false
      return
    }
    autoStarted.current = true
    setDraft(null); setCompletion(''); setNotice(''); setSaveError('')
    liveDraft.current = null
    setSelectedId(segments.at(-1)?.id || null)
    try { localStorage.removeItem(storageKey) } catch { /* No stored draft. */ }
    discardingDraft.current = false
  }
  const copyDraft = async () => {
    try { await navigator.clipboard.writeText(draftText); setCopied(true) }
    catch { setNotice('复制失败，请在正文中手动选择并复制。') }
  }

  const retryMemory = async () => {
    if (memoryUpdate?.status !== 'failed') return
    try {
      const result = await retryMemoryUpdate(storyId, memoryUpdate.failedSequence || memoryUpdate.sequence)
      setMemoryUpdate({ sequence: memoryUpdate.sequence, status: result.status })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '记忆更新重试失败，请稍后再试。')
    }
  }

  return (
    <>
    <div className="space-y-5 pb-48 sm:pb-32">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-500">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5"><BookOpen aria-hidden="true" className="h-4 w-4" /> 已保存 {segments.length} 章</span>
          <span className="text-stone-300">·</span>
          <span>{visibleText.length.toLocaleString()} 字符 · {draft && !selectedChapter ? '草稿，尚未正式保存' : '已保存正文'}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 阅读器背景色切换 */}
          <div className="flex items-center gap-1 rounded-lg border border-stone-200 bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setTheme('paper')}
              title="羊皮纸白"
              className={`h-5 w-5 rounded-full bg-[#fffdf9] border ${theme === 'paper' ? 'border-amber-600 ring-1 ring-amber-600' : 'border-stone-300'}`}
            />
            <button
              type="button"
              onClick={() => setTheme('eye')}
              title="柔和护眼绿"
              className={`h-5 w-5 rounded-full bg-[#e8f3e6] border ${theme === 'eye' ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-emerald-200'}`}
            />
            <button
              type="button"
              onClick={() => setTheme('night')}
              title="深邃夜读黑"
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
            variant="outline"
            size="sm"
            onClick={() => setIsLorebookOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700"
          >
            <BookOpen className="h-3.5 w-3.5" /> 设定集
          </Button>
          <Button
            id="critic-toggle-btn"
            variant="outline"
            size="sm"
            onClick={() => {
              setIsCriticOpen(prev => !prev)
              if (!currentEvalResult && visibleText.trim()) {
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
            {currentEvalResult?.reviewStatus === 'incomplete' ? '未完成评审' : currentEvalResult ? `主编打分: ${currentEvalResult.final_score}分` : '主编质检'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsExportOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-900"
          >
            <Download className="h-3.5 w-3.5" /> 导出
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsShareOpen(true)}
            className={`h-8 gap-1.5 text-xs ${isPublic ? 'border-emerald-300 text-emerald-800 bg-emerald-50/50 hover:bg-emerald-100/50' : 'text-stone-700 hover:text-stone-900'}`}
          >
            <Share2 className="h-3.5 w-3.5" /> {isPublic ? '已公开分享' : '分享'}
          </Button>
        </div>
      </div>

      {(segments.length > 0 || draft) && (
        <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white p-3">
          <label htmlFor="chapter-select" className="shrink-0 text-sm font-medium">章节目录</label>
          <select id="chapter-select" value={selectedChapter?.id || ''} disabled={busy}
            onChange={event => { const chapter = segments.find(segment => segment.id === event.target.value); if (chapter) selectChapter(chapter); else setSelectedId(null) }}
            className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50 p-2 text-sm disabled:opacity-60">
            {segments.map(segment => <option key={segment.id} value={segment.id}>第 {segment.sequence} 章 {segment.title ? `- ${segment.title}` : `(${segment.content.slice(0, 15).trim()}…)`}</option>)}
            {draft && <option value="">第 {draft.sequence} 章 · {busy ? '创作中' : '草稿'}</option>}
          </select>
        </div>
      )}

      {busy && <ProgressStatus compact label={statusLabel} activeText={!!draftText && !isSaving}
        hint={isSaving ? '正在保存当前章节。' : draftText ? '收到内容就显示，不必等待整章完成。可以随时停止，稍后接着写。' : '正在连接创作服务。首段到达后会立即显示，可以随时停止等待。'} />}
      {currentStage && <div role="status" className="space-y-1 text-xs text-amber-800">
        <span>已完成 {currentStage - 1}/3 阶段；当前为第 {currentStage} 阶段。</span>
        <div className="h-1.5 overflow-hidden rounded-full bg-amber-100"><div className="h-full bg-amber-600 transition-all" style={{ width: `${((currentStage - 1) / 3) * 100}%` }} /></div>
      </div>}
      {!busy && !draft && memoryUpdate && (
        <div role="status" className={`flex flex-wrap items-center gap-2 text-sm ${memoryUpdate.status === 'complete' ? 'text-emerald-700' : 'text-amber-800'}`}>
          {memoryUpdate.status === 'complete' ? <Check aria-hidden="true" className="h-4 w-4" /> : <Loader2 aria-hidden="true" className={`h-4 w-4 ${memoryUpdate.status === 'pending' ? 'animate-spin' : ''}`} />}
          <span>{memoryUpdate.status === 'complete' ? '本章已保存，可以继续创作。' : memoryUpdate.status === 'failed' ? '本章已保存，但记忆更新失败；完成前暂不能创作下一章。' : '本章已正式保存，记忆库正在更新；完成前暂不能创作下一章。'}</span>
          {memoryUpdate.status === 'failed' && <Button size="sm" variant="outline" onClick={() => void retryMemory()}>重试记忆更新</Button>}
        </div>
      )}
      {!busy && !draft && notice && <p role="alert" className="text-sm text-amber-800">{notice}</p>}

      {!busy && draft && (saveError || notice || error) && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <p role="alert" className="text-sm leading-relaxed text-amber-900">
            {(() => {
              const msg = saveError || (paused.current ? notice : error?.message || notice) || ''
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
            {saveError ? <Button onClick={() => void (saveRequiresReview ? handleAcceptAndSave() : persistDraft({ ...draft, content: draftText }))}>{saveRequiresReview ? '重新质检并保存' : '重试保存'}</Button>
              : <Button onClick={() => void (multiStageMarker.test(draft.prompt) ? handleMultiStage(draft) : handleGenerate(true))}><RotateCcw aria-hidden="true" className="h-4 w-4" />{multiStageMarker.test(draft.prompt) ? '继续当前阶段' : draftText.trim() ? '接着写本章' : '重试本章'}</Button>}
            {!!draftText && <Button variant="outline" onClick={() => void copyDraft()}><Copy aria-hidden="true" className="h-4 w-4" />{copied ? '已复制' : '复制正文'}</Button>}
            {!saveError && !confirmDiscard && <Button variant="ghost" onClick={() => void discardDraft()}>放弃草稿</Button>}
            {!saveError && confirmDiscard && (
              <span className="flex items-center gap-2 text-sm">
                <span className="text-stone-500">确定放弃草稿？</span>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDiscard(false)}>取消</Button>
                <Button variant="destructive" size="sm" onClick={() => void discardDraft()}>确定放弃</Button>
              </span>
            )}
          </div>
        </section>
      )}

      {rewriteStatus && <p role="status" className="text-sm text-emerald-700">{rewriteStatus}</p>}
      {rewriteError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{rewriteError}</p>}
      {rewritePreview && <section aria-label="局部改写预览" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <h3 className="text-sm font-semibold text-amber-950">局部改写预览</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="mb-1 text-xs text-stone-500">原文</p><p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm text-stone-700">{rewritePreview.selection.text}</p></div>
          <div><p className="mb-1 text-xs text-stone-500">建议替换</p><p className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm text-stone-900">{rewritePreview.replacement}</p></div>
        </div>
        <div className="flex gap-2">
          <Button type="button" disabled={rewriteBusy} onClick={() => void applySelectionRewrite()}>{rewriteBusy ? '正在替换…' : '替换选中内容'}</Button>
          <Button type="button" variant="outline" disabled={rewriteBusy} onClick={() => setRewritePreview(null)}>取消</Button>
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
              CHAPTER {selectedChapter?.sequence || draft?.sequence}
            </p>
            <h2 className={`text-xl font-semibold ${theme === 'night' ? 'text-stone-100' : 'text-stone-800'}`}>
              第 {selectedChapter?.sequence || draft?.sequence} 章
            </h2>
          </div>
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
            {!selectedChapter && draft && editingDraft ? <Textarea
              aria-label="编辑未提交章节草稿"
              value={draftText}
              onChange={event => {
                const content = event.target.value
                setCompletion('')
                setDraft(previous => previous ? { ...previous, content, prompt: multiStageMarker.test(previous.prompt) ? '手工编辑草稿' : previous.prompt, localDirty: true } : null)
                setEvalResult(null)
                setEvaluatedContent(null)
                setSaveRequiresReview(true)
                setNotice('草稿已手工修改；保存前必须重新质检。若继续生成，将从修改后的正文续写。')
              }}
              rows={18} maxLength={50000} className="min-h-96 w-full bg-white text-base leading-relaxed text-stone-900"
            /> : <ReactMarkdown>{visibleText}</ReactMarkdown>}
          </div>
          {!selectedChapter && draft && !busy && <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => setEditingDraft(value => !value)}>{editingDraft ? '完成编辑 · 请重新质检' : '直接编辑草稿'}</Button>}
          {editSelection && !rewritePreview && !busy && <div role="toolbar" aria-label="划线微操"
            onMouseDown={event => event.preventDefault()}
            className="fixed z-40 flex max-w-[calc(100vw-16px)] items-center gap-1 rounded-xl border border-amber-200 bg-white p-1.5 shadow-xl"
            style={{ left: editSelection.x, top: editSelection.y, transform: 'translateX(-50%)' }}>
            <button type="button" disabled={!editSelection.span || rewriteBusy} onClick={() => void startSelectionRewrite('pressure')} className="rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-amber-50 disabled:opacity-40">加重压迫</button>
            <button type="button" disabled={!editSelection.span || rewriteBusy} onClick={() => void startSelectionRewrite('sensory')} className="rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-amber-50 disabled:opacity-40">补充感官</button>
            <button type="button" disabled={!editSelection.span || rewriteBusy} onClick={() => void startSelectionRewrite('show')} className="rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-amber-50 disabled:opacity-40">Show Not Tell</button>
            <button type="button" aria-label="关闭划线工具栏" onClick={() => { setEditSelection(null); setRewriteError('') }} className="rounded-lg px-1.5 py-1 text-xs text-stone-500 hover:bg-stone-100">✕</button>
          </div>}
          {!selectedChapter && busy && !draftText && <div className="space-y-4" aria-hidden="true">
            {[100, 92, 97, 78].map(width => <div key={width} className="writing-skeleton h-3 rounded" style={{ width: `${width}%` }} />)}
          </div>}
          {!selectedChapter && isGenerating && !!draftText && <span aria-hidden="true" className="writing-dot mt-3 inline-block h-5 w-1 rounded-full bg-amber-600" />}
          {visibleText && !isGenerating && (
            <div className={`mt-8 pt-4 border-t flex justify-end ${theme === 'night' ? 'border-stone-800' : 'border-stone-200/50'}`}>
              <Button variant="ghost" size="sm" className={theme === 'night' ? 'text-stone-500 hover:text-stone-300' : 'text-stone-400 hover:text-stone-600'} onClick={() => setIsFeedbackOpen(true)}>
                <MessageSquare className="h-4 w-4 mr-1.5" />
                问题反馈
              </Button>
            </div>
          )}
        </article>
      )}

      <CriticPanel
        evalReport={currentEvalResult}
        isEvaluating={isEvaluating}
        isRefining={isRefining}
        isOpen={isCriticOpen}
        onClose={() => setIsCriticOpen(false)}
        onRefine={() => void handleRefine()}
        onReEvaluate={() => void runEvaluation(visibleText, selectedChapter)}
        onAcceptAndSave={draft && !selectedChapter ? () => void handleAcceptAndSave() : undefined}
        isSaving={isSaving}
        theme={theme}
      />

      {selectedChapter && <nav aria-label="章节翻页" className="flex items-center justify-between">
        <Button variant="outline" disabled={busy || selectedIndex <= 0} onClick={() => selectChapter(segments[selectedIndex - 1])}><ChevronLeft aria-hidden="true" className="h-4 w-4" />上一章</Button>
        <span className="text-sm text-stone-500">{selectedIndex + 1} / {segments.length}</span>
        <Button variant="outline" disabled={busy || selectedIndex >= segments.length - 1} onClick={() => selectChapter(segments[selectedIndex + 1])}>下一章<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>
      </nav>}
      {draftReady && !segments.length && !draft && !busy && <div className="rounded-2xl border border-dashed border-stone-300 p-12 text-center text-stone-500">故事从第一段开始。选择篇幅，点击下方按钮开始创作。</div>}

      {/* 历史章节阅读提示 */}
      {!isLatestChapter && !draft && !showStudioForPast && (
        <div className={`mt-6 rounded-2xl border p-5 text-center transition-colors ${
          theme === 'night'
            ? 'bg-[#181615] border-stone-800 text-stone-300'
            : theme === 'eye'
            ? 'bg-[#f4f8f3] border-emerald-200/70 text-stone-700'
            : 'bg-stone-50 border-stone-200 text-stone-600'
        }`}>
          <p className="text-sm mb-3">当前正在阅读历史章节（第 {selectedChapter?.sequence} 章，全书共 {segments.length} 章）</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => selectChapter(segments[segments.length - 1])}
              className="gap-1"
            >
              前往最新章节（第 {segments[segments.length - 1].sequence} 章）
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowStudioForPast(true)}
              className="text-xs text-stone-400 hover:text-stone-600"
            >
              直接在此构思下一章
            </Button>
          </div>
        </div>
      )}

      {/* 沉浸式文末创作区 (Inline Studio Section) */}
      {(isLatestChapter || draft || showStudioForPast || !segments.length) && (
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
                {draft ? '当前章节' : '下一章的走向（可选）'}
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
                  记忆库与设定
                </button>
                <label className={`flex items-center gap-2 text-xs ${theme === 'night' ? 'text-stone-400' : 'text-stone-500'}`}>篇幅
                  <select
                    aria-label="章节篇幅"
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
                <span className="text-[10px] uppercase text-stone-400 font-semibold tracking-wider self-center mr-1">灵感提示</span>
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
                placeholder={fetchingSuggestions ? '正在构思剧情灵感...' : '例如：两人终于谈起那次误会，多写对话…'}
                disabled={busy || !!draft}
                className={`min-w-0 flex-1 resize-none text-sm ${
                  theme === 'night'
                    ? 'bg-stone-900 border-stone-700 text-stone-200 placeholder:text-stone-500 focus:bg-stone-950'
                    : 'bg-stone-50 border-stone-200 text-stone-900 focus:bg-white'
                }`}
              />
              {isGenerating || isLoading ? <Button variant="outline" onClick={() => { paused.current = true; stageAbort.current?.abort(); stop() }} className="mb-0.5 h-10"><Square aria-hidden="true" className="h-3 w-3" />停止</Button>
                : (
                  <div className="flex flex-col gap-2">
                    <Button
                      onClick={() => draft ? (saveError ? saveRequiresReview ? void handleAcceptAndSave() : void persistDraft({ ...draft, content: draftText }) : multiStageMarker.test(draft.prompt) ? void handleMultiStage(draft) : void handleGenerate(true)) : !segments.length ? void handleMultiStage() : void handleGenerate()}
                      disabled={isSaving || !draftReady || (!draft && memoryUpdate?.status !== undefined && memoryUpdate.status !== 'complete')}
                      className={`mb-0.5 h-10 text-white shadow-xs ${
                        theme === 'night' ? 'bg-amber-600 hover:bg-amber-500' : 'bg-stone-900 hover:bg-stone-800'
                      }`}
                    >
                      {isSaving && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
                      {isSaving ? '保存中…' : saveError ? saveRequiresReview ? '重新质检并保存' : '重试保存' : draft ? (multiStageMarker.test(draft.prompt) ? '继续当前阶段' : draftText.trim() ? '接着写本章' : '重试本章') : memoryUpdate?.status === 'pending' ? '记忆更新中…' : memoryUpdate?.status === 'failed' ? '记忆更新失败' : !segments.length ? '开始第一章（三阶段）' : `创作第 ${nextSequence} 章`}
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
                            主编质检 {currentEvalResult ? `(${currentEvalResult.final_score}分)` : ''}
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => void handleAcceptAndSave()}
                            disabled={isEvaluating || isSaving}
                            className="flex-1 h-8 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
                          >
                            {isEvaluating || isSaving ? (
                              <>
                                <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                                {isEvaluating ? '质检中…' : '保存中…'}
                              </>
                            ) : (
                              '质检并保存章节'
                            )}
                          </Button>
                        </div>
                      </div>
                    )}
                    {!draft && !saveError && (
                      <div className="flex gap-2">
                        <Button onClick={handleFetchSuggestions} variant="outline" size="sm" disabled={fetchingSuggestions || !draftReady} className="flex-1 h-8 text-xs border-blue-200 bg-blue-50/50 hover:bg-blue-100/50 text-blue-700 px-2">
                          {fetchingSuggestions ? <Loader2 aria-hidden="true" className="h-3 w-3 mr-1 animate-spin" /> : <Sparkles aria-hidden="true" className="h-3 w-3 mr-1" />}
                          {fetchingSuggestions ? '构思中...' : '剧情走向'}
                        </Button>
                        <Button onClick={handleGachaMode} variant="outline" size="sm" disabled={isSaving || !draftReady} className="flex-1 h-8 text-xs border-amber-200 bg-amber-50/50 hover:bg-amber-100/50 text-amber-700 px-2">
                          <Dices aria-hidden="true" className="h-3 w-3 mr-1" />
                          抽卡(消耗3点)
                        </Button>
                      </div>
                    )}
                  </div>
                )
              }
            </div>
            <p className={`text-[11px] text-center ${theme === 'night' ? 'text-stone-500' : 'text-stone-400'}`}>
              短章更快进入正文 · 内容逐段流式显示 · 完成后可质检并保存
            </p>
          </div>
        </div>
      )}

      <StoryExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        title={title}
        premise={premise}
        segments={segments}
        currentChapter={selectedChapter}
      />

      {isShareOpen && <StoryShareModal
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
        storyId={storyId}
        isPublic={isPublic}
        onStatusChange={setIsPublic}
      />}

      {isLorebookOpen && <LorebookPanel storyId={storyId} onClose={() => setIsLorebookOpen(false)} />}

      {gachaMode && gachaReservation && (
        <GachaPanel
          storyId={storyId}
          length={length}
          sequence={segments.length ? Math.max(...segments.map(s => s.sequence)) + 1 : 1}
          requestPrompt={gachaPrompt}
          batchId={gachaReservation.batchId}
          requestIds={gachaReservation.requests}
          onSelect={acceptGachaResult}
          onCancel={() => {
            watchBatchCredits(gachaReservation.batchId)
            void fetch(`/api/gacha/${gachaReservation.batchId}/cancel`, { method: 'POST' }).then(response => {
              if (!response.ok) setNotice('部分抽卡退款正在后台补偿，请稍后查看余额。')
            }).catch(() => setNotice('抽卡取消请求未确认；未结算请求会由后台补偿。'))
            setGachaMode(false); setGachaReservation(null)
          }}
        />
      )}

      {isFeedbackOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-stone-800">反馈生成质量</h3>
              <a 
                href="https://atang-sp.run.place" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="text-xs text-amber-700 hover:text-amber-900 hover:underline"
              >
                窈歌家园论坛 ↗
              </a>
            </div>
            {!feedbackSuccess ? (
              <>
                <div className="flex gap-2">
                  <Button variant={feedbackType === 'thumbs_up' ? 'default' : 'outline'} size="sm" className={feedbackType === 'thumbs_up' ? 'bg-amber-600 hover:bg-amber-700' : ''} onClick={() => setFeedbackType('thumbs_up')}>
                    <ThumbsUp className="w-4 h-4 mr-1.5" /> 很好
                  </Button>
                  <Button variant={feedbackType === 'thumbs_down' ? 'default' : 'outline'} size="sm" className={feedbackType === 'thumbs_down' ? 'bg-stone-800 hover:bg-stone-900' : ''} onClick={() => setFeedbackType('thumbs_down')}>
                    <ThumbsDown className="w-4 h-4 mr-1.5" /> 较差
                  </Button>
                  <Button variant={feedbackType === 'text' ? 'default' : 'outline'} size="sm" onClick={() => setFeedbackType('text')}>
                    其他意见
                  </Button>
                </div>
                <Textarea 
                  placeholder="具体说说？例如：太水、偏离人设、重复..." 
                  value={feedbackContent} 
                  onChange={e => setFeedbackContent(e.target.value)}
                  className="resize-none h-24"
                />
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="ghost" onClick={() => setIsFeedbackOpen(false)}>取消</Button>
                  <Button onClick={handleFeedbackSubmit} disabled={isSubmittingFeedback || (feedbackType === 'text' && !feedbackContent.trim())} className="bg-stone-900 text-white hover:bg-stone-800">
                    {isSubmittingFeedback ? <Loader2 className="w-4 h-4 animate-spin" /> : '提交反馈'}
                  </Button>
                </div>
              </>
            ) : (
              <div className="py-8 text-center text-emerald-600 flex flex-col items-center gap-2">
                <Check className="w-8 h-8" />
                <p>感谢您的反馈！</p>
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
          <h2 className="text-lg font-bold text-stone-800">章节序号冲突</h2>
          <p className="text-sm text-stone-600">
            第 {seqConflict.draft.sequence} 章已经保存。当前草稿正文仍保留。
          </p>
          <p className="text-sm text-stone-500">
            请选择：把当前草稿改为第 {seqConflict.latest + 1} 章再保存，或先检查最新章节再决定。
          </p>
          <div className="flex gap-3 pt-1">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => {
                setSaveError('章节序号冲突，正文已保留；请检查最新章节后再保存。')
                setSeqConflict(null)
              }}
            >
              稍后决定
            </Button>
            <Button
              className="flex-1 bg-stone-900 text-white hover:bg-stone-800"
              onClick={() => {
                setDraft(current => current ? { ...current, sequence: seqConflict.latest + 1, localDirty: true } : current)
                setSaveError(`章节序号冲突，已改为第 ${seqConflict.latest + 1} 章。请点击"重试保存"确认。`)
                setSeqConflict(null)
              }}
            >
              改为第 {seqConflict.latest + 1} 章
            </Button>
          </div>
        </div>
      </div>
    )}
  </>
  )
}
