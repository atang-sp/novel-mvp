'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { FileText } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { fetchChapterDirectory } from '@/lib/chapter-client'
import type { WritingReference } from '@/lib/generation-writing-context'
import type { ChapterListing } from '@/lib/chapter-pages'
import { legacyPromptInstruction, promptSnapshotMissing, type ChapterPromptHistory, type PromptDetail, type PromptSummary } from '@/lib/generation-prompt'

type LoadState<T> = 'loading' | 'failed' | T
type PromptEndpoint = { endpoint: string; draftBody?: string }

function fetchPrompts(endpoint: string, draftBody: string | undefined, signal: AbortSignal, requestId?: string) {
  const url = requestId ? `${endpoint}?requestId=${requestId}` : endpoint
  return fetch(url, {
    cache: 'no-store', signal,
    ...(draftBody && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: draftBody }),
  })
}

function PromptText({ children }: { children: string }) {
  return <div className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{children}</div>
}

function RequestDetails({ endpoint, draftBody, request }: PromptEndpoint & { request: PromptSummary }) {
  const t = useTranslations('ChapterPrompts')
  const [detail, setDetail] = useState<LoadState<PromptDetail> | 'missing' | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const load = () => {
    if (controller.current) return
    const pending = new AbortController()
    controller.current = pending
    setDetail('loading')
    void fetchPrompts(endpoint, draftBody, pending.signal, request.request_id)
      .then(async response => {
        if (!response.ok) {
          if (response.status !== 404 || (await response.json()).error !== promptSnapshotMissing) throw new Error()
          if (!pending.signal.aborted) setDetail('missing')
          return
        }
        const result = await response.json() as { detail: PromptDetail }
        if (!pending.signal.aborted) setDetail(result.detail)
      })
      .catch(() => { if (!pending.signal.aborted) setDetail('failed') })
      .finally(() => { if (controller.current === pending) controller.current = null })
  }
  const fields = [
    { key: 'system_prompt', label: t('systemVersion', { version: request.system_version.slice(0, 12) }) },
    { key: 'generation_prompt', label: t('context') },
  ] as const

  return fields.map(({ key, label }) => (
    <details key={key} className="rounded-md border border-current/20 p-3" onToggle={event => {
      if (event.currentTarget.open && !detail) load()
    }}>
      <summary className="cursor-pointer font-medium">{label}</summary>
      {detail === 'failed' ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role="alert">{t('detailFailed')}</p>
          <Button type="button" variant="outline" size="sm" onClick={load}>{t('retry')}</Button>
        </div>
      ) : detail === 'missing' ? <p role="status" className="mt-2">{t('snapshotMissing')}</p>
        : !detail || detail === 'loading' ? <p role="status" className="mt-2">{t('loading')}</p>
        : <PromptText>{detail[key]}</PromptText>}
    </details>
  ))
}

