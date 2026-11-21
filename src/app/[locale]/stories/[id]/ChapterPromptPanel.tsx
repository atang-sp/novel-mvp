'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { ChapterPromptHistory, PromptDetail, PromptSummary } from '@/lib/generation-prompt'

type LoadState<T> = 'loading' | 'failed' | T

function PromptText({ children }: { children: string }) {
  return <div className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{children}</div>
}

function RequestDetails({ endpoint, request }: { endpoint: string; request: PromptSummary }) {
  const t = useTranslations('ChapterPrompts')
  const [detail, setDetail] = useState<LoadState<PromptDetail> | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const load = () => {
    if (controller.current) return
    const pending = new AbortController()
    controller.current = pending
    setDetail('loading')
    void fetch(`${endpoint}?requestId=${request.request_id}`, { cache: 'no-store', signal: pending.signal })
      .then(async response => {
        if (!response.ok) throw new Error()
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
      ) : !detail || detail === 'loading' ? <p role="status" className="mt-2">{t('loading')}</p>
        : <PromptText>{detail[key]}</PromptText>}
    </details>
  ))
}

function PromptHistory({ endpoint }: { endpoint: string }) {
  const t = useTranslations('ChapterPrompts')
  const variants = useTranslations('GachaPanel')
  const locale = useLocale()
  const [history, setHistory] = useState<LoadState<ChapterPromptHistory>>('loading')
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error()
        const result = await response.json() as { history: ChapterPromptHistory }
        if (!controller.signal.aborted) setHistory(result.history)
      })
      .catch(() => { if (!controller.signal.aborted) setHistory('failed') })
    return () => controller.abort()
  }, [endpoint, attempt])

  if (history === 'loading') return <p role="status">{t('loading')}</p>
  if (history === 'failed') return <div className="space-y-2">
    <p role="alert">{t('loadFailed')}</p>
    <Button type="button" size="sm" variant="outline" onClick={() => {
      setHistory('loading')
      setAttempt(previous => previous + 1)
    }}>{t('retry')}</Button>
  </div>

  const request = history.requests[selected]
  const stageAttempts = new Map<number, number>()
  const records = history.requests.map((record, index) => {
    const stageAttempt = record.stage ? (stageAttempts.get(record.stage) || 0) + 1 : 0
    if (record.stage) stageAttempts.set(record.stage, stageAttempt)
    const label = record.stage
      ? t(record.mode === 'stage_continuation' ? 'stageContinuation' : 'stage', { stage: record.stage, number: stageAttempt })
      : record.variant ? t('candidate', { direction: variants(record.variant) })
      : t(record.mode === 'continuation' ? 'continuation' : 'request', { number: index + 1 })
    return { record, label }
  })
  const authorInstructions = records.filter(({ record }, index) => {
    const previous = history.requests[index - 1]
    return record.author_instruction !== history.legacyInstruction && (!previous ||
      previous.author_instruction !== record.author_instruction || previous.is_default !== record.is_default)
  })
  const supplements = records.filter(({ record }) => record.supplemental_instruction)

  return (
    <div className="min-w-0 space-y-4">
      {history.incomplete && <p role="status">{t('incomplete')}</p>}
      {history.legacyInstruction && <section>
        <h3 className="font-semibold">{t('legacyInstruction')}</h3>
        <PromptText>{history.legacyInstruction}</PromptText>
      </section>}
      {request ? <>
        {authorInstructions.length > 0 && <details open className="space-y-2">
          <summary className="cursor-pointer font-semibold">{t(records.some(({ record }) => record.stage) ? 'openingInstruction' : 'authorInstruction')}</summary>
          {authorInstructions.map(({ record, label }) => <div key={record.request_id}>
            {authorInstructions.length > 1 && <p className="text-sm font-medium">{label}</p>}
            {record.is_default && <p className="text-sm opacity-80">{t('defaultInstruction')}</p>}
            {record.author_instruction.trim() || !record.is_default ? (
              <PromptText>{record.author_instruction || t('noInstruction')}</PromptText>
            ) : null}
          </div>)}
        </details>}
        <details open className="space-y-2">
          <summary className="cursor-pointer font-semibold">{t('supplementalInstruction')}</summary>
          {!supplements.length && <p>{t('noInstruction')}</p>}
          {supplements.map(({ record, label }) => <div key={record.request_id}>
            <p className="text-sm font-medium">{label}</p>
            <PromptText>{record.supplemental_instruction}</PromptText>
          </div>)}
        </details>
        <label className="block font-medium">
          {t('generation')}
          <select value={selected} onChange={event => setSelected(Number(event.target.value))}
            className="mt-1 block w-full rounded-md border border-current/30 bg-transparent px-2 py-2">
            {records.map(({ record, label }, index) => <option key={record.request_id} value={index}>{label}</option>)}
          </select>
        </label>
        <p className="text-sm opacity-80">
          <time dateTime={request.created_at}>{new Date(request.created_at).toLocaleString(locale)}</time>
          {' · '}{request.model}
        </p>
        <RequestDetails key={request.request_id} endpoint={endpoint} request={request} />
      </> : !history.legacyInstruction && <p>{t('notRecorded')}</p>}
    </div>
  )
}

export default function ChapterPromptPanel({ storyId, segmentId, theme }: {
  storyId: string; segmentId: string; theme: 'paper' | 'night' | 'eye'
}) {
  const t = useTranslations('ChapterPrompts')
  const [open, setOpen] = useState(false)
  const colors = theme === 'night' ? 'bg-[#181615] text-stone-200 ring-stone-700 [color-scheme:dark]'
    : theme === 'eye' ? 'bg-[#f4f8f3] text-stone-900' : 'bg-[#fffdf9] text-stone-900'
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'text-current' })}>{t('title')}</DialogTrigger>
      <DialogContent showCloseButton={false}
        className={`max-h-[85dvh] min-w-0 overflow-y-auto overscroll-contain text-left sm:max-w-2xl ${colors}`}>
        <div className="flex items-center justify-between gap-3">
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogClose className={buttonVariants({ variant: 'ghost', size: 'sm' })}>{t('close')}</DialogClose>
        </div>
        {open && <PromptHistory endpoint={`/api/stories/${storyId}/chapters/${segmentId}/prompts`} />}
      </DialogContent>
    </Dialog>
  )
}
