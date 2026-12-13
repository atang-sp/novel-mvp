'use client'

import { track, useTrialProgress } from './TrialTracking'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import ReactMarkdown from 'react-markdown'
import { ChevronLeft, Feather, ArrowRight } from 'lucide-react'
import type { ChapterBody } from '@/lib/chapter-pages'
import { trialSegments } from '@/lib/trial-segments'

type Page = {
  chapter: ChapterBody
  parts: string[]
  index: number
  number: number
  last: boolean
}

const primary = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-stone-900 font-medium text-white hover:bg-stone-800 disabled:opacity-60'

export default function TrialReaderClient({ id, title, writeHref }: { id: string; title: string; writeHref: string }) {
  const t = useTranslations('TrialReader')
  const reader = useTranslations('PublicReader')
  const locale = useLocale()
  const [page, setPage] = useState<Page>()
  const [busy, setBusy] = useState(true)
  const [blocked, setBlocked] = useState(false)
  const [retry, setRetry] = useState<'advance' | 'verify'>()
  const [report, setReport] = useState('')
  const request = useRef<AbortController | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  useTrialProgress(id, page?.chapter.sequence ?? 0, page?.number ?? 0, !!page?.last, bottom)

  const load = useCallback(async (current?: Page, advance = false) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setRetry(undefined)
    const sameChapter = current && (!advance || current.index + 1 < current.parts.length)
    const after = current ? current.chapter.sequence - (sameChapter ? 1 : 0) : 0
    try {
      const response = await fetch(`/api/share/${id}/chapters?after=${after}&limit=1&directory=${sameChapter ? 1 : 0}`, {
        cache: 'no-store', signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (response.status === 404 || response.status === 403) {
        setPage(undefined)
        setBlocked(true)
        return
      }
      if (!response.ok) throw new Error()
      const { chapters, latestSequence } = await response.json()
      if (controller.signal.aborted) return
      const chapter: ChapterBody | undefined = chapters[0]
      if (!chapter || (sameChapter && chapter.id !== current.chapter.id)) {
        setPage(undefined)
        setBlocked(true)
        return
      }
      const parts = sameChapter ? current.parts : trialSegments(chapter.content)
      if (!parts.length) throw new Error()
      const index = sameChapter ? current.index + Number(advance) : 0
      const last = chapter.sequence === latestSequence && index === parts.length - 1
      setPage({ chapter: sameChapter ? current.chapter : chapter, parts, index, last,
        number: current ? current.number + Number(advance) : 1 })
      if (advance) viewport.current?.scrollTo(0, 0)
    } catch {
      if (!controller.signal.aborted) setRetry(advance ? 'advance' : 'verify')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }, [id])

  useEffect(() => {
    void load()
    return () => request.current?.abort()
  }, [load])

  useEffect(() => {
    const verify = () => {
      if (page && !document.hidden) void load(page)
    }
    window.addEventListener('focus', verify)
    window.addEventListener('pageshow', verify)
    document.addEventListener('visibilitychange', verify)
    return () => {
      window.removeEventListener('focus', verify)
      window.removeEventListener('pageshow', verify)
      document.removeEventListener('visibilitychange', verify)
    }
  }, [load, page])

  async function reportStory() {
    if (!window.confirm(reader('reportConfirm'))) return
    const response = await fetch(`/api/share/${id}/report`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'other' }),
    }).catch(() => null)
    setReport(reader(response?.ok ? 'reportSent' : 'reportFailed'))
  }

  if (blocked) return <p role="alert" className="trial-reader py-24 text-center">{t('unavailable')}</p>
  return (
    <div className="trial-reader flex h-dvh flex-col bg-[#fffdf9]">
      <div className="mx-auto flex w-full max-w-2xl items-center gap-3 border-b border-stone-200/70 px-5 py-4 text-sm">
        <a className="flex shrink-0 items-center text-stone-600" href={`/${locale}/share/${id}${page ? '?chapter=' + page.chapter.sequence : ''}`}>
          <ChevronLeft size={18} />{t('full')}
        </a>
        <span className="flex-1 truncate text-center font-medium">{title}</span>
        <button className="shrink-0 text-stone-500" onClick={reportStory}>{reader('report')}</button>
      </div>
      {report && <p role="status" className="text-center text-sm">{report}</p>}
      <div ref={viewport} className="flex-1 overflow-y-auto">
        {page && <article className="mx-auto max-w-2xl px-6 py-8 sm:px-10">
          <h1 className="mb-7 text-center text-xl font-semibold">
            {reader('chapter', { sequence: page.chapter.sequence })} {page.chapter.title}
          </h1>
          <div className="prose prose-stone max-w-none break-words text-[18px] leading-[1.9] prose-p:indent-8">
            <ReactMarkdown>{page.parts[page.index]}</ReactMarkdown>
          </div>
          <div key={page.number} ref={bottom} className="h-px" />
          {page.last && <p className="mt-8 text-center text-sm text-stone-500">{t('end')}</p>}
        </article>}
      </div>
      <div className="border-t border-stone-200/70 px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-lg text-center">
          {retry ? <>
            <p className="mb-2 text-sm" role="alert">{reader('loadError')}</p>
            <button className={primary} onClick={() => load(page, retry === 'advance')}>{t('retry')}</button>
          </> : !page?.last && <button className={primary} disabled={busy} onClick={() => { if (page) track(id, 'continue_click', page.chapter.sequence, page.number); void load(page, true) }}>
            {busy ? '…' : t('next')} <ArrowRight size={17} />
          </button>}
          <a onClick={() => page && track(id, 'write_click', page.chapter.sequence, page.number)} href={writeHref} className={page?.last ? primary : 'mt-2 inline-flex items-center gap-1.5 py-2 text-sm text-amber-900'}>
            <Feather size={16} />{t('write')}
          </a>
        </div>
      </div>
    </div>
  )
}