export function PromptHistory({ endpoint, draftBody, draftInstruction }: PromptEndpoint & { draftInstruction: string | null }) {
  const t = useTranslations('ChapterPrompts')
  const variants = useTranslations('GachaPanel')
  const locale = useLocale()
  const [history, setHistory] = useState<LoadState<ChapterPromptHistory>>('loading')
  const [attempt, setAttempt] = useState(0)
  const [selection, setSelection] = useState<number | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetchPrompts(endpoint, draftBody, controller.signal)
      .then(async response => {
        if (!response.ok) throw new Error()
        const result = await response.json() as { history: ChapterPromptHistory }
        if (!controller.signal.aborted) setHistory(result.history)
      })
      .catch(() => { if (!controller.signal.aborted) setHistory('failed') })
    return () => controller.abort()
  }, [endpoint, draftBody, attempt])

  if (history === 'loading') return <p role="status">{t('loading')}</p>
  if (history === 'failed') return <div className="space-y-2">
    <p role="alert">{t('loadFailed')}</p>
    <Button type="button" size="sm" variant="outline" onClick={() => {
      setHistory('loading')
      setAttempt(previous => previous + 1)
    }}>{t('retry')}</Button>
  </div>

  const selected = selection ?? (draftBody ? history.requests.length - 1 : 0)
  const request = history.requests[selected]
  const legacyInstruction = history.legacyInstruction ?? (history.requests.length === 0 ? draftInstruction : null)
  const stageAttempts = new Map<number, number>()
  let continuationCount = 0
  const records = history.requests.map((record, index) => {
    const position = history.requestPositions?.[index] ?? index + 1
    if (position !== index + 1) return { record, label: t('recordPosition', { number: position }) }
    const stageAttempt = record.stage ? (stageAttempts.get(record.stage) || 0) + 1 : 0
    if (record.stage) stageAttempts.set(record.stage, stageAttempt)
    const label = record.stage
      ? t(record.mode === 'stage_continuation' ? 'stageContinuation' : 'stage', { stage: record.stage, number: stageAttempt })
      : record.variant ? t('candidate', { direction: variants(record.variant) })
      : record.mode === 'continuation' ? t('continuation', { number: ++continuationCount }) : t('request', { number: index + 1 })
    return { record, label }
  })

  return (
    <div className="min-w-0 space-y-4">
      {history.incomplete && request && <p role="status">{t('incomplete')}</p>}
      {legacyInstruction && <section>
        <h3 className="font-semibold">{t('legacyInstruction')}</h3>
        <PromptText>{legacyInstruction}</PromptText>
      </section>}
      {request ? <>
        <label className="block font-medium">
          {t('generation')}
          <select value={selected} onChange={event => setSelection(Number(event.target.value))}
            className="mt-1 block w-full rounded-md border border-current/30 bg-transparent px-2 py-2">
            {records.map(({ record, label }, index) => <option key={record.request_id} value={index}>{label}</option>)}
          </select>
        </label>
        <p className="text-sm opacity-80">
          <time dateTime={request.created_at}>{new Date(request.created_at).toLocaleString(locale)}</time>
          {' · '}{request.model}
        </p>
        <section>
          <h3 className="font-semibold">{t(request.stage ? 'openingInstruction'
            : request.mode === 'continuation' ? 'originalChapterInstruction' : 'authorInstruction')}</h3>
          {request.is_default && <p className="mt-2 text-sm opacity-80">{t('defaultInstruction')}</p>}
          {(request.author_instruction.trim() || !request.is_default) && (
            <PromptText>{request.author_instruction || t('noInstruction')}</PromptText>
          )}
        </section>
        <section>
          <h3 className="font-semibold">{t('supplementalInstruction')}</h3>
          <PromptText>{request.supplemental_instruction || t('noInstruction')}</PromptText>
        </section>
        {request.references?.length ? <section>
          <h3 className="font-semibold">{t('usedReferences')}</h3>
          <ReferenceList references={request.references} />
        </section> : null}
        <RequestDetails key={request.request_id} endpoint={endpoint} draftBody={draftBody} request={request} />
      </> : <p role="status">{t(history.requestPositions ? 'snapshotMissing' : 'notRecorded')}</p>}
    </div>
  )
}

function ReferenceList({ references }: { references: WritingReference[] }) {
  const t = useTranslations('ChapterPrompts')
  const reader = useTranslations('Reader')
  return <ul className="mt-2 space-y-2 text-sm">
    {references.map(item => <li key={item.id}>
      <span className="font-medium">{item.label}</span>
      {' · '}{item.chapter ? reader('chapterOption', { sequence: item.chapter }) : t('loreSource')}
      <PromptText>{item.verified ? item.value : t('referenceUnverified')}</PromptText>
    </li>)}
  </ul>
}

type ReferencePickerProps = {
  sequence: number
  selected: readonly WritingReference[]
  onSelect: (items: WritingReference[]) => void
  disabled: boolean
}

