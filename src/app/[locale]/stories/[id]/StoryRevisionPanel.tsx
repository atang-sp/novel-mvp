'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { requestRevision } from '@/lib/request-revision'
import { readApiError } from '@/lib/client-error-report'
import ChapterRevisionDiff from './ChapterRevisionDiff'
import { tryReplaceSavedSegment } from './actions'
import type { Segment } from './reader-types'
import { requestChapterReview } from './reader-utils'

type ScanFinding = {
  sequence: number
  segmentId: string
  title: string | null
  affected: boolean
  severity?: 'minor' | 'moderate' | 'major'
  detail?: string
  quotes?: string[]
}

type RevisionItem = ScanFinding & {
  selected: boolean
  progress?: string
  revisionStatus: 'pending' | 'revising' | 'revised' | 'failed' | 'skipped' | 'adopted'
  originalContent?: string
  revisedContent?: string
  revisionId?: string
  revisionFailure?: { code: string; requestId?: string }
  adoptionError?: string
}

type Phase = 'input' | 'scan' | 'review' | 'execute' | 'adopt'

export default function StoryRevisionPanel({ storyId, open, onOpenChange, onAdopted }: {
  storyId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdopted: (saved: Segment) => void
}) {
  const t = useTranslations('StoryRevision')
  const tReader = useTranslations('Reader')
  const locale = useLocale()

  const [phase, setPhase] = useState<Phase>('input')
  const [directive, setDirective] = useState('')
  const [scanProgress, setScanProgress] = useState({ scanned: 0, total: 0 })
  const [scanError, setScanError] = useState('')
  const [items, setItems] = useState<RevisionItem[]>([])
  const [revisionDone, setRevisionDone] = useState(0)
  const [paused, setPaused] = useState(false)
  const [expandedChapter, setExpandedChapter] = useState<number | null>(null)
  const [adopting, setAdopting] = useState(false)
  const [suggestLoading, setSuggestLoading] = useState(false)
  const [suggestion, setSuggestion] = useState<{ text: string; quotes: { sequence: number; text: string }[] } | null>(null)
  const [suggestError, setSuggestError] = useState('')

  const storageKey = 'novel-story-revisions:' + storyId
  const [storageError, setStorageError] = useState(false)
  const restoredKey = useRef('')
  useEffect(() => {
    if (!open || restoredKey.current === storageKey) return
    restoredKey.current = storageKey
    try {
      const previous = JSON.parse(localStorage.getItem(storageKey) || 'null')
      if (previous && Array.isArray(previous.items) && typeof previous.directive === 'string') {
        setDirective(previous.directive)
        setItems(previous.items.map((item: RevisionItem) => item.revisionStatus === 'revising' ? { ...item, revisionStatus: 'pending' } : item))
        setPhase('adopt')
      }
    } catch { setStorageError(true) }
  }, [open, storageKey])
  useEffect(() => {
    if (restoredKey.current !== storageKey || !items.length || (phase !== 'execute' && phase !== 'adopt')) return
    try { localStorage.setItem(storageKey, JSON.stringify({ directive, items })) }
    catch { setStorageError(true) }
  }, [items, storageKey, directive, phase])

  const abortRef = useRef<AbortController | null>(null)
  const suggestAbortRef = useRef<AbortController | null>(null)
  const pausedRef = useRef(false)
  pausedRef.current = paused

  const resetState = useCallback(() => {
    try { localStorage.removeItem(storageKey) } catch { setStorageError(true) }
    setPhase('input')
    setScanProgress({ scanned: 0, total: 0 })
    setScanError('')
    setItems([])
    setRevisionDone(0)
    setPaused(false)
    setExpandedChapter(null)
    setAdopting(false)
    setSuggestLoading(false)
    setSuggestion(null)
    setSuggestError('')
    abortRef.current?.abort()
    abortRef.current = null
    suggestAbortRef.current?.abort()
    suggestAbortRef.current = null
  }, [storageKey])

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      suggestAbortRef.current?.abort()
    }
  }, [open])

  const requestSuggestion = useCallback(async () => {
    setSuggestError('')
    setSuggestion(null)
    setSuggestLoading(true)
    const controller = new AbortController()
    suggestAbortRef.current = controller
    try {
      const response = await fetch('/api/story-revision/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyId, locale }),
        signal: controller.signal,
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        if (response.status === 429) {
          setSuggestError(t('rateLimited'))
        } else if (body?.error === 'CONTENT_TOO_LONG') {
          setSuggestError(t('contentTooLong'))
        } else {
          setSuggestError(t('suggestFailed'))
        }
        console.error('[story-revision.suggest]', response.status, body)
        return
      }
      const data = await response.json()
      if (data.noSuggestion) {
        setSuggestError(t('noSuggestion'))
        return
      }
      if (!data.suggestion) {
        setSuggestError(t('suggestFailed'))
        return
      }
      setSuggestion({ text: data.suggestion, quotes: data.quotes || [] })
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
      setSuggestError(t('suggestFailed'))
    } finally {
      if (suggestAbortRef.current === controller) setSuggestLoading(false)
    }
  }, [storyId, locale, t])

  const startScan = useCallback(async () => {
    if (!directive.trim()) return
    setScanError('')
    setScanProgress({ scanned: 0, total: 0 })
    setPhase('scan')

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const response = await fetch('/api/story-revision/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyId, directive: directive.trim(), locale }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const body = await response.json().catch(() => null)
        if (response.status === 429) {
          setScanError(t('rateLimited'))
        } else {
          setScanError(t('scanFailed'))
        }
        setPhase('input')
        console.error('[story-revision.scan]', response.status, body)
        return
      }

      const reader = response.body?.getReader()
      if (!reader) { setScanError(t('scanFailed')); setPhase('input'); return }

      const decoder = new TextDecoder()
      let buffer = ''
      const collected: ScanFinding[] = []

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const event = JSON.parse(line)
            if (event.type === 'finding') {
              collected.push({
                sequence: event.sequence,
                segmentId: event.segmentId,
                title: event.title ?? null,
                affected: event.affected,
                severity: event.severity,
                detail: event.detail,
                quotes: event.quotes,
              })
            } else if (event.type === 'progress') {
              setScanProgress({ scanned: event.scanned, total: event.total })
            } else if (event.type === 'error') {
              setScanError(t('scanFailed'))
            }
          } catch { /* skip malformed line */ }
        }
      }

      if (controller.signal.aborted) return
      const affected = collected.filter(f => f.affected)
      if (!affected.length) {
        setScanError(t('scanEmpty'))
        setPhase('input')
        return
      }

      setItems(collected.map(f => ({
        ...f,
        selected: f.affected,
        revisionStatus: 'pending',
      })))
      setPhase('review')
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
      setScanError(t('scanFailed'))
      setPhase('input')
    } finally {
      if (controller.signal.aborted && abortRef.current === controller) setPhase('input')
    }
  }, [directive, storyId, locale, t])

  const toggleSelect = useCallback((sequence: number) => {
    setItems(prev => prev.map(item =>
      item.sequence === sequence && item.affected
        ? { ...item, selected: !item.selected }
        : item
    ))
  }, [])

  const toggleSelectAll = useCallback((selectAll: boolean) => {
    setItems(prev => prev.map(item =>
      item.affected ? { ...item, selected: selectAll } : item
    ))
  }, [])

  const startRevision = useCallback(async (onlySequence?: number) => {
    const selected = items.filter(item => item.selected && item.affected &&
      (onlySequence === undefined || item.sequence === onlySequence) &&
      ['failed', 'pending'].includes(item.revisionStatus))
    if (!selected.length) return
    setPhase('execute')
    let done = items.filter(item => item.selected && item.affected && item.revisionStatus !== 'pending' && !selected.includes(item)).length
    setRevisionDone(done)
    setPaused(false)
    const controller = new AbortController()
    abortRef.current = controller

    for (const item of selected) {
      if (controller.signal.aborted) break

      while (pausedRef.current && !controller.signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      if (controller.signal.aborted) break

      setItems(prev => prev.map(it =>
        it.sequence === item.sequence ? { ...it, revisionStatus: 'revising', revisionFailure: undefined } : it
      ))

      let requestId: string | undefined
      const timeout = AbortSignal.timeout(180_000)
      const signal = AbortSignal.any([controller.signal, timeout])
      try {
        const chapterResponse = await fetch(
          `/api/stories/${storyId}/chapters?after=${item.sequence - 1}&limit=1`,
          { signal }
        )
        if (!chapterResponse.ok) throw new Error('CHAPTERS_UNAVAILABLE')
        const chapterBody = await chapterResponse.json()
        const chapter = chapterBody.chapters?.[0]
        if (!chapter?.content || chapter.id !== item.segmentId || chapter.sequence !== item.sequence) throw new Error('CHAPTER_NOT_FOUND')

        const scanContext = [
          item.detail || '',
          ...(item.quotes?.map(q => `> ${q}`) ?? []),
        ].filter(Boolean).join('\n')

        const revisionId = crypto.randomUUID()
        const refineResponse = await requestRevision({
          trace: revisionId,
          storyId, sequence: item.sequence, replacementSegmentId: item.segmentId,
          originalText: chapter.content, feedback: '无额外质检建议',
          revisionInstruction: directive.trim(), storyRevisionContext: scanContext, locale,
        }, controller.signal, (step, total, saved) => {
          setItems(prev => prev.map(it => it.sequence === item.sequence
            ? { ...it, progress: tReader('revisionPart', { step, total }) + (saved ? '' : tReader('revisionParkFailed')) } : it))
        })

        const { code, details, requestId: responseId } = await readApiError(refineResponse, 'REFINE_INCOMPLETE')
        requestId = responseId
        controller.signal.throwIfAborted()

        if (!refineResponse.ok || details?.error || details?.errorCode) throw new Error(code)
        const content = typeof details?.content === 'string' ? details.content.trim() : ''
        if (!content) throw new Error('REFINE_INCOMPLETE')
        if (content === chapter.content) throw new Error('NO_CHANGE')

        setItems(prev => prev.map(it =>
          it.sequence === item.sequence
            ? { ...it, revisionStatus: 'revised', originalContent: chapter.content, revisedContent: content, revisionId }
            : it
        ))
      } catch (error) {
        if (abortRef.current !== controller) return
        if (controller.signal.aborted) {
          setItems(prev => prev.map(it => it.sequence === item.sequence ? { ...it, revisionStatus: 'pending' } : it))
          break
        }
        const code = error instanceof Error && error.name === 'TimeoutError' ? 'REFINE_TIMEOUT'
          : error instanceof Error ? error.message : 'REFINE_INCOMPLETE'
        setItems(prev => prev.map(it =>
          it.sequence === item.sequence ? { ...it, revisionStatus: 'failed', revisionFailure: { code, requestId } } : it
        ))
      }

      done++
      setRevisionDone(done)
    }

    if (abortRef.current === controller) {
      setPhase('adopt')
    }
  }, [items, storyId, directive, locale, tReader])

  const adopt = useCallback(async (candidates: RevisionItem[]) => {
    if (adopting) return
    const controller = new AbortController()
    abortRef.current = controller
    setAdopting(true)
    try {
      for (const item of candidates) {
        if (controller.signal.aborted) break
        if (!item.originalContent || !item.revisedContent || !item.revisionId) continue
        const revision = { id: item.revisionId, text: directive.trim() }
        setItems(prev => prev.map(it =>
          it.sequence === item.sequence ? { ...it, adoptionError: undefined } : it
        ))
        try {
          const review = await requestChapterReview(JSON.stringify({ storyId, locale,
            sequence: item.sequence, replacementSegmentId: item.segmentId, text: item.revisedContent,
            revisionId: revision.id, instruction: revision.text, revisionScope: 'chapter',
          }), controller.signal, revision.id)
          if (!review || controller.signal.aborted) break
          if ('error' in review) throw new Error(review.error)
          const { revisionGoal, revisionAdoptionReady, requestAdherence, reviewStatus, needsRevision, errorCode } = review.result
          const goalMet = revisionGoal ? revisionGoal.status === 'met' : requestAdherence?.followed
          if (reviewStatus !== 'complete' || !(revisionAdoptionReady ?? goalMet) || needsRevision || errorCode) {
            throw new Error(errorCode || 'REVIEW_REQUIRED')
          }
          const result = await tryReplaceSavedSegment(storyId, item.segmentId, item.originalContent, item.revisedContent,
            undefined, undefined, revision)
          if (!result.ok) throw new Error(result.error)
          onAdopted(result.segment)
          setItems(prev => prev.map(it =>
            it.revisionId === revision.id ? { ...it, revisionStatus: 'adopted' } : it
          ))
        } catch (error) {
          if (controller.signal.aborted) break
          const adoptionError = error instanceof Error ? error.message : 'SAVE_WRITE_FAILED'
          setItems(prev => prev.map(it => it.revisionId === revision.id ? { ...it, adoptionError } : it))
        }
      }
    } finally {
      if (abortRef.current === controller) setAdopting(false)
    }
  }, [adopting, directive, locale, storyId, onAdopted])

  const skipChapter = useCallback((sequence: number) => {
    setItems(prev => prev.map(it =>
      it.sequence === sequence ? { ...it, revisionStatus: 'skipped' } : it
    ))
  }, [])

  const chapterLabel = (item: ScanFinding) =>
    item.title ? t('chapterTitleNamed', { sequence: item.sequence, title: item.title }) : t('chapterTitle', { sequence: item.sequence })

  const selectedCount = items.filter(it => it.selected && it.affected).length
  const revisedCount = items.filter(it => it.revisionStatus === 'revised').length

  const severityVariant = (severity?: string): 'default' | 'secondary' | 'destructive' | 'outline' => {
    if (severity === 'major') return 'destructive'
    if (severity === 'moderate') return 'default'
    return 'secondary'
  }

  return (
    <Dialog open={open} onOpenChange={open => { if (!open) { abortRef.current?.abort() }; onOpenChange(open) }}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        {storageError && <p role="alert">{tReader('revisionParkFailed')}</p>}

        {/* Phase: Input */}
        {phase === 'input' && (
          <div className="space-y-3">
            <label htmlFor="story-revision-directive" className="text-sm font-medium">{t('directiveLabel')}</label>
            <Textarea
              id="story-revision-directive"
              maxLength={4000}
              value={directive}
              onChange={e => setDirective(e.target.value)}
              placeholder={t('directivePlaceholder')}
              rows={4}
            />
            <p className="text-xs text-muted-foreground">{directive.length}/4000</p>
            {scanError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{scanError}</p>}
            {suggestLoading && <p className="text-sm text-muted-foreground">{t('suggesting')}</p>}
            {suggestError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{suggestError}</p>}
            {suggestion && (
              <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                <p className="text-sm">{suggestion.text}</p>
                {suggestion.quotes.length > 0 && (
                  <div className="space-y-1">
                    {suggestion.quotes.map((q, i) => (
                      <blockquote key={i} className="border-s-2 border-emerald-300 ps-2 text-xs text-muted-foreground">
                        {t('chapterTitle', { sequence: q.sequence })}：{q.text}
                      </blockquote>
                    ))}
                  </div>
                )}
                <Button type="button" size="sm" variant="outline" onClick={() => { setDirective(suggestion.text); setSuggestion(null) }}>{t('useAsSuggestion')}</Button>
              </div>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={suggestLoading} onClick={() => void requestSuggestion()}>{t('suggestButton')}</Button>
              <Button type="button" disabled={!directive.trim()} onClick={() => void startScan()}>{t('scanButton')}</Button>
            </div>
          </div>
        )}

        {/* Phase: Scanning */}
        {phase === 'scan' && (
          <div className="space-y-3">
            <p className="text-sm">{t('scanning')}</p>
            {scanProgress.total > 0 && (
              <div className="space-y-1">
                <p className="text-sm">{t('scanProgress', scanProgress)}</p>
                <div className="h-2 w-full overflow-hidden rounded-full bg-stone-200">
                  <div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${(scanProgress.scanned / scanProgress.total) * 100}%` }} />
                </div>
              </div>
            )}
            <Button type="button" variant="outline" onClick={() => { abortRef.current?.abort(); setPhase('input') }}>{t('cancel')}</Button>
          </div>
        )}

        {/* Phase: Review scan results */}
        {phase === 'review' && (
          <div className="space-y-3">
            <p className="text-sm font-medium">
              {t('scanComplete', { total: items.length, affected: items.filter(it => it.affected).length })}
            </p>
            <div className="flex gap-2 text-xs">
              <button type="button" className="underline" onClick={() => toggleSelectAll(true)}>{t('selectAll')}</button>
              <button type="button" className="underline" onClick={() => toggleSelectAll(false)}>{t('deselectAll')}</button>
            </div>
            <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
              {items.map(item => (
                <li key={item.sequence}
                  className={`rounded-lg border p-3 text-sm ${item.affected ? 'border-amber-200 bg-amber-50/50' : 'border-stone-200 opacity-60'}`}>
                  <div className="flex items-start gap-2">
                    {item.affected && (
                      <input type="checkbox" checked={item.selected} onChange={() => toggleSelect(item.sequence)}
                        className="mt-0.5 h-4 w-4 accent-amber-600" />
                    )}
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{chapterLabel(item)}</span>
                        {item.affected ? (
                          <Badge variant={severityVariant(item.severity)}>
                            {t(`severity${(item.severity || 'moderate').charAt(0).toUpperCase() + (item.severity || 'moderate').slice(1)}` as 'severityMinor')}
                          </Badge>
                        ) : (
                          <Badge variant="outline">{t('notAffected')}</Badge>
                        )}
                      </div>
                      {item.detail && <p className="text-muted-foreground">{item.detail}</p>}
                      {item.quotes?.length ? (
                        <div className="space-y-1">
                          {item.quotes.map((quote, i) => (
                            <blockquote key={i} className="border-s-2 border-amber-300 ps-2 text-xs text-muted-foreground">{quote}</blockquote>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => { resetState() }}>{t('back')}</Button>
              <Button type="button" disabled={selectedCount === 0} onClick={() => void startRevision()}>
                {t('startRevision')} ({selectedCount})
              </Button>
            </div>
          </div>
        )}

        {/* Phase: Executing revisions */}
        {phase === 'execute' && (
          <div className="space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t('revisionProgress', { done: revisionDone, total: selectedCount })}</p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-stone-200">
                <div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${selectedCount > 0 ? (revisionDone / selectedCount) * 100 : 0}%` }} />
              </div>
            </div>
            <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
              {items.filter(it => it.selected && it.affected).map(item => (
                <li key={item.sequence} className="flex items-center gap-2 rounded-lg border p-2 text-sm">
                  <span className="font-medium">{chapterLabel(item)}</span>
                  <span className={`text-xs ${item.revisionStatus === 'revising' ? 'text-amber-600' : item.revisionStatus === 'revised' ? 'text-emerald-600' : item.revisionStatus === 'failed' ? 'text-red-600' : 'text-muted-foreground'}`}>
                    {item.revisionStatus === 'revising' && item.progress || t(item.revisionStatus === 'revising' ? 'revising' : item.revisionStatus === 'revised' ? 'revised' : item.revisionStatus === 'failed' ? 'revisionFailed' : 'pending')}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()}>{t('cancel')}</Button>
              <Button type="button" variant="outline" onClick={() => setPaused(p => !p)}>{paused ? t('resume') : t('pause')}</Button>
            </div>
          </div>
        )}

        {/* Phase: Adopt results */}
        {(phase === 'adopt') && (
          <div className="space-y-3">
            {revisedCount > 0 && (
              <div className="flex items-center gap-2">
                <Button type="button" onClick={() => void adopt(items.filter(item => item.revisionStatus === 'revised'))} disabled={adopting}>
                  {t('adoptAll')} ({revisedCount})
                </Button>
              </div>
            )}
            <ul className="max-h-[55vh] space-y-2 overflow-y-auto">
              {items.filter(it => it.selected && it.affected).map(item => (
                <li key={item.sequence} className="space-y-2 rounded-lg border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{chapterLabel(item)}</span>
                    <span className={`text-xs ${item.revisionStatus === 'adopted' ? 'text-emerald-600' : item.revisionStatus === 'failed' ? 'text-red-600' : item.revisionStatus === 'skipped' ? 'text-muted-foreground' : ''}`}>
                      {item.revisionStatus === 'adopted' ? t('adopted')
                        : item.revisionStatus === 'failed' ? t('revisionFailed')
                        : item.revisionStatus === 'skipped' ? t('revisionSkipped')
                        : item.revisionStatus === 'revised' ? t('revised')
                        : t('pending')}
                    </span>
                  </div>
                  {(item.revisionStatus === 'pending' || item.revisionFailure) && (
                    <div className="space-y-2">
                      {item.revisionFailure && <p role="alert" className="text-red-700">
                        {item.revisionFailure.code === 'REFINE_TIMEOUT' ? tReader('revisionTimedOut') : t('revisionFailed')}
                        {item.revisionFailure.requestId && tReader('requestRef', { id: item.revisionFailure.requestId })}
                      </p>}
                      <Button type="button" size="sm" variant="outline" disabled={adopting} onClick={() => void startRevision(item.sequence)}>{t('retryRevision')}</Button>
                    </div>
                  )}
                  {item.revisionStatus === 'revised' && (
                    <div className="flex gap-2">
                      <Button type="button" size="sm" disabled={adopting} onClick={() => void adopt([item])}>{t('adoptChapter')}</Button>
                      <Button type="button" size="sm" variant="outline" disabled={adopting} onClick={() => skipChapter(item.sequence)}>{t('skipChapter')}</Button>
                      <Button type="button" size="sm" variant="ghost"
                        onClick={() => setExpandedChapter(expandedChapter === item.sequence ? null : item.sequence)}>
                        {expandedChapter === item.sequence ? t('hideDiff') : t('viewDiff')}
                      </Button>
                    </div>
                  )}
                  {item.adoptionError && <p role="alert" className="text-red-700">{t('adoptFailed', { error: item.adoptionError })}</p>}
                  {expandedChapter === item.sequence && item.originalContent && item.revisedContent && (
                    <ChapterRevisionDiff before={item.originalContent} after={item.revisedContent} />
                  )}
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => { resetState(); onOpenChange(false) }}>{t('close')}</Button>
              <Button type="button" variant="ghost" onClick={resetState}>{t('back')}</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
