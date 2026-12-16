'use client'

import { useEffect, useState, useCallback, useRef, memo } from 'react'
import { Button } from '@/components/ui/button'
import ReactMarkdown from 'react-markdown'
import { BookOpen, ChevronLeft, ChevronRight, Download, Share2, Sparkles, Check, MessageCircle, Maximize2 } from 'lucide-react'
import StoryExportModal from '@/components/StoryExportModal'
import { Link } from '@/i18n/routing'
import { useLocale, useTranslations } from 'next-intl'
import { fetchChapterBatch, fetchChapterDirectory } from '@/lib/chapter-client'
import ReadingModeBar from '@/components/ReadingModeBar'

const FORUM_URL = 'https://atang-sp.run.place'

const MemoizedMarkdown = memo(function MemoizedMarkdown({ content }: { content: string }) {
  return <ReactMarkdown>{content}</ReactMarkdown>
})

type Segment = {
  id: string
  sequence: number
  content: string
  title?: string
}

export default function PublicReaderClient({
  storyId,
  title,
  premise,
  segments,
  chapterCount,
  latestSequence,
  initialChapterId,
}: {
  storyId: string
  title: string
  premise?: string
  segments: Segment[]
  chapterCount?: number
  latestSequence?: number
  initialChapterId?: string
}) {
  const locale = useLocale()
  const t = useTranslations('PublicReader')
  const [directory, setDirectory] = useState(segments)
  const [selectedId, setSelectedId] = useState<string | null>(initialChapterId ?? segments[0]?.id ?? null)
  const [jumpSequence, setJumpSequence] = useState('')
  const [directoryBusy, setDirectoryBusy] = useState(false)
  const [chapterLoadError, setChapterLoadError] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [reportStatus, setReportStatus] = useState('')
  const [readingMode, setReadingMode] = useState(false)
  const prefetchedChapterIds = useRef(new Set<string>())

  const total = chapterCount ?? directory.length
  const lastSequence = latestSequence ?? directory.at(-1)?.sequence ?? 0
  const selectedIndex = directory.findIndex(s => s.id === selectedId)
  const selected = selectedIndex >= 0 ? directory[selectedIndex] : directory[0]
  const currentSegment = selected

  useEffect(() => {
    const root = document.documentElement
    if (readingMode) root.classList.add('reading-mode')
    else root.classList.remove('reading-mode')
    return () => { root.classList.remove('reading-mode') }
  }, [readingMode])

  useEffect(() => {
    if (!readingMode) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setReadingMode(false) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [readingMode])

  useEffect(() => {
    if (!selected || selected.content) return
    let active = true
    setChapterLoadError(false)
    fetchChapterBatch(`/api/share/${storyId}/chapters`, selected.sequence - 1, 1)
      .then(chapters => {
        if (!active || chapters[0]?.id !== selected.id) throw new Error('CHAPTERS_UNAVAILABLE')
        setDirectory(previous => previous.map(item =>
          item.id === selected.id ? { ...item, content: chapters[0].content } : item
        ))
      }).catch(() => { if (active) setChapterLoadError(true) })
    return () => { active = false }
  }, [selected, storyId])

  useEffect(() => {
    if (!selected?.content) return
    const candidates = [
      directory.find(item => item.sequence === selected.sequence + 1),
      directory.find(item => item.sequence === selected.sequence - 1),
    ].filter((item): item is Segment =>
      Boolean(item && !item.content && !prefetchedChapterIds.current.has(item.id))
    )
    if (!candidates.length) return
    let active = true
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const candidate of candidates) {
          if (!active) return
          prefetchedChapterIds.current.add(candidate.id)
          try {
            const chapters = await fetchChapterBatch(`/api/share/${storyId}/chapters`, candidate.sequence - 1, 1)
            if (!active) return
            const chapter = chapters[0]
            if (chapter?.id === candidate.id && chapter.content) {
              setDirectory(previous => previous.map(item =>
                item.id === candidate.id && !item.content ? { ...item, content: chapter.content } : item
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
  }, [selected, directory, storyId])

  useEffect(() => {
    const controller = new AbortController()
    const verifyShare = async () => {
      try {
        const response = await fetch(`/api/share/${storyId}/chapters?directory=1&limit=1`, { cache: 'no-store', signal: controller.signal })
        if (response.status === 404) window.location.reload()
      } catch { /* Retain the last loaded page if disconnected. */ }
    }
    window.addEventListener('focus', verifyShare)
    return () => { controller.abort(); window.removeEventListener('focus', verifyShare) }
  }, [storyId])

  const loadDirectory = async (direction: 'older' | 'newer') => {
    if (directoryBusy || !directory.length) return
    setDirectoryBusy(true)
    try {
      const chapters = await fetchChapterDirectory(`/api/share/${storyId}/chapters`, direction === 'older'
        ? { before: directory[0].sequence } : { after: directory.at(-1)!.sequence })
      setDirectory(previous => [...previous, ...chapters.map(chapter => ({ ...chapter, title: chapter.title || undefined, content: '' }))]
        .filter((chapter, index, all) => all.findIndex(item => item.id === chapter.id) === index).sort((a, b) => a.sequence - b.sequence))
    } catch { setChapterLoadError(true) }
    finally { setDirectoryBusy(false) }
  }
  const openChapter = async (sequence: number) => {
    if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > lastSequence) return
    const known = directory.find(chapter => chapter.sequence === sequence)
    if (known) { setSelectedId(known.id); return }
    setDirectoryBusy(true)
    try {
      const chapters = await fetchChapterDirectory(`/api/share/${storyId}/chapters`, { after: sequence - 1, limit: 1 })
      if (chapters[0]?.sequence !== sequence) throw new Error('CHAPTER_DIRECTORY_UNAVAILABLE')
      const chapter = { ...chapters[0], title: chapters[0].title || undefined, content: '' }
      setDirectory(previous => [...previous, chapter].sort((a, b) => a.sequence - b.sequence))
      setSelectedId(chapter.id)
    } catch { setChapterLoadError(true) }
    finally { setDirectoryBusy(false) }
  }
  const moveChapter = useCallback(async (direction: 'previous' | 'next') => {
    if (!selected) return
    const adjacent = directory.find(item => item.sequence === selected.sequence + (direction === 'previous' ? -1 : 1))
    if (adjacent) { setSelectedId(adjacent.id); return }
    setDirectoryBusy(true)
    try {
      const chapters = await fetchChapterDirectory(`/api/share/${storyId}/chapters`, direction === 'previous'
        ? { before: selected.sequence, limit: 1 } : { after: selected.sequence, limit: 1 })
      const chapter = chapters[0]
      if (!chapter) return
      const known = directory.find(item => item.id === chapter.id)
      if (!known) setDirectory(previous => [...previous, { ...chapter, title: chapter.title || undefined, content: '' }].sort((a, b) => a.sequence - b.sequence))
      setSelectedId(chapter.id)
    } catch { setChapterLoadError(true) }
    finally { setDirectoryBusy(false) }
  }, [selected, directory, storyId])

  const handleCopyShareLink = async () => {
    try {
      const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/share/${storyId}` : ''
      await navigator.clipboard.writeText(shareUrl)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2000)
    } catch {
      alert(t('copyError'))
    }
  }

  const reportStory = async () => {
    if (!window.confirm(t('reportConfirm'))) return
    const response = await fetch(`/api/share/${storyId}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'other', details: '' }) })
    setReportStatus(response.ok ? t('reportSent') : t('reportFailed'))
  }

  if (total === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 p-12 text-center text-stone-500">
        {t('empty')}
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-24">
      {/* 顶部工具栏：章节数、字数、导出与分享 */}
      {!readingMode && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-500">
        <div className="flex items-center gap-2">
          <BookOpen aria-hidden="true" className="h-4 w-4" />
          <span>{t('chapters', { count: total.toLocaleString(locale) })}</span>
          <span className="text-stone-300">·</span>
          <span>{currentSegment ? currentSegment.content.length.toLocaleString(locale) : 0} {t('characters')}</span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsExportOpen(true)}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-950"
          >
            <Download className="h-3.5 w-3.5" /> {t('export')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleCopyShareLink}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-950"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5" />}
            {copiedLink ? t('copiedLink') : t('share')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/share/${storyId}` : ''
              const text = title ? t('twitterText', { title }) : shareUrl
              window.open(`https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`, '_blank', 'width=600,height=400')
            }}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-950"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg> {t('shareTwitter')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/share/${storyId}` : ''
              const postTitle = title ? `【${t('shareForumTag')}】${title}` : t('forumPostTitle')
              const body = `${title ? `${title}\n\n` : ''}${shareUrl}`
              window.open(`${FORUM_URL}/new-topic?title=${encodeURIComponent(postTitle)}&body=${encodeURIComponent(body)}`, '_blank')
            }}
            className="h-8 gap-1.5 text-xs text-stone-700 hover:text-stone-950"
          >
            <MessageCircle className="h-3.5 w-3.5" /> {t('shareForum')}
          </Button>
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

      {/* 章节目录下拉切换 */}
      {!readingMode && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white p-3 shadow-xs">
        {directory[0]?.sequence > 1 && <Button variant="outline" size="sm" disabled={directoryBusy} onClick={() => void loadDirectory('older')}>{t('loadOlder')}</Button>}
        <label htmlFor="public-chapter-select" className="shrink-0 text-sm font-medium text-stone-700">
          {t('readChapter')}
        </label>
        <select
          id="public-chapter-select"
          value={currentSegment?.id || ''}
          onChange={e => setSelectedId(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50 p-2 text-sm text-stone-900 focus:outline-none"
        >
          {directory.map(s => (
            <option key={s.id} value={s.id}>
              {t('chapter', { sequence: s.sequence.toLocaleString(locale) })} {s.title ? `- ${s.title}` : ''}
            </option>
          ))}
        </select>
        {directory.at(-1)!.sequence < lastSequence && <Button variant="outline" size="sm" disabled={directoryBusy} onClick={() => void loadDirectory('newer')}>{t('loadNewer')}</Button>}
        <input type="number" min={1} max={lastSequence} value={jumpSequence} onChange={event => setJumpSequence(event.target.value)} aria-label={t('jumpChapter')} className="w-20 rounded-lg border border-stone-200 p-2 text-sm" />
        <Button variant="outline" size="sm" disabled={directoryBusy || !Number.isSafeInteger(Number(jumpSequence)) || Number(jumpSequence) < 1 || Number(jumpSequence) > lastSequence} onClick={() => void openChapter(Number(jumpSequence))}>{t('jump')}</Button>
      </div>}

      {/* 正文卡片 */}
      {currentSegment && (
        <article className="min-h-72 rounded-2xl border border-stone-100 bg-[#fffdf9] px-5 py-8 shadow-sm sm:px-10 sm:py-10">
          <div className="mb-8 border-b border-stone-200/70 pb-5 text-center">
            <p className="mb-2 text-xs tracking-[0.25em] text-stone-400">{t('chapterLabel', { sequence: currentSegment.sequence.toLocaleString(locale) })}</p>
            <h2 className="text-xl font-semibold text-stone-800">{t('chapter', { sequence: currentSegment.sequence.toLocaleString(locale) })} {currentSegment.title ? `· ${currentSegment.title}` : ''}</h2>
          </div>
          <div className="prose prose-stone max-w-none prose-p:leading-loose prose-p:indent-8 prose-p:text-lg">
            {currentSegment.content ? <MemoizedMarkdown content={currentSegment.content} /> : <p role={chapterLoadError ? 'alert' : 'status'}>{chapterLoadError ? t('loadError') : '…'}</p>}
          </div>
        </article>
      )}

      {/* 章节翻页控制 */}
      {!readingMode && <nav aria-label={t('chapterNavigation')} className="flex items-center justify-between pt-2">
        <Button
          variant="outline"
          disabled={directoryBusy || !selected || selected.sequence <= 1}
          onClick={() => void moveChapter('previous')}
          className="gap-1"
        >
          <ChevronLeft className="h-4 w-4" /> {t('previous')}
        </Button>
        <span className="text-sm text-stone-500">
          {selected?.sequence || 0} / {lastSequence}
        </span>
        <Button
          variant="outline"
          disabled={directoryBusy || !selected || selected.sequence >= lastSequence}
          onClick={() => void moveChapter('next')}
          className="gap-1"
        >
          {t('next')} <ChevronRight className="h-4 w-4" />
        </Button>
      </nav>}
      {!readingMode && <div className="text-center text-xs text-stone-500"><button onClick={reportStory} className="underline underline-offset-2">{t('report')}</button>{reportStatus && <p role="status" className="mt-2">{reportStatus}</p>}</div>}

      {/* 底部转化 Call to Action 横幅 */}
      {!readingMode && <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-amber-100/50 p-6 sm:p-8 text-center space-y-3 mt-8 shadow-xs">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/15 text-amber-800">
          <Sparkles className="h-5 w-5" />
        </div>
        <h3 className="text-lg font-bold text-amber-950">
          {t('ctaTitle')}
        </h3>
        <p className="mx-auto max-w-md text-sm leading-relaxed text-amber-900/80">
          {t('ctaDescription')}
        </p>
        <div className="pt-2">
          <Link
            href="/login"
            className="inline-flex items-center justify-center rounded-xl bg-amber-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-amber-800 transition-colors"
          >
            {t('ctaButton')}
          </Link>
        </div>
      </section>}

      {/* 导出模态框 */}
      <StoryExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        title={title}
        premise={premise}
        segments={segments}
        expectedCount={total}
        chaptersEndpoint={`/api/share/${storyId}/chapters`}
        currentChapter={currentSegment}
      />

      {readingMode && (
        <ReadingModeBar
          chapter={selected?.sequence || 0}
          total={lastSequence}
          onExit={() => setReadingMode(false)}
          onPrev={() => void moveChapter('previous')}
          onNext={() => void moveChapter('next')}
          prevDisabled={directoryBusy || !selected || selected.sequence <= 1}
          nextDisabled={directoryBusy || !selected || selected.sequence >= lastSequence}
          exitLabel={t('exitReadingMode')}
        />
      )}
    </div>
  )
}
