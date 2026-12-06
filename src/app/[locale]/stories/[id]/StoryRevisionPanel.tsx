'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import ChapterRevisionDiff from './ChapterRevisionDiff'
import { tryReplaceSavedSegment } from './actions'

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
  revisionStatus: 'pending' | 'revising' | 'revised' | 'failed' | 'skipped' | 'adopted'
  originalContent?: string
  revisedContent?: string
}

type Phase = 'input' | 'scan' | 'review' | 'execute' | 'adopt'

export default function StoryRevisionPanel({ storyId, open, onOpenChange }: {
  storyId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations('StoryRevision')
  const locale = useLocale()

  const [phase, setPhase] = useState<Phase>('input')
  const [directive, setDirective] = useState('')
  const [findings, setFindings] = useState<ScanFinding[]>([])
  const [scanProgress, setScanProgress] = useState({ scanned: 0, total: 0 })
  const [scanError, setScanError] = useState('')
  const [items, setItems] = useState<RevisionItem[]>([])
  const [revisionDone, setRevisionDone] = useState(0)
  const [paused, setPaused] = useState(false)
  const [expandedChapter, setExpandedChapter] = useState<number | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const pausedRef = useRef(false)
  pausedRef.current = paused

  const resetState = useCallback(() => {
    setPhase('input')
    setFindings([])
    setScanProgress({ scanned: 0, total: 0 })
    setScanError('')
    setItems([])
    setRevisionDone(0)
    setPaused(false)
    setExpandedChapter(null)
    abortRef.current?.abort()
    abortRef.current = null
  }, [])

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
    }
  }, [open])

  const startScan = useCallback(async () => {
    if (!directive.trim()) return
    setScanError('')
    setFindings([])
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
              setFindings([...collected])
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

  const startRevision = useCallback(async () => {
    setPhase('execute')
    setRevisionDone(0)
    setPaused(false)
    const controller = new AbortController()
    abortRef.current = controller

    const selected = items.filter(item => item.selected && item.affected)
    let done = 0

    for (const item of selected) {
      if (controller.signal.aborted) break

      while (pausedRef.current && !controller.signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      if (controller.signal.aborted) break

      setItems(prev => prev.map(it =>
        it.sequence === item.sequence ? { ...it, revisionStatus: 'revising' } : it
      ))

      try {
        const chapterResponse = await fetch(
          `/api/stories/${storyId}/chapters?after=${item.sequence - 1}&limit=1`,
          { signal: controller.signal }
        )
        if (!chapterResponse.ok) throw new Error('CHAPTERS_UNAVAILABLE')
        const chapterBody = await chapterResponse.json()
        const chapter = chapterBody.chapters?.[0]
        if (!chapter?.content || chapter.sequence !== item.sequence) throw new Error('CHAPTER_NOT_FOUND')

        const scanContext = [
          item.detail || '',
          ...(item.quotes?.map(q => `> ${q}`) ?? []),
        ].filter(Boolean).join('\n')

        const refineResponse = await fetch('/api/refine', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Refine-Keepalive': '1' },
          signal: controller.signal,
          body: JSON.stringify({
            scope: 'chapter',
            storyId,
            sequence: item.sequence,
            replacementSegmentId: item.segmentId,
            originalText: chapter.content,
            feedback: '无额外质检建议',
            revisionInstruction: directive.trim(),
            storyRevisionContext: scanContext,
            locale,
          }),
        })

        if (!refineResponse.ok) {
          const error = await refineResponse.json().catch(() => null)
          throw new Error(error?.error || 'REFINE_FAILED')
        }

        const text = await refineResponse.text()
        const revisedContent = text.trim()
        let parsed: { content?: string } | null = null
        try { parsed = JSON.parse(revisedContent) } catch { /* not JSON */ }
        const content = parsed?.content || revisedContent

        if (!content || content === chapter.content) throw new Error('NO_CHANGE')

        setItems(prev => prev.map(it =>
          it.sequence === item.sequence
            ? { ...it, revisionStatus: 'revised', originalContent: chapter.content, revisedContent: content }
            : it
        ))
      } catch (error) {
        if ((error as Error).name === 'AbortError') break
        console.error('[story-revision.revise]', item.sequence, error)
        setItems(prev => prev.map(it =>
          it.sequence === item.sequence ? { ...it, revisionStatus: 'failed' } : it
        ))
      }

      done++
      setRevisionDone(done)
    }

    if (!controller.signal.aborted) {
      setPhase('adopt')
    }
  }, [items, storyId, directive, locale])

  const adoptChapter = useCallback(async (item: RevisionItem) => {
    if (!item.originalContent || !item.revisedContent) return
    try {
      const result = await tryReplaceSavedSegment(
        storyId, item.segmentId, item.originalContent, item.revisedContent
      )
      if (!result.ok) {
        setItems(prev => prev.map(it =>
          it.sequence === item.sequence
            ? { ...it, revisionStatus: 'failed' }
            : it
        ))
        return
      }
      setItems(prev => prev.map(it =>
        it.sequence === item.sequence ? { ...it, revisionStatus: 'adopted' } : it
      ))
    } catch {
      setItems(prev => prev.map(it =>
        it.sequence === item.sequence ? { ...it, revisionStatus: 'failed' } : it
      ))
    }
  }, [storyId])

  const adoptAll = useCallback(async () => {
    const toAdopt = items.filter(it => it.revisionStatus === 'revised')
    for (const item of toAdopt) {
      await adoptChapter(item)
    }
  }, [items, adoptChapter])

  const skipChapter = useCallback((sequence: number) => {
    setItems(prev => prev.map(it =>
      it.sequence === sequence ? { ...it, revisionStatus: 'skipped' } : it
    ))
  }, [])

  const chapterLabel = (item: ScanFinding) =>
    item.title ? t('chapterTitleNamed', { sequence: item.sequence, title: item.title }) : t('chapterTitle', { sequence: item.sequence })

  const selectedCount = items.filter(it => it.selected && it.affected).length
  const revisedCount = items.filter(it => it.revisionStatus === 'revised').length
  const adoptedCount = items.filter(it => it.revisionStatus === 'adopted').length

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
            <Button type="button" disabled={!directive.trim()} onClick={() => void startScan()}>{t('scanButton')}</Button>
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
                    {t(item.revisionStatus === 'revising' ? 'revising' : item.revisionStatus === 'revised' ? 'revised' : item.revisionStatus === 'failed' ? 'revisionFailed' : 'pending')}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => { abortRef.current?.abort(); setPhase('adopt') }}>{t('cancel')}</Button>
              <Button type="button" variant="outline" onClick={() => setPaused(p => !p)}>{paused ? t('resume') : t('pause')}</Button>
            </div>
          </div>
        )}

        {/* Phase: Adopt results */}
        {(phase === 'adopt') && (
          <div className="space-y-3">
            {revisedCount > 0 && (
              <div className="flex items-center gap-2">
                <Button type="button" onClick={() => void adoptAll()} disabled={revisedCount === 0}>
                  {t('adoptAll')} ({revisedCount - adoptedCount})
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
                  {item.revisionStatus === 'revised' && (
                    <div className="flex gap-2">
                      <Button type="button" size="sm" onClick={() => void adoptChapter(item)}>{t('adoptChapter')}</Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => skipChapter(item.sequence)}>{t('skipChapter')}</Button>
                      <Button type="button" size="sm" variant="ghost"
                        onClick={() => setExpandedChapter(expandedChapter === item.sequence ? null : item.sequence)}>
                        {expandedChapter === item.sequence ? t('hideDiff') : t('viewDiff')}
                      </Button>
                    </div>
                  )}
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
