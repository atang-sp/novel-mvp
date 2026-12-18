'use client'

import { useCallback, useState, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import ReactMarkdown from 'react-markdown'
import { Loader2, Check } from 'lucide-react'
import { watchBatchCredits } from '@/lib/credits-client'
import { ChapterGenerationError, requestChapter } from '@/lib/chapter-generation-client'
import { reportClientError } from '@/lib/client-error-report'
import { useTranslations } from 'next-intl'
import { promptSnapshotUnavailable, type PromptVariant } from '@/lib/generation-prompt'

const VARIANTS: { type: PromptVariant, color: string }[] = [
  { type: 'psychology', color: 'bg-blue-50/50 border-blue-200' },
  { type: 'action', color: 'bg-rose-50/50 border-rose-200' },
  { type: 'plot', color: 'bg-purple-50/50 border-purple-200' },
]

const STATUS_KEYS: Record<string, string> = {
  GENERATION_TIMEOUT: 'timeout',
  PROVIDER_RATE_LIMITED: 'providerRateLimited',
  PROVIDER_AUTH_FAILED: 'providerAuthFailed',
  PROVIDER_BAD_REQUEST: 'providerBadRequest',
  PROVIDER_UNAVAILABLE: 'providerUnavailable',
  GENERATION_CONTENT_FILTERED: 'contentFiltered',
  GENERATION_SETUP_FAILED: 'setupFailed',
  AI_NOT_CONFIGURED: 'notConfigured',
  SERVER_BUSY: 'busy',
  RATE_LIMITED: 'busy',
  RATE_LIMIT_UNAVAILABLE: 'busy',
  GENERATION_CONNECTION_INTERRUPTED: 'disconnected',
  GENERATION_NO_PROSE: 'noProse',
  GENERATION_OUTPUT_LIMIT: 'outputLimit',
  CONTINUITY_CONTEXT_PENDING: 'contextPending',
  CONTINUITY_CONTEXT_UNAVAILABLE: 'contextUnavailable',
  CHAPTER_PLAN_UNAVAILABLE: 'contextUnavailable',
  UNAUTHORIZED: 'loginExpired',
  INVITE_REQUIRED: 'invite',
  ACCOUNT_NOT_INITIALIZED: 'invite',
  INSUFFICIENT_CREDITS: 'credits',
}

function GachaOption({ storyId, isDefaultInstruction, length, sequence, requestPrompt, variant, batchId, requestId, onSelect, onGenerateComplete }: {
  storyId: string
  isDefaultInstruction: boolean
  length: string
  sequence: number
  requestPrompt: string
  variant: { type: PromptVariant, color: string }
  batchId: string
  requestId: string
  onSelect: (content: string, requestId: string) => void
  onGenerateComplete: (blocked: boolean) => void
}) {
  const t = useTranslations('GachaPanel')
  const tReader = useTranslations('Reader')
  const tStatus = useTranslations('GenerationStatus')
  const [request] = useState(() => ({
    requestId, storyId, draftId: batchId, isDefaultInstruction, instruction: requestPrompt,
    length, sequence, variant: variant.type, reservationId: batchId, temperature: 0.85,
  }))
  const [completion, setCompletion] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [finished, setFinished] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const stoppedByUser = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    abort.current = controller
    stoppedByUser.current = false
    let active = true
    let blocked = false
    const generate = async () => {
      if (controller.signal.aborted) return
      try {
        await requestChapter(request, controller.signal, text => {
          if (active) setCompletion(text)
        })
        if (active) setFinished(true)
      } catch (cause) {
        if (active) {
          const failure = cause instanceof ChapterGenerationError ? cause : null
          const code = stoppedByUser.current || controller.signal.aborted || failure?.transport?.phase === 'stream_eof'
            ? 'GENERATION_INCOMPLETE'
            : failure?.code ?? (cause instanceof Error ? cause.message : 'GENERATION_FAILED')
          // A stopped stream can take a moment to settle. The new slot is still reserved.
          if (code === 'GACHA_CANDIDATE_BUSY') {
            blocked = true
            return
          }
          setError(code)
          if (!stoppedByUser.current && !controller.signal.aborted) {
            reportClientError({
              source: 'gacha_option',
              errorCode: code,
              requestId,
              storyId,
              httpStatus: failure?.status,
              details: { ...failure?.transport?.timing, variant: variant.type, transportPhase: failure?.transport?.phase ?? null },
            })
          }
        }
      } finally {
        if (active) {
          setIsLoading(false)
          onGenerateComplete(blocked)
        }
      }
    }
    // React can clean up and replay this effect before the request starts.
    queueMicrotask(() => void generate())
    return () => { active = false; controller.abort() }
  }, [onGenerateComplete, request, requestId, storyId, variant.type])

  const statusKey = STATUS_KEYS[error]
  const errorText = !error ? ''
    : error === 'GENERATION_INCOMPLETE' ? t('incomplete')
    : error.includes(promptSnapshotUnavailable) ? tReader('promptSnapshotUnavailable')
    : statusKey ? tStatus(statusKey)
    : tReader('generationError')

  return (
    <div className={`flex flex-col h-full min-h-0 border rounded-xl p-4 transition-all shadow-sm ${variant.color}`}>
      <div className="flex items-center justify-between mb-4 border-b pb-2 border-stone-200/50">
        <h3 className="font-semibold text-stone-700 flex items-center gap-2">
          {t(variant.type)}
          {isLoading && <Loader2 className="h-3 w-3 animate-spin text-stone-400" />}
        </h3>
      </div>
      <div className="flex-1 overflow-auto prose prose-sm prose-stone mb-4 prose-p:indent-6">
        {error && (
          <div role="alert" className="not-prose mb-3 rounded-lg border border-amber-200 bg-amber-50/90 p-2.5 text-xs text-amber-950 space-y-1">
            <p className="font-medium">{errorText}</p>
            <p className="text-amber-800">{t('refundNote')}</p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="text-amber-700">{t('requestIdLabel')}:</span>
              <code className="break-all select-all text-[11px]">{requestId}</code>
              <button
                type="button"
                className="font-medium underline underline-offset-2"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(requestId)
                    setCopied(true)
                  } catch { /* User can select the visible code directly. */ }
                }}
              >
                {copied ? t('copied') : t('copyId')}
              </button>
            </div>
          </div>
        )}
        {(!error || completion.trim()) && <ReactMarkdown>{completion || t('connecting')}</ReactMarkdown>}
        {isLoading && <span className="writing-dot inline-block h-4 w-1 rounded-full bg-amber-600 ml-1" />}
      </div>
      <div className="flex justify-between items-center mt-auto pt-4 border-t border-stone-200/50">
        <Button variant="outline" size="sm" onClick={() => { stoppedByUser.current = true; abort.current?.abort() }} disabled={!isLoading}>{t('stop')}</Button>
        <Button size="sm" onClick={() => onSelect(completion, requestId)} disabled={!finished || !completion.trim()} className="bg-stone-900 hover:bg-stone-800 text-white">
          <Check className="h-4 w-4 mr-1" />
          {t('choose')}
        </Button>
      </div>
    </div>
  )
}

