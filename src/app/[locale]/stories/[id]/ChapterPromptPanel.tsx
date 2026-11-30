'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { FileText } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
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

function PromptHistory({ endpoint, draftBody, draftInstruction }: PromptEndpoint & { draftInstruction: string | null }) {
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
        <RequestDetails key={request.request_id} endpoint={endpoint} draftBody={draftBody} request={request} />
      </> : <p role="status">{t(history.requestPositions ? 'snapshotMissing' : 'notRecorded')}</p>}
    </div>
  )
}

export default function ChapterPromptPanel({ storyId, sequence, source, theme }: {
  storyId: string; sequence: number; theme: 'paper' | 'night' | 'eye'
  source: { segmentId: string } | { draftId: string; requestIds: string[]; legacyPrompt: string | null }
}) {
  const t = useTranslations('ChapterPrompts')
  const reader = useTranslations('Reader')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const chapterNumber = sequence.toLocaleString(locale)
  const endpoint = 'segmentId' in source ? `/api/stories/${storyId}/chapters/${source.segmentId}/prompts` : `/api/stories/${storyId}/draft/prompts`
  const draftBody = open && 'draftId' in source ? JSON.stringify({ draftId: source.draftId, sequence, requestIds: source.requestIds }) : undefined
  const draftInstruction = 'draftId' in source ? legacyPromptInstruction(source.legacyPrompt) : null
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
          <div>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription className="text-sm opacity-80">{'draftId' in source
              ? reader('draftOption', { sequence: chapterNumber, status: reader('draft') })
              : reader('chapterOption', { sequence: chapterNumber })}</DialogDescription>
          </div>
          <DialogClose className={buttonVariants({ variant: 'ghost', size: 'sm' })}>{t('close')}</DialogClose>
        </div>
        {open && <PromptHistory key={draftBody ?? endpoint} endpoint={endpoint} draftBody={draftBody} draftInstruction={draftInstruction} />}
      </DialogContent>
    </Dialog>
  )
}
