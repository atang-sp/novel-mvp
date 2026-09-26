'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import ReactMarkdown from 'react-markdown'
import { BookOpen, ChevronLeft, ChevronRight, Download, Share2, Sparkles, Check } from 'lucide-react'
import StoryExportModal from '@/components/StoryExportModal'
import { Link } from '@/i18n/routing'
import { useLocale, useTranslations } from 'next-intl'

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
}: {
  storyId: string
  title: string
  premise?: string
  segments: Segment[]
}) {
  const locale = useLocale()
  const t = useTranslations('PublicReader')
  const [selectedId, setSelectedId] = useState<string | null>(segments[0]?.id || null)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [reportStatus, setReportStatus] = useState('')

  const selectedIndex = segments.findIndex(s => s.id === selectedId)
  const currentSegment = selectedIndex >= 0 ? segments[selectedIndex] : segments[0]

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

  if (!segments || segments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 p-12 text-center text-stone-500">
        {t('empty')}
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-24">
      {/* 顶部工具栏：章节数、字数、导出与分享 */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-500">
        <div className="flex items-center gap-2">
          <BookOpen aria-hidden="true" className="h-4 w-4" />
          <span>{t('chapters', { count: segments.length.toLocaleString(locale) })}</span>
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
        </div>
      </div>

      {/* 章节目录下拉切换 */}
      <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white p-3 shadow-xs">
        <label htmlFor="public-chapter-select" className="shrink-0 text-sm font-medium text-stone-700">
          {t('readChapter')}
        </label>
        <select
          id="public-chapter-select"
          value={currentSegment?.id || ''}
          onChange={e => setSelectedId(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50 p-2 text-sm text-stone-900 focus:outline-none"
        >
          {segments.map(s => (
            <option key={s.id} value={s.id}>
              {t('chapter', { sequence: s.sequence.toLocaleString(locale) })} {s.title ? `- ${s.title}` : `(${s.content.slice(0, 18).trim()}…)`}
            </option>
          ))}
        </select>
      </div>

      {/* 正文卡片 */}
      {currentSegment && (
        <article className="min-h-72 rounded-2xl border border-stone-100 bg-[#fffdf9] px-5 py-8 shadow-sm sm:px-10 sm:py-10">
          <div className="mb-8 border-b border-stone-200/70 pb-5 text-center">
            <p className="mb-2 text-xs tracking-[0.25em] text-stone-400">{t('chapterLabel', { sequence: currentSegment.sequence.toLocaleString(locale) })}</p>
            <h2 className="text-xl font-semibold text-stone-800">{t('chapter', { sequence: currentSegment.sequence.toLocaleString(locale) })} {currentSegment.title ? `· ${currentSegment.title}` : ''}</h2>
          </div>
          <div className="prose prose-stone max-w-none prose-p:leading-loose prose-p:indent-8 prose-p:text-lg">
            <ReactMarkdown>{currentSegment.content}</ReactMarkdown>
          </div>
        </article>
      )}

      {/* 章节翻页控制 */}
      <nav aria-label={t('chapterNavigation')} className="flex items-center justify-between pt-2">
        <Button
          variant="outline"
          disabled={selectedIndex <= 0}
          onClick={() => setSelectedId(segments[selectedIndex - 1].id)}
          className="gap-1"
        >
          <ChevronLeft className="h-4 w-4" /> {t('previous')}
        </Button>
        <span className="text-sm text-stone-500">
          {selectedIndex + 1} / {segments.length}
        </span>
        <Button
          variant="outline"
          disabled={selectedIndex >= segments.length - 1}
          onClick={() => setSelectedId(segments[selectedIndex + 1].id)}
          className="gap-1"
        >
          {t('next')} <ChevronRight className="h-4 w-4" />
        </Button>
      </nav>
      <div className="text-center text-xs text-stone-500"><button onClick={reportStory} className="underline underline-offset-2">{t('report')}</button>{reportStatus && <p role="status" className="mt-2">{reportStatus}</p>}</div>

      {/* 底部转化 Call to Action 横幅 */}
      <section className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-amber-100/50 p-6 sm:p-8 text-center space-y-3 mt-8 shadow-xs">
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
      </section>

      {/* 导出模态框 */}
      <StoryExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        title={title}
        premise={premise}
        segments={segments}
        currentChapter={currentSegment}
      />
    </div>
  )
}