export default function GachaPanel({ storyId, isDefaultInstruction, length, sequence, requestPrompt, batchId, requestIds, onSelect, onCancel }: {
  storyId: string
  isDefaultInstruction: boolean
  length: string
  sequence: number
  requestPrompt: string
  batchId: string
  requestIds: Record<PromptVariant, string>
  onSelect: (content: string, requestId: string) => void
  onCancel: () => void
}) {
  const t = useTranslations('GachaPanel')
  const tStatus = useTranslations('GenerationStatus')
  const [blocked, setBlocked] = useState(false)
  const [drawn, setDrawn] = useState(1)
  const [selected, setSelected] = useState(0)
  const [busy, setBusy] = useState(true)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), 10 * 60 * 1000)
    return () => clearTimeout(timer)
  }, [])
  const settledCount = useRef(0)
  const completed = useCallback((wasBlocked: boolean) => {
    setBusy(false)
    if (wasBlocked && settledCount.current > 0) {
      setBlocked(true)
      setDrawn(settledCount.current)
      setSelected(settledCount.current - 1)
      return
    }
    settledCount.current += 1
    if (settledCount.current === VARIANTS.length) watchBatchCredits(batchId)
  }, [batchId])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white/95 backdrop-blur-sm p-3 sm:p-8">
      <div className="flex justify-between items-center mb-3 gap-2 max-w-3xl mx-auto w-full">
        <div>
          <h2 className="text-xl font-bold text-stone-800">{t('title')}</h2>
          <p className="text-stone-500 text-sm mt-1">{t('description')}</p>
        </div>
        <Button variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
      </div>
      
      <div className="mx-auto mb-3 flex w-full max-w-3xl flex-wrap items-center gap-2">
        {VARIANTS.slice(0, drawn).map((variant, index) => (
          <Button key={variant.type} size="sm" variant={selected === index ? 'default' : 'outline'}
            aria-pressed={selected === index} title={t(variant.type)} onClick={() => setSelected(index)}>
            {t('candidate', { number: index + 1 })}
            {busy && index === drawn - 1 && <Loader2 className="ml-1 h-3 w-3 animate-spin" />}
          </Button>
        ))}
        {drawn < VARIANTS.length && (expired
          ? <span className="text-xs text-stone-600">{t('expired')}</span>
          : <Button size="sm" className="ml-auto" disabled={busy} onClick={() => {
              setBlocked(false)
              setBusy(true)
              setSelected(drawn)
              setDrawn(drawn + 1)
            }}>{t('reroll', { count: VARIANTS.length - drawn })}</Button>)}
      </div>
      {blocked && <p role="alert" className="mx-auto mb-2 w-full max-w-3xl text-sm text-amber-800">{tStatus('busy')}</p>}
      {/* Keep earlier streams mounted so looking back never resubmits a request. */}
      <div className="mx-auto w-full max-w-3xl flex-1 min-h-0">
        {VARIANTS.slice(0, drawn).map((variant, index) => (
          <div key={variant.type} hidden={selected !== index} className="h-full">
            <GachaOption
              sequence={sequence}
              storyId={storyId}
              isDefaultInstruction={isDefaultInstruction}
              length={length}
              requestPrompt={requestPrompt}
              batchId={batchId}
              requestId={requestIds[variant.type]}
              variant={variant}
              onSelect={onSelect}
              onGenerateComplete={completed}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
