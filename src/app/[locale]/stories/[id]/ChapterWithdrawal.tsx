'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import ReactMarkdown from 'react-markdown'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from '@/components/ui/alert-dialog'
import type { RefillTarget } from '@/lib/refill-target'
import { CHAPTER_BATCH_SIZE } from '@/lib/chapter-pages'
import RevisionImpact from './RevisionImpact'
import { PromptHistory } from './ChapterPromptPanel'

type Chapter = {
  id: string
  sequence: number
  title?: string | null
  content: string
  visibility_version?: number
}
type ArchivedChapter = Omit<Chapter, 'content'>
type ArchivePage = { chapters: ArchivedChapter[]; legacyOutline: string | null }
type WithdrawalResult = { latest_sequence: number; rebuild_from: number | null }

type ChangeProps = {
  storyId: string
  saveLocalDraft: () => boolean
  onChanged: (result: WithdrawalResult, chapter: Chapter, withdrawn: boolean) => void
}

async function changeChapter(endpoint: string, chapter: Chapter, withdrawn: boolean) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      segmentId: chapter.id, withdrawn, expectedVersion: chapter.visibility_version ?? 0, expectedContent: chapter.content,
    }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result as WithdrawalResult
}

export function WithdrawChapterDialog({ storyId, chapter, saveLocalDraft, onChanged, onClose }: ChangeProps & {
  chapter: Chapter; onClose: () => void
}) {
  const t = useTranslations('Reader')
  const [impact, setImpact] = useState<'checking' | 'ready' | 'changed'>('checking')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const impactChecked = useCallback((sourceChanged: boolean) => setImpact(sourceChanged ? 'changed' : 'ready'), [])
  const submit = async () => {
    if (saving || impact !== 'ready') return
    if (!saveLocalDraft()) { setError(t('refreshSaveFailed')); return }
    setSaving(true)
    setError('')
    try {
      const result = await changeChapter(`/api/stories/${storyId}/chapter-withdrawals`, chapter, true)
      onChanged(result, chapter, true)
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      setError(t(code === 'SOURCE_CHANGED' ? 'sourceChanged' : code === 'GENERATION_IN_PROGRESS' ? 'withdrawalGenerationBusy' : 'withdrawalFailed'))
      setSaving(false)
    }
  }

  return <AlertDialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <AlertDialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
      <AlertDialogTitle>{t('withdrawalConfirmTitle', { chapter: chapter.sequence })}</AlertDialogTitle>
      <AlertDialogDescription>{t('withdrawalConfirmBody')}</AlertDialogDescription>
      <RevisionImpact storyId={storyId} segmentId={chapter.id} expectedContent={chapter.content} withdrawal onChecked={impactChecked} />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <AlertDialogFooter>
        <Button variant="outline" disabled={saving} onClick={onClose}>{t('cancel')}</Button>
        <Button variant="destructive" disabled={saving || impact !== 'ready'} onClick={() => void submit()}>{t('withdrawChapter')}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}