function ReferencePicker({ storyId, sequence, selected, onSelect, disabled }: ReferencePickerProps & { storyId: string }) {
  const t = useTranslations('ChapterPrompts')
  const reader = useTranslations('Reader')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<LoadState<WritingReference[]>>('loading')
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void fetchPrompts(`/api/stories/${storyId}/draft/prompts`, JSON.stringify({ referenceQuery: query, sequence }), controller.signal)
        .then(async response => {
          if (!response.ok) throw new Error()
          const result = await response.json() as { references: WritingReference[] }
          if (!controller.signal.aborted) setOptions(result.references)
        }).catch(() => { if (!controller.signal.aborted) setOptions('failed') })
    }, 180)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [open, query, sequence, storyId])

  return <details className="rounded-md border border-current/20 p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{t('pickReferences', { count: selected.length })}</summary>
    {open && <div className="mt-2 space-y-2">
      {selected.length > 0 && <ul className="flex flex-wrap gap-2">
        {selected.map(item => <li key={item.id}>
          <Button size="sm" variant="outline" disabled={disabled} aria-label={t('removeReference', { name: item.label })}
            onClick={() => onSelect(selected.filter(entry => entry.id !== item.id))}>{item.label} ×</Button>
        </li>)}
      </ul>}
      <input type="search" value={query} maxLength={200} placeholder={t('searchReferences')} aria-label={t('searchReferences')}
        className="w-full rounded-md border border-current/30 bg-transparent px-2 py-2"
        onChange={event => { setQuery(event.target.value); setOptions('loading') }} />
      {options === 'failed' ? <p role="alert">{t('loadFailed')}</p> : options === 'loading' ? <p role="status">{t('loading')}</p>
        : options.length === 0 ? <p role="status">{t('noReferences')}</p>
        : <ul className="max-h-56 space-y-2 overflow-y-auto overscroll-contain">
          {options.map(item => {
            const chosen = selected.some(entry => entry.id === item.id)
            return <li key={item.id}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={chosen} disabled={disabled || (!chosen && selected.length >= 8)}
                  onChange={() => onSelect(chosen ? selected.filter(entry => entry.id !== item.id) : [...selected, item])} />
                <span><span className="font-medium">{item.label}</span>
                  {' · '}{item.chapter ? reader('chapterOption', { sequence: item.chapter }) : t('loreSource')}
                  <span className="block opacity-80">{item.value}</span>
                </span>
              </label>
            </li>
          })}
        </ul>}
    </div>}
  </details>
}

type ChapterPromptBrowserProps = {
  storyId: string
  chapters: readonly { id: string; sequence: number; title?: string | null }[]
  selectedChapterId: string | null
  chapterCount: number
  latestSequence: number
  draft: { id: string; sequence: number; requestIds: string[]; legacyPrompt: string | null } | null
}

