'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { readGenerationOutput, type GenerationStatusView } from '@/lib/use-generation-status'
import type { GenerationOutput } from '@/lib/generation-draft-recovery'

const messages: Record<string, string> = {
  GENERATION_IN_PROGRESS: 'active',
  GENERATION_AVAILABLE: 'available',
  GENERATION_STATUS_UNAVAILABLE: 'unavailable',
  CONTINUITY_CONTEXT_PENDING: 'contextPending',
  CONTINUITY_CONTEXT_UNAVAILABLE: 'contextUnavailable',
  CHAPTER_PLAN_UNAVAILABLE: 'contextUnavailable',
  INSUFFICIENT_CREDITS: 'credits',
  INVITE_REQUIRED: 'invite',
  ACCOUNT_NOT_INITIALIZED: 'invite',
  UNAUTHORIZED: 'loginExpired',
  TERMS_ACCEPTANCE_REQUIRED: 'terms',
  SERVER_BUSY: 'busy',
  RATE_LIMITED: 'busy',
  RATE_LIMIT_UNAVAILABLE: 'busy',
  GENERATION_TIMEOUT: 'timeout',
  GENERATION_CONNECTION_INTERRUPTED: 'disconnected',
  GENERATION_INCOMPLETE: 'incomplete',
  GENERATION_STOPPED: 'stopped',
  GENERATION_CANCELLING: 'cancelling',
  GENERATION_CANCELLED: 'cancelled',
  GENERATION_ALREADY_SETTLED: 'alreadySettled',
  GENERATION_SETTLED_AFTER_DISCONNECT: 'settled',
  GENERATION_NO_PROSE: 'noProse',
  GENERATION_OUTPUT_LIMIT: 'outputLimit',
  CHAPTER_LENGTH_LIMIT: 'chapterLimit',
  PROMPT_SNAPSHOT_UNAVAILABLE: 'promptUnavailable',
  CHAPTER_ALREADY_SAVED: 'alreadySaved',
  STORY_NOT_FOUND: 'storyUnavailable',
  PROVIDER_RATE_LIMITED: 'providerRateLimited',
  PROVIDER_AUTH_FAILED: 'providerAuthFailed',
  PROVIDER_BAD_REQUEST: 'providerBadRequest',
  PROVIDER_UNAVAILABLE: 'providerUnavailable',
  GENERATION_CONTENT_FILTERED: 'contentFiltered',
  GENERATION_SETUP_FAILED: 'setupFailed',
  AI_NOT_CONFIGURED: 'notConfigured',
}

const unchargedFailureCodes = new Set([
  'CONTINUITY_CONTEXT_PENDING',
  'CONTINUITY_CONTEXT_UNAVAILABLE',
  'CHAPTER_PLAN_UNAVAILABLE',
  'INSUFFICIENT_CREDITS',
  'INVITE_REQUIRED',
  'ACCOUNT_NOT_INITIALIZED',
  'UNAUTHORIZED',
  'TERMS_ACCEPTANCE_REQUIRED',
  'SERVER_BUSY',
  'RATE_LIMITED',
  'RATE_LIMIT_UNAVAILABLE',
  'GENERATION_SETUP_FAILED',
  'AI_NOT_CONFIGURED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_AUTH_FAILED',
  'PROVIDER_BAD_REQUEST',
  'PROVIDER_UNAVAILABLE',
  'PROMPT_SNAPSHOT_UNAVAILABLE',
  'CHAPTER_ALREADY_SAVED',
  'STORY_NOT_FOUND',
  'CHAPTER_LENGTH_LIMIT',
])

type OutputView = { requestId: string; loading?: boolean; missing?: boolean; content?: string; complete?: boolean }

