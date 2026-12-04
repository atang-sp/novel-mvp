'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Download, FileText, Check, Copy, X } from 'lucide-react'
import { formatAsPlainText, formatAsMarkdown, downloadTextFile, type ExportSegment } from '@/lib/story-export'
import { useTranslations } from 'next-intl'
import { fetchChapterBatch, fetchWholeStory } from '@/lib/chapter-client'

export default function StoryExportModal({
  isOpen,
  onClose,
  title,
  premise,
  segments,
  currentChapter,
  chaptersEndpoint,
  expectedCount,
}: {
  isOpen: boolean
  onClose: () => void
  title: string
  premise?: string
  segments: ExportSegment[]
  currentChapter?: (ExportSegment & { id: string }) | null
  chaptersEndpoint?: string
  expectedCount?: number
}) {
  const t = useTranslations('StoryExportModal')
  const [copiedAll, setCopiedAll] = useState(false)
  const [copiedCurrent, setCopiedCurrent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [exportError, setExportError] = useState('')

  if (!isOpen) return null

  const loadAll = async () => {
    if (!chaptersEndpoint) return segments
    return fetchWholeStory(chaptersEndpoint, expectedCount ?? segments.length)
  }
  const run = async (operation: (all: ExportSegment[]) => Promise<void> | void) => {
    setLoading(true); setExportError('')
    try { await operation(await loadAll()) }
    catch { setExportError(t('loadFailed')) }
    finally { setLoading(false) }
  }
  const handleExportTxt = () => void run(all => {
    const text = formatAsPlainText(title, premise, all)
    const filename = `${title || 'story'}.txt`
    downloadTextFile(filename, text, 'text/plain;charset=utf-8')
  })

  const handleExportMarkdown = () => void run(all => {
    const md = formatAsMarkdown(title, premise, all)
    const filename = `${title || 'story'}.md`
    downloadTextFile(filename, md, 'text/markdown;charset=utf-8')
  })

  const handleCopyForum = () => void run(async all => {
    // 专门为论坛优化的格式：清理多余的换行，保留单换行为双换行（类似 markdown 变现）
    let text = formatAsPlainText(title, premise, all)
    // 替换超过三个换行为两个换行
    text = text.replace(/\n{3,}/g, '\n\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopiedAll(true)
      setTimeout(() => setCopiedAll(false), 2000)
    } catch {
      alert(t('copyError'))
    }
  })

  const handleCopyCurrent = async () => {
    if (!currentChapter) return
    setLoading(true)
    setExportError('')
    try {
      const chapter = chaptersEndpoint
        ? (await fetchChapterBatch(chaptersEndpoint, currentChapter.sequence - 1, 1))[0]
        : currentChapter
      if (!chapter || chapter.id !== currentChapter.id || chapter.sequence !== currentChapter.sequence) throw new Error('CHAPTERS_CHANGED')
      const text = chapter.content.replace(/\n{3,}/g, '\n\n')
      await navigator.clipboard.writeText(text)
      setCopiedCurrent(true)
      setTimeout(() => setCopiedCurrent(false), 2000)
    } catch {
      setExportError(t('loadFailed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download className="h-5 w-5 text-stone-700" />
            <h3 className="text-lg font-semibold text-stone-900">{t('title')}</h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-stone-500">
          {t('saved', { count: (expectedCount ?? segments.length).toLocaleString() })}
        </p>
        {loading && <p role="status" className="text-sm text-stone-500">{t('loading')}</p>}
        {exportError && <p role="alert" className="text-sm text-red-600">{exportError}</p>}

        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-2 gap-3">
            <Button
              variant="outline"
              onClick={handleExportTxt}
              disabled={loading}
              className="h-16 flex-col gap-1 border-stone-200 hover:border-amber-400 hover:bg-amber-50/50"
            >
              <FileText className="h-5 w-5 text-stone-700" />
              <span className="text-xs font-medium">{t('txt')}</span>
            </Button>

            <Button
              variant="outline"
              onClick={handleExportMarkdown}
              disabled={loading}
              className="h-16 flex-col gap-1 border-stone-200 hover:border-amber-400 hover:bg-amber-50/50"
            >
              <FileText className="h-5 w-5 text-stone-700" />
              <span className="text-xs font-medium">{t('markdown')}</span>
            </Button>
          </div>

          <div className="flex flex-col gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={handleCopyForum}
              disabled={loading}
              className="w-full justify-center gap-2"
            >
              {copiedAll ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              {copiedAll ? t('copiedAll') : t('copyForum')}
            </Button>

            {currentChapter && (
              <Button
                variant="ghost"
                onClick={handleCopyCurrent}
                disabled={loading}
                className="w-full justify-center gap-2 text-stone-600 hover:text-stone-900 text-xs"
              >
                {copiedCurrent ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCurrent ? t('copiedChapter', { sequence: currentChapter.sequence }) : t('copyChapter', { sequence: currentChapter.sequence })}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