function ChapterPromptBrowser({ storyId, chapters, selectedChapterId, chapterCount, latestSequence, draft }: ChapterPromptBrowserProps) {
  const t = useTranslations('ChapterPrompts')
  const reader = useTranslations('Reader')
  const locale = useLocale()
  const [selection, setSelection] = useState(selectedChapterId ?? '')
  const [lookedUp, setLookedUp] = useState<ChapterListing[]>([])
  const [chapterNumber, setChapterNumber] = useState('')
  const [lookup, setLookup] = useState<'idle' | 'loading' | 'failed'>('idle')
  const lookupRequest = useRef<AbortController | null>(null)
  useEffect(() => () => lookupRequest.current?.abort(), [])

  const catalog = [...new Map([...lookedUp, ...chapters].map(chapter => [chapter.id, chapter])).values()]
    .sort((left, right) => left.sequence - right.sequence)
  const chapter = selection === '' && draft ? undefined : catalog.find(item => item.id === selection) ?? catalog.at(-1)
  const chapterLabel = (sequence: number) => reader('chapterOption', { sequence: sequence.toLocaleString(locale) })
  const draftLabel = draft ? reader('draftOption', { sequence: draft.sequence.toLocaleString(locale), status: reader('draft') }) : ''
  const chaptersEndpoint = `/api/stories/${storyId}/chapters`
  const endpoint = chapter ? `${chaptersEndpoint}/${chapter.id}/prompts` : `/api/stories/${storyId}/draft/prompts`
  const draftBody = !chapter && draft ? JSON.stringify({ draftId: draft.id, sequence: draft.sequence, requestIds: draft.requestIds }) : undefined
  const draftInstruction = !chapter && draft ? legacyPromptInstruction(draft.legacyPrompt) : null
  const sequence = Number(chapterNumber)
  const canJump = Number.isSafeInteger(sequence) && sequence >= 1 && sequence <= latestSequence

  const jumpToChapter = async () => {
    if (!canJump || lookupRequest.current) return
    const known = catalog.find(item => item.sequence === sequence)
    if (known) {
      setSelection(known.id)
      setLookup('idle')
      return
    }
    const pending = new AbortController()
    lookupRequest.current = pending
    setLookup('loading')
    try {
      const [found] = await fetchChapterDirectory(chaptersEndpoint, { after: sequence - 1, limit: 1, signal: pending.signal })
      if (pending.signal.aborted) return
      if (!found || found.sequence !== sequence) throw new Error('CHAPTER_DIRECTORY_UNAVAILABLE')
      setLookedUp(previous => [...previous, found])
      setSelection(found.id)
      setLookup('idle')
    } catch {
      if (!pending.signal.aborted) setLookup('failed')
    } finally {
      lookupRequest.current = null
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <DialogDescription className="sr-only">{chapter ? chapterLabel(chapter.sequence) : draftLabel}</DialogDescription>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-40 flex-1 font-medium">
          {t('chapter')}
          <select value={chapter?.id ?? ''} disabled={lookup === 'loading'} onChange={event => {
            setSelection(event.target.value)
            setLookup('idle')
          }} className="mt-1 block w-full rounded-md border border-current/30 bg-transparent px-2 py-2">
            {catalog.map(item => <option key={item.id} value={item.id}>
              {chapterLabel(item.sequence)}{item.title ? ` · ${item.title}` : ''}
            </option>)}
            {draft && <option value="">{draftLabel}</option>}
          </select>
        </label>
        {chapters.length < chapterCount && (
          <form className="flex items-center gap-2" onSubmit={event => { event.preventDefault(); void jumpToChapter() }}>
            <input type="number" min={1} max={latestSequence} value={chapterNumber} onChange={event => {
              setChapterNumber(event.target.value)
              setLookup('idle')
            }} aria-label={reader('jumpChapter')} placeholder={reader('jumpChapter')} disabled={lookup === 'loading'}
              className="w-28 rounded-md border border-current/30 bg-transparent px-2 py-2" />
            <Button type="submit" variant="outline" size="sm" disabled={!canJump || lookup === 'loading'}>{reader('jump')}</Button>
          </form>
        )}
      </div>
      {lookup === 'failed' && <p role="alert">{reader('directoryLoadFailed')}</p>}
      {lookup === 'loading' && <p role="status">{t('loading')}</p>}
      {(chapter || draftBody) && <PromptHistory key={draftBody ?? endpoint} endpoint={endpoint} draftBody={draftBody} draftInstruction={draftInstruction} />}
    </div>
  )
}

export default function ChapterPromptPanel({ theme, referencePicker, ...props }: ChapterPromptBrowserProps & {
  theme: 'paper' | 'night' | 'eye'; referencePicker?: ReferencePickerProps
}) {
  const t = useTranslations('ChapterPrompts')
  const [open, setOpen] = useState(false)
  const colors = theme === 'night' ? 'bg-[#181615] text-stone-200 ring-stone-700 [color-scheme:dark]'
    : theme === 'eye' ? 'bg-[#f4f8f3] text-stone-900' : 'bg-[#fffdf9] text-stone-900'
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={buttonVariants({ variant: 'outline', size: 'sm', className: 'shrink-0' })}>
        <FileText aria-hidden="true" className="h-4 w-4" />{t('title')}
      </DialogTrigger>
      <DialogContent showCloseButton={false}
        className={`max-h-[85dvh] min-w-0 overflow-y-auto overscroll-contain text-left sm:max-w-2xl ${colors}`}>
        <div className="flex items-center justify-between gap-3">
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogClose className={buttonVariants({ variant: 'ghost', size: 'sm' })}>{t('close')}</DialogClose>
        </div>
        {open && <div className="space-y-4">
          {referencePicker && <ReferencePicker storyId={props.storyId} {...referencePicker} />}
          <ChapterPromptBrowser {...props} />
        </div>}
      </DialogContent>
    </Dialog>
  )
}