export default function GenerationNotice({ storyId, status, retryStatus, hasProse, cancel, isGenerating, onOutput, recoveryResult }: {
  storyId: string; status: GenerationStatusView; retryStatus: () => void; hasProse: boolean; cancel: () => void; isGenerating: boolean
  onOutput: (requestId: string, output: GenerationOutput) => void; recoveryResult?: 'restored' | 'review'
}) {
  const t = useTranslations('GenerationStatus')
  const locale = useLocale()
  const [copied, setCopied] = useState('')
  const [copyFailed, setCopyFailed] = useState('')
  const [recovery, setRecovery] = useState<OutputView | null>(null)
  const [outputVisibility, setOutputVisibility] = useState<{ requestId: string; visible: boolean }>()
  const [outputCopied, setOutputCopied] = useState('')
  const { phase, notice, loginExpired, cancellation, active } = status
  if (!notice && phase !== 'unavailable' && !cancellation) return null

  const code = notice?.code ?? ''
  const requestId = cancellation?.requestId ?? notice?.requestId
  const isCancelling = active?.cancelRequested || cancellation?.phase === 'requested' || cancellation?.phase === 'sending'
  const uncertain = cancellation?.phase === 'uncertain'
  const isReconnecting = !isCancelling && !uncertain &&
    (phase === 'checking' || (phase === 'active' && (!active || (active.id === requestId && !active.cancelRequested)))) &&
    Boolean(notice?.reconnecting || (phase === 'active' && (code === 'GENERATION_CONNECTION_INTERRUPTED' || code === 'GENERATION_TIMEOUT')))
  const message = isCancelling ? 'cancelling'
    : uncertain ? 'cancelUncertain'
    : isReconnecting ? 'reconnecting'
    : phase === 'active' && code === 'GENERATION_CONNECTION_INTERRUPTED' && active?.status === 'running' && active.id === requestId
      ? 'disconnectedActive' : phase === 'active' ? 'active' : phase === 'checking' ? 'checking'
    : phase === 'unavailable' ? 'unavailable' : messages[code] ?? 'failed'
  const signIn = loginExpired || code === 'UNAUTHORIZED' || cancellation?.error === 'UNAUTHORIZED'
  const invite = code === 'INVITE_REQUIRED' || code === 'ACCOUNT_NOT_INITIALIZED'
  const helpHref = signIn ? `/${locale}/login`
    : invite ? `/${locale}/activate?next=${encodeURIComponent(`/${locale}/stories/${storyId}`)}`
    : code === 'INSUFFICIENT_CREDITS' || code === 'TERMS_ACCEPTANCE_REQUIRED' ? `/${locale}/account` : null
  const showNotCharged = phase === 'ready' && notice?.uncharged && !notice.hasProse && unchargedFailureCodes.has(code)
  const automatic: OutputView | null = phase === 'ready' && requestId && notice?.requestId === requestId && notice.recoveredOutput !== undefined
    ? { requestId, ...(notice.recoveredOutput ?? { missing: true }) } : null
  const availableOutput = automatic?.content ? automatic : recovery && recovery.requestId === requestId ? recovery : automatic
  const outputVisible = outputVisibility?.requestId === requestId ? outputVisibility?.visible : recoveryResult !== 'restored'
  const output = outputVisible ? availableOutput : null
  const outputId = `recovered-generation-output-${storyId}`
  const recoverOutput = async (id: string) => {
    setRecovery({ requestId: id, loading: true })
    setOutputCopied('')
    try {
      const result = await readGenerationOutput(storyId, id)
      setRecovery({ requestId: id, ...(result ?? { missing: true }) })
      if (result) onOutput(id, result)
    } catch {
      setRecovery({ requestId: id })
    }
  }
  const actionClass = 'font-medium underline underline-offset-2'
  return (
    <div className="min-h-36 sm:min-h-0">
      <section data-generation-notice={phase} aria-label={t('title')}
        className={`fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 max-h-[45vh] overflow-y-auto rounded-lg border px-3 py-2.5 text-sm shadow-lg sm:static sm:shadow-none ${isReconnecting ? 'border-sky-300 bg-sky-50 text-sky-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
        <div role="status" aria-live="polite">
          <p>{t(phase === 'ready' && recoveryResult === 'restored' ? 'restoredToDraft' : message)}{(phase === 'unavailable' || uncertain) && signIn ? ` ${t('loginExpired')}` : ''}</p>
          {phase === 'ready' && recoveryResult === 'review' && <p>{t('reviewRecovery')}</p>}
          {uncertain && cancellation?.error === 'CANCELLATION_RATE_LIMITED' && <p>{t('cancelRateLimited')}</p>}
          {uncertain && cancellation?.error === 'CANCELLATION_NOT_SUPPORTED' && <p>{t('cancelUnsupported')}</p>}
          {hasProse && notice?.hasProse && <p>{t('preserved')}</p>}
          {notice?.refunded ? <p>{t('refunded')}</p> : showNotCharged ? <p>{t('notCharged')}</p> : null}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {phase === 'ready' && notice?.canRecoverOutput && requestId &&
            <button type="button" disabled={output?.loading} className={actionClass} onClick={() => {
              setOutputVisibility({ requestId, visible: !output?.content })
              if (!output?.content && !availableOutput?.content) void recoverOutput(requestId)
            }}>{t(output?.loading ? 'loadingOutput' : output?.content ? 'hideOutput' : 'recoverOutput')}</button>}
          {!isGenerating && !isCancelling && !signIn && (active?.canCancel || uncertain) &&
            <button type="button" onClick={cancel} className={actionClass}>{t(uncertain ? 'retryCancel' : 'cancel')}</button>}
          {(phase === 'unavailable' || phase === 'ready' && code === 'GENERATION_STATUS_UNAVAILABLE') && <button type="button" onClick={retryStatus} className={actionClass}>{t('recheck')}</button>}
          {helpHref && <a href={helpHref} className={actionClass}>{t(signIn ? 'signIn' : invite ? 'activateInvite' : code === 'INSUFFICIENT_CREDITS' ? 'openAccount' : 'openTerms')}</a>}
          {phase === 'ready' && code === 'CHAPTER_ALREADY_SAVED' && <button type="button" onClick={() => window.location.reload()} className={actionClass}>{t('refreshStory')}</button>}
          {requestId && <>
            <button type="button" className={actionClass} onClick={async () => {
              try {
                await navigator.clipboard.writeText(requestId)
                setCopied(requestId)
                setCopyFailed('')
              } catch { setCopyFailed(requestId) }
            }}>{copied === requestId ? t('copied') : t('copyId')}</button>
            <code aria-label={t('requestId')} className="break-all text-[11px] select-all">{requestId}</code>
            {copyFailed === requestId && <span role="status">{t('copyFailed')}</span>}
          </>}
        </div>
        {output && !output.loading && <div className="mt-2 space-y-1 text-xs" role="status">
          {output.content ? <>
            <label className="block" htmlFor={outputId}>{t(output.complete ? 'recoveredOutput' : 'recoveredPartialOutput')}</label>
            <textarea id={outputId} readOnly rows={5} value={output.content}
              className="w-full rounded border border-amber-300 bg-white p-2 text-stone-900" />
            <button type="button" className={actionClass} onClick={async () => {
              try {
                if (!output.content) return
                await navigator.clipboard.writeText(output.content)
                setOutputCopied(output.requestId)
              } catch {
                const textarea = document.getElementById(outputId)
                if (textarea instanceof HTMLTextAreaElement) { textarea.focus(); textarea.select() }
              }
            }}>{t(outputCopied === output.requestId ? 'copiedOutput' : 'copyOutput')}</button>
          </> : <p>{t(output.missing ? 'outputNotFound' : 'outputUnavailable')}</p>}
        </div>}
      </section>
    </div>
  )
}
