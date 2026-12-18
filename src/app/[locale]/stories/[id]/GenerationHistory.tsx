'use client'
import { readGenerationOutput } from '@/lib/use-generation-status'
import { useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import type { CloudDraftVersion } from '@/lib/draft-sync'
import type { RefillTarget } from '@/lib/refill-target'

type Item = {
  id: string
  time: string
  status: string
  cancelled: boolean
  ms: number | null
  credits: number | null
  sequence: number | null
  mode: string | null
  stage: number | null
  refill: boolean
  instruction: string | null
  supplement: boolean
  chars: number | null
  complete: boolean | null
  draft: boolean
  chapters: number[]
}
type Preview = {
  id: string
  content: string
  plan?: { token: string; cloud: CloudDraftVersion | null; next: { content: string }; conflict: boolean }
}

export default function GenerationHistory({
  storyId,
  refill,
  openChapter,
  device,
  install,
  disabled,
}: {
  storyId: string
  refill?: RefillTarget
  openChapter: (n: number) => void
  disabled: boolean
  device: (cloud: CloudDraftVersion | null) => string | null
  install: (draft: CloudDraftVersion) => void
}) {
  const t = useTranslations('GenerationHistory')
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<Item[]>([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const latest = useRef({ device, install, disabled })
  latest.current = { device, install, disabled }
  const root = '/api/stories/' + storyId
  const url = root + '/generation-history'
  async function work(task: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try {
      await task()
    } catch {
      setMessage(t('error'))
    } finally {
      setBusy(false)
    }
  }
  async function list(append = false) {
    const last = append && items.at(-1)
    const response = await fetch(url + (last ? '?' + new URLSearchParams({ time: last.time, id: last.id }) : ''), {
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw Error()
    const data = await response.json()
    setItems(append ? [...items, ...data.items] : data.items)
    setMore(data.more)
  }
  const output = async (id: string) => {
    const response = await readGenerationOutput(storyId, id)
    if (!response) {
      setPreview(undefined)
      throw Error()
    }
    return response.content
  }
  const post = (requestId: string, deviceId: string, token?: string, acceptConflict?: boolean) =>
    fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, deviceId, refill, token, acceptConflict }),
    })
  async function show(item: Item) {
    setPreview(undefined)
    const content = await output(item.id)
    setPreview({ id: item.id, content })
    if (item.status !== 'succeeded' || item.chapters.length) return
    const res = await post(item.id, 'preview')
    if (res.status === 409) return
    if (!res.ok) throw Error()
    setPreview({ id: item.id, content, plan: await res.json() })
  }
  async function apply({ plan, id }: Preview) {
    if (!plan) return
    const deviceId = device(plan.cloud)
    if (!deviceId) {
      setMessage(t('changed'))
      return
    }
    const response = await post(id, deviceId, plan.token, plan.conflict)
    setPreview(undefined)
    if (!response.ok) {
      setMessage(
        response.status === 401 || response.status === 403 || response.status >= 500 ? t('error') : t('changed'),
      )
      return
    }
    if (!latest.current.device(plan.cloud)) {
      setMessage(t('changed'))
      return
    }
    const { draft } = await response.json()
    if (latest.current.disabled || !latest.current.device(plan.cloud)) {
      setMessage(t('changed'))
      return
    }
    latest.current.install(draft)
    dialog.current?.close()
  }
  const button = 'rounded-lg border px-3 py-2 text-sm disabled:opacity-50'
  return (
    <>
      <button
        className="sticky top-2 z-20 rounded-full border bg-background px-3 py-2 text-xs shadow-sm"
        onClick={() => {
          setPreview(undefined)
          setItems([])
          setMore(false)
          dialog.current?.showModal()
          void work(() => list())
        }}
      >
        {t('title')}
      </button>
      <dialog
        ref={dialog}
        aria-label={t('title')}
        className="m-auto max-h-[88dvh] w-[min(94vw,42rem)] rounded-xl bg-background p-4 text-foreground shadow-xl backdrop:bg-black/40"
        onCancel={(e) => {
          if (busy) e.preventDefault()
        }}
        onClose={() => setPreview(undefined)}
      >
        <div className="sticky -top-4 z-10 space-y-2 bg-background py-2">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">
              {t('title')} · {t('week')}
            </h2>
            <button disabled={busy} className={button} onClick={() => dialog.current?.close()}>
              {t('close')}
            </button>
          </div>
          {busy && <p role="status">{t('loading')}</p>}
          {message && (
            <p role="status">
              <span>{message}</span>{' '}
              <button
                className={button}
                disabled={busy}
                onClick={() => {
                  setPreview(undefined)
                  void work(() => list())
                }}
              >
                {t('retry')}
              </button>
            </p>
          )}
        </div>
        {!busy && !items.length && !message && <p>{t('empty')}</p>}
        {items.map((item) => (
          <section key={item.id} className="space-y-2 border-t py-4 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <strong>
                {t('chapter')} {item.sequence ?? '—'} · {item.refill ? t('refill') : ''}{' '}
                {item.mode ? t(item.mode) : '—'} {item.stage}
              </strong>
              <time>{new Date(item.time).toLocaleString()}</time>
            </div>
            <p className="break-words">
              {t(item.supplement ? 'supplement' : 'instruction')} · {item.instruction || t('missing')}
            </p>
            <p>
              {t(item.status)} {item.cancelled && t('cancelled')} ·{' '}
              {item.chars ? t(item.complete ? 'full' : 'partial') : t('none')} · {item.chars ?? '—'} {t('chars')} ·{' '}
              {item.ms === null ? '—' : (item.ms / 1000).toFixed(1)} s · {item.credits ?? '—'} {t('credits')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {!!item.chars && (
                <button disabled={busy} className={button} onClick={() => void work(() => show(item))}>
                  {t('preview')}
                </button>
              )}
              {item.draft && <span>{t('draft')}</span>}
              {item.chapters.map((n) => (
                <button
                  className={button}
                  disabled={busy}
                  key={n}
                  onClick={() => {
                    dialog.current?.close()
                    openChapter(n)
                  }}
                >
                  {t('saved')} {n}
                </button>
              ))}
            </div>
            {preview?.id === item.id && (
              <>
                <textarea
                  className="h-44 w-full rounded-lg border bg-transparent p-2"
                  aria-label={t('preview')}
                  readOnly
                  value={preview.content}
                />
                <button
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    void work(async () => {
                      const current = await output(item.id)
                      if (current !== preview.content) {
                        setPreview(undefined)
                        throw Error()
                      }
                      try {
                        await navigator.clipboard.writeText(current)
                        setMessage(t('copied'))
                      } catch {
                        setMessage(t('copyFailed'))
                      }
                    })
                  }
                >
                  {t('copy')}
                </button>
                {preview.plan ? (
                  <div className="space-y-2">
                    {preview.plan.conflict && <p className="text-amber-700">{t('conflict')}</p>}
                    <details>
                      <summary>{t('compare')}</summary>
                      <p>{t('original')}</p>
                      <pre className="whitespace-pre-wrap break-words">{preview.plan.cloud?.content || '—'}</pre>
                      <p>{t('after')}</p>
                      <pre className="whitespace-pre-wrap break-words">
                        {preview.plan.cloud?.content}
                        <mark>{preview.plan.next.content.slice(preview.plan.cloud?.content.length ?? 0)}</mark>
                      </pre>
                    </details>
                    <button
                      className="rounded-lg bg-emerald-800 px-3 py-2 text-white disabled:opacity-50"
                      disabled={busy || disabled}
                      onClick={() => void work(() => apply(preview))}
                    >
                      {t(preview.plan.conflict ? 'append' : 'restore')}
                    </button>
                    {disabled && <p>{t('changed')}</p>}
                  </div>
                ) : (
                  !busy && <p>{t('only')}</p>
                )}
              </>
            )}
          </section>
        ))}
        {more && (
          <button disabled={busy} className={button} onClick={() => void work(() => list(true))}>
            {t('more')}
          </button>
        )}
      </dialog>
    </>
  )
}