export function WithdrawnChaptersDialog({ storyId, saveLocalDraft, onChanged, onClose, onRefill }: ChangeProps & {
  onClose: () => void; onRefill: (target: RefillTarget) => Promise<boolean>;
}) {
  const t = useTranslations('Reader')
  const endpoint = `/api/stories/${storyId}/chapter-withdrawals`
  const [page, setPage] = useState<ArchivePage | null>(null)
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [preview, setPreview] = useState<Chapter | null>(null)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(); return response.json() as Promise<ArchivePage> })
      .then(data => { setPage(data); setHasMore(data.chapters.length === CHAPTER_BATCH_SIZE) })
      .catch(() => { if (!controller.signal.aborted) setError(t('withdrawalLoadFailed')) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [endpoint, retry, t])

  const loadMore = async () => {
    if (!page) return
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${endpoint}?after=${page.chapters.at(-1)?.sequence ?? 0}`, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const next = await response.json() as ArchivePage
      setHasMore(next.chapters.length === CHAPTER_BATCH_SIZE)
      setPage({ ...next, chapters: [...page.chapters, ...next.chapters] })
    } catch { setError(t('withdrawalLoadFailed')) }
    finally { setLoading(false) }
  }

  const openPreview = async (chapter: ArchivedChapter) => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${endpoint}?segmentId=${chapter.id}`, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      setPreview((await response.json()).chapter as Chapter)
    } catch { setError(t('withdrawalLoadFailed')) }
    finally { setLoading(false) }
  }

  const startRefill = async (chapter: ArchivedChapter) => {
    if (!chapter.visibility_version || saving) return
    setSaving(true)
    setError('')
    if (!await onRefill({ segmentId: chapter.id, visibilityVersion: chapter.visibility_version })) {
      setError(t('refreshSaveFailed'))
      setSaving(false)
    }
  }

  const restore = async () => {
    if (!preview || saving) return
    if (!saveLocalDraft()) { setError(t('refreshSaveFailed')); return }
    setSaving(true)
    setError('')
    try {
      const result = await changeChapter(endpoint, preview, false)
      onChanged(result, preview, false)
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      setError(t(code === 'SOURCE_CHANGED' ? 'sourceChanged' : code === 'GENERATION_IN_PROGRESS' ? 'withdrawalGenerationBusy' : 'withdrawalFailed'))
      setSaving(false)
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl" showCloseButton={false}>
      <DialogTitle>{t('withdrawnChapters')}</DialogTitle>
      {loading && <p role="status">{t('withdrawalLoading')}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {!page && !loading && <Button variant="outline" onClick={() => { setError(''); setLoading(true); setRetry(value => value + 1) }}>{t('retryMemory')}</Button>}
      {preview ? <>
        <h3 className="text-base font-medium">{t('chapterSequence', { sequence: preview.sequence })} {preview.title}</h3>
        <article className="prose prose-stone max-w-none break-words"><ReactMarkdown>{preview.content}</ReactMarkdown></article>
        <details className="space-y-3">
          <summary className="cursor-pointer">{t('withdrawalPromptHistory')}</summary>
          <PromptHistory key={preview.id} endpoint={`/api/stories/${storyId}/chapters/${preview.id}/prompts`} draftInstruction={null} />
        </details>
        {confirmRestore && <DialogDescription>{t('withdrawalRestoreBody')}</DialogDescription>}
      </> : <>
        {page?.chapters.length === 0 && <p>{t('withdrawalEmpty')}</p>}
        {!!page?.chapters.length && <ul className="divide-y">
          {page.chapters.map(chapter => <li key={chapter.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{t('chapterSequence', { sequence: chapter.sequence })} {chapter.title}</span>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={loading || saving} onClick={() => void openPreview(chapter)}>{t('withdrawalPreview')}</Button>
              <Button size="sm" disabled={loading || saving} onClick={() => void startRefill(chapter)}>{t('refillChapter', { chapter: chapter.sequence })}</Button>
            </div>
          </li>)}
        </ul>}
        {hasMore && <Button variant="outline" disabled={loading} onClick={() => void loadMore()}>{t('loadNewer')}</Button>}
        {page?.legacyOutline && <details className="space-y-2 rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">{t('withdrawalOutlineBackup')}</summary>
          <p>{t('withdrawalOutlineHelp')}</p>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{page.legacyOutline}</pre>
        </details>}
      </>}
      <DialogFooter>
        {preview && <Button variant="outline" disabled={saving} onClick={() => { setPreview(null); setConfirmRestore(false); setError('') }}>{t('withdrawalBack')}</Button>}
        <Button variant="outline" disabled={saving} onClick={onClose}>{t('withdrawalClose')}</Button>
        {preview && !confirmRestore && <Button variant="outline" disabled={saving} onClick={() => void startRefill(preview)}>
          {t('refillChapter', { chapter: preview.sequence })}
        </Button>}
        {preview && <Button disabled={saving} onClick={() => confirmRestore ? void restore() : setConfirmRestore(true)}>
          {t(confirmRestore ? 'withdrawalConfirmRestore' : 'withdrawalRestore')}
        </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
