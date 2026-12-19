'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { notifyCredits } from './credits-client'
import { flushGenerationEvents, reportGenerationEvent } from './generation-events-client'
import type { BrowserGenerationEvent, GenerationCancellation, StoryGenerationStatus } from './generation-status'
import { snapshotGenerationDraft, type DraftRecovery, type GenerationOutput } from './generation-draft-recovery'

type Phase = 'checking' | 'active' | 'unavailable' | 'ready'
type Attempt = { requestId: string; hasProse: boolean; code: string; confirmMissing: boolean; settled?: boolean; reconnecting?: boolean; recovery?: DraftRecovery; target?: string; fromShared?: boolean }
type Notice = { requestId?: string; hasProse: boolean; code: string; refunded?: boolean; uncharged?: boolean; reconnecting?: boolean; canRecoverOutput?: boolean; recoveredOutput?: GenerationOutput | null }
type Cancellation = { requestId: string; phase: 'sending' | 'requested' | 'uncertain'; error?: string }
export type GenerationStatusView = {
  phase: Phase
  notice: Notice | null
  active?: StoryGenerationStatus['active']
  cancellation?: Cancellation | null
  loginExpired?: boolean
}

const interrupted = 'GENERATION_CONNECTION_INTERRUPTED'
const checkInterval = 3000
const waitBeforeSlowPolling = 120_000
export const TAKEOVER_POLL_TIMEOUT_MS = 245_000
const outputRetentionMs = 7 * 24 * 60 * 60 * 1000

export type GenerationPollOutcome =
  | {
      kind: 'active'
      view: GenerationStatusView
      shouldReadOutput: boolean
      nextDelayMs: number
    }
  | {
      kind: 'timeout'
      view: GenerationStatusView
    }
  | {
      kind: 'awaiting_settlement'
      view: GenerationStatusView
      shouldReadOutput: boolean
      nextDelayMs: number
    }
  | {
      kind: 'settled'
      notice: Notice | null
      awaitingOutput: boolean
    }

export function resolveGenerationPollOutcome(params: {
  status: StoryGenerationStatus
  attempt: Attempt | null
  priorNotice: Notice | null
  cancellationAtQuery: Cancellation | null
  elapsedWaitMs: number
  hasRecoveryFor: (requestId: string, active: boolean) => boolean
  requestId?: string
}): GenerationPollOutcome {
  const { status, attempt, priorNotice, cancellationAtQuery, elapsedWaitMs, hasRecoveryFor, requestId } = params
  const cancelResult = status.attempt?.cancellation
  const cancellationNotice: Notice | undefined = cancelResult === 'cancelled' ||
    (cancelResult === 'already_settled' && Boolean(cancellationAtQuery)) ? {
      requestId, hasProse: Boolean(attempt?.requestId === requestId && attempt?.hasProse),
      code: cancelResult === 'cancelled' ? 'GENERATION_CANCELLED' : 'GENERATION_ALREADY_SETTLED',
      refunded: status.attempt?.status === 'refunded',
      canRecoverOutput: status.attempt?.status === 'succeeded',
      reconnecting: false,
    } : undefined

  if (status.active) {
    const { active } = status
    const isReconnecting = Boolean(!cancellationAtQuery && !active.cancelRequested && attempt?.reconnecting && attempt.requestId === active.id)
    if (isReconnecting && elapsedWaitMs >= TAKEOVER_POLL_TIMEOUT_MS) {
      return {
        kind: 'timeout',
        view: {
          phase: 'ready',
          notice: {
            ...attempt!,
            code: 'GENERATION_TIMEOUT',
            reconnecting: false,
          },
        },
      }
    }
    const activeNotice: Notice = {
      requestId: active.id,
      hasProse: Boolean(attempt?.requestId === active.id && attempt.hasProse),
      code: active.cancelRequested ? 'GENERATION_CANCELLING' : 'GENERATION_IN_PROGRESS',
    }
    const currentNotice: Notice = active.cancelRequested
      ? activeNotice
      : attempt
        ? { ...attempt, reconnecting: isReconnecting }
        : activeNotice
    const shouldReadOutput = !cancellationAtQuery && !active.cancelRequested && active.status === 'running' && hasRecoveryFor(active.id, true)
    const nextDelayMs = active.cancelRequested
      ? 1000
      : elapsedWaitMs >= waitBeforeSlowPolling
        ? 10_000
        : checkInterval
    return {
      kind: 'active',
      view: { phase: 'active', active, notice: currentNotice },
      shouldReadOutput,
      nextDelayMs,
    }
  }

  const attemptStatus = status.attempt?.id === attempt?.requestId ? status.attempt : null
  const awaitingSettlement = attemptStatus?.status === 'running' || attemptStatus?.status === 'reserved' || attemptStatus?.status === 'refund_pending'
  if (awaitingSettlement && attempt) {
    if (attempt.reconnecting && elapsedWaitMs >= TAKEOVER_POLL_TIMEOUT_MS) {
      return {
        kind: 'timeout',
        view: {
          phase: 'ready',
          notice: {
            ...attempt,
            code: 'GENERATION_TIMEOUT',
            reconnecting: false,
          },
        },
      }
    }
    const shouldReadOutput = Boolean(attempt.reconnecting && attemptStatus?.status === 'running' && hasRecoveryFor(attempt.requestId, true))
    return {
      kind: 'awaiting_settlement',
      view: { phase: 'checking', notice: attempt },
      shouldReadOutput,
      nextDelayMs: attempt.reconnecting ? checkInterval : 10_000,
    }
  }

  const notice: Notice | null = cancellationNotice ?? (attempt ? {
    ...attempt,
    reconnecting: false,
    code: attemptStatus?.cancellation === 'cancelled' ? 'GENERATION_CANCELLED'
      : attemptStatus?.status === 'succeeded' && [interrupted, 'GENERATION_STOPPED', 'GENERATION_TIMEOUT'].includes(attempt.code)
      ? 'GENERATION_SETTLED_AFTER_DISCONNECT'
      : ['GENERATION_IN_PROGRESS', 'REQUEST_ALREADY_RUNNING', 'REQUEST_ALREADY_PROCESSED'].includes(attempt.code)
        ? 'GENERATION_AVAILABLE' : attempt.code,
    refunded: attemptStatus?.status === 'refunded',
    uncharged: attemptStatus?.status == null,
    canRecoverOutput: attemptStatus?.status === 'succeeded',
  } : priorNotice && ['GENERATION_IN_PROGRESS', 'GENERATION_CANCELLING'].includes(priorNotice.code) ? { ...priorNotice, code: 'GENERATION_AVAILABLE', reconnecting: false } : priorNotice)

  return {
    kind: 'settled',
    notice,
    awaitingOutput: Boolean(notice?.canRecoverOutput && notice.requestId),
  }
}

export async function readGenerationOutput(storyId: string, requestId: string, signal?: AbortSignal): Promise<GenerationOutput | null> {
  const deadline = AbortSignal.timeout(5000)
  const response = await fetch(`/api/stories/${storyId}/generation-status?requestId=${encodeURIComponent(requestId)}&includeOutput=1`, {
    cache: 'no-store', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('GENERATION_OUTPUT_UNAVAILABLE')
  const result = await response.json()
  if (typeof result.content !== 'string' || typeof result.complete !== 'boolean') throw new Error('GENERATION_OUTPUT_UNAVAILABLE')
  return { content: result.content, complete: result.complete }
}

export function useGenerationStatus(storyId: string, draftStorageKey: string, initialStatus?: StoryGenerationStatus | null) {
  const storageKey = `novel-generation-attempt:${storyId}`
  const cancellationKey = `${storageKey}:cancellation`
  const recoveryKey = `${draftStorageKey}:generation-recovery`
  const hasReadyInitialStatus = Boolean(initialStatus && initialStatus.active === null && initialStatus.attempt === null)
  const cancelling = useRef<Cancellation | null>(null)
  const [cancellation, setCancellation] = useState<Cancellation | null>(null)
  const persistCancellation = useCallback((next: Cancellation | null) => {
    cancelling.current = next
    setCancellation(next)
    try {
      if (next) sessionStorage.setItem(cancellationKey, JSON.stringify(next))
      else sessionStorage.removeItem(cancellationKey)
    } catch { /* Keep the cancellation in this page. */ }
  }, [cancellationKey])

  const pending = useRef<Attempt | null>(null)
  const reading = useRef<{ controller: AbortController; requestId: string } | null>(null)
  const initial: GenerationStatusView = hasReadyInitialStatus
    ? { phase: 'ready', notice: null }
    : { phase: 'checking', notice: null }
  const [view, setView] = useState<GenerationStatusView>(initial)
  const latest = useRef<GenerationStatusView>(initial)
  const polling = useRef<{ check: () => void; pause: () => void } | null>(null)

  const publish = useCallback((next: GenerationStatusView) => {
    latest.current = next
    setView(next)
  }, [])

  const persist = useCallback((attempt: Attempt | null, start = false) => {
    const previous = pending.current
    pending.current = attempt
    try {
      if (attempt) sessionStorage.setItem(storageKey, JSON.stringify(attempt))
      else sessionStorage.removeItem(storageKey)
    } catch { /* Keep the attempt for the lifetime of this page. */ }
    try {
      const shared = JSON.parse(localStorage.getItem(recoveryKey) || 'null') as Attempt | null
      if (attempt?.recovery && attempt.target === draftStorageKey && (start || shared?.requestId === attempt.requestId)) {
        localStorage.setItem(recoveryKey, JSON.stringify(attempt))
      } else if (!attempt?.recovery && shared && shared.requestId === previous?.requestId) {
        localStorage.removeItem(recoveryKey)
      }
    } catch { /* Session recovery still works with local storage disabled. */ }
  }, [draftStorageKey, recoveryKey, storageKey])

  const begin = useCallback((requestId: string, controller: AbortController, recovery: DraftRecovery) => {
    polling.current?.pause()
    if (cancelling.current) persistCancellation(null)
    reading.current = { requestId, controller }
    persist({ requestId, hasProse: false, code: interrupted, confirmMissing: true, recovery, target: draftStorageKey }, true)
    publish({ phase: 'ready', notice: null })
  }, [draftStorageKey, persist, persistCancellation, publish])

  const proseWritten = useCallback((requestId: string, draft: DraftRecovery['expected']) => {
    const attempt = pending.current
    if (attempt?.requestId !== requestId || !attempt.recovery) return
    pending.current = { ...attempt, hasProse: true, confirmMissing: false,
      recovery: { ...attempt.recovery, expected: snapshotGenerationDraft(draft) } }
  }, [])

  const checkpoint = useCallback(() => {
    if (pending.current?.recovery) persist(pending.current)
  }, [persist])

  const forgetDraft = useCallback((id: string) => {
    const attempt = pending.current
    if (attempt?.recovery?.base.id === id) persist({ ...attempt, recovery: undefined })
  }, [persist])

  const recoveryFor = useCallback((requestId: string, active: boolean) => {
    const attempt = pending.current
    if (attempt?.requestId !== requestId || attempt.target !== draftStorageKey || !attempt.recovery ||
      !(Date.now() - attempt.recovery.startedAt < outputRetentionMs)) return
    if (attempt.fromShared) {
      if (active) return
      try {
        const shared = JSON.parse(localStorage.getItem(recoveryKey) || 'null') as Attempt | null
        if (shared?.requestId !== requestId) return
      } catch { return }
    }
    return attempt.recovery
  }, [draftStorageKey, recoveryKey])

  const provideOutput = useCallback((requestId: string, recoveredOutput: GenerationOutput) => {
    const current = latest.current
    if (current.phase === 'ready' && current.notice?.requestId === requestId) {
      publish({ ...current, notice: { ...current.notice, recoveredOutput } })
    }
  }, [publish])

  const isReading = useCallback((requestId: string) => reading.current?.requestId === requestId, [])

  const finish = useCallback((requestId: string) => {
    if (reading.current?.requestId !== requestId) return false
    reading.current = null
    if (cancelling.current) {
      polling.current?.check()
    } else {
      polling.current?.pause()
      persist(null)
    }
    reportGenerationEvent(storyId, requestId, 'browser_finished')
    return true
  }, [persist, storyId])

  const fail = useCallback((requestId: string, code: string, confirmMissing: boolean, event?: BrowserGenerationEvent) => {
    const attempt = pending.current
    if (reading.current?.requestId !== requestId || attempt?.requestId !== requestId) return
    reading.current = null
    const next = { ...attempt, code, confirmMissing: !attempt.hasProse && confirmMissing, reconnecting: false }
    persist(next)
    if (event) reportGenerationEvent(storyId, requestId, event)
    publish({ phase: 'checking', notice: next })
    polling.current?.check()
  }, [persist, publish, storyId])

  const reconnect = useCallback((requestId: string, code: string, confirmMissing: boolean) => {
    const attempt = pending.current
    if (reading.current?.requestId !== requestId || attempt?.requestId !== requestId) return
    reading.current = null
    const next: Attempt = { ...attempt, code, confirmMissing: !attempt.hasProse && confirmMissing, reconnecting: true }
    persist(next)
    reportGenerationEvent(storyId, requestId, 'browser_disconnected')
    publish({ phase: 'checking', notice: next })
    polling.current?.check()
  }, [persist, publish, storyId])

  const cancel = useCallback(async () => {
    const previous = cancelling.current
    if (previous?.phase === 'sending' || previous?.phase === 'requested' || latest.current.active?.cancelRequested) return
    const target = latest.current.active
    const requestId = target ? target.canCancel ? target.id : undefined : previous?.requestId ?? reading.current?.requestId
    if (!requestId) return
    const intent: Cancellation = { requestId, phase: 'sending' }
    polling.current?.pause()
    persistCancellation(intent)
    try {
      const response = await fetch(`/api/stories/${storyId}/generation-requests/${requestId}/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        cache: 'no-store', signal: AbortSignal.timeout(8000),
      })
      const result = await response.json() as GenerationCancellation & { error?: string }
      if (cancelling.current !== intent) return
      if (!response.ok || result.requestId !== requestId) {
        persistCancellation({ requestId, phase: 'uncertain', error: result.error })
      } else if (['requested', 'cancelled', 'already_settled'].includes(result.result)) {
        // Keep the target through the following status refresh, including when the stream is still open.
        persistCancellation({ requestId, phase: 'requested' })
      } else {
        persistCancellation({ requestId, phase: 'uncertain' })
      }
    } catch {
      if (cancelling.current === intent) persistCancellation({ requestId, phase: 'uncertain' })
    } finally {
      polling.current?.check()
    }
  }, [persistCancellation, storyId])

  const check = useCallback(() => polling.current?.check(), [])
  const canGenerate = useCallback(() => latest.current.phase === 'ready', [])

  useEffect(() => {
    let hasStoredRecovery = false
    try {
      const savedCancellation = JSON.parse(sessionStorage.getItem(cancellationKey) || 'null') as Cancellation | null
      if (savedCancellation?.requestId) {
        hasStoredRecovery = true
        persistCancellation({
          ...savedCancellation,
          phase: savedCancellation.phase === 'sending' ? 'uncertain' : savedCancellation.phase,
        })
      }
      let stored = JSON.parse(sessionStorage.getItem(storageKey) || 'null') as Attempt | null
      if (!stored?.requestId) {
        const shared = JSON.parse(localStorage.getItem(recoveryKey) || 'null') as Attempt | null
        if (shared?.requestId && shared.recovery && Date.now() - shared.recovery.startedAt < outputRetentionMs) {
          stored = { ...shared, fromShared: true }
        } else if (shared) localStorage.removeItem(recoveryKey)
      }
      if (stored?.requestId) {
        hasStoredRecovery = true
        pending.current = stored
        publish({ phase: 'checking', notice: stored })
      }
    } catch { /* No recoverable attempt. */ }

    let timer: number | undefined
    let inFlight: AbortController | undefined
    let waitStarted: number | undefined
    let missingSince: number | undefined
    let missingRequest: string | undefined
    let retriedOutput: string | undefined
    let resumedRequestId: string | undefined
    const pause = () => {
      window.clearTimeout(timer)
      inFlight?.abort()
      inFlight = undefined
    }
    const query = async () => {
      const stream = reading.current
      const reconcilingStream = Boolean(stream && stream.requestId === resumedRequestId && !cancelling.current)
      if (document.hidden || (stream && !reconcilingStream && !cancelling.current) || (reconcilingStream && inFlight)) return
      pause()
      const controller = new AbortController()
      inFlight = controller
      let attempt = pending.current
      const cancellationAtQuery = cancelling.current
      const requestId = cancellationAtQuery?.requestId ?? (reconcilingStream ? stream?.requestId
        : latest.current.active?.cancelRequested ? latest.current.active.id : attempt?.requestId)
      let loginExpired = false
      try {
        const suffix = requestId ? `?requestId=${encodeURIComponent(requestId)}` : ''
        const response = await fetch(`/api/stories/${storyId}/generation-status${suffix}`, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        })
        loginExpired = response.status === 401
        if (!response.ok) throw new Error('GENERATION_STATUS_UNAVAILABLE')
        const status = await response.json() as StoryGenerationStatus
        if (status.active === undefined || status.attempt === undefined) throw new Error('GENERATION_STATUS_UNAVAILABLE')
        if (controller.signal.aborted) return
        if (reconcilingStream && stream && reading.current === stream) {
          const state = status.attempt?.id === stream.requestId ? status.attempt.status : null
          if (state !== 'succeeded' && state !== 'refunded' && state !== 'failed') {
            // Resuming a hidden page must not abort a model request that is still producing text.
            timer = window.setTimeout(() => void query(), checkInterval)
            return
          }
          reading.current = null
          resumedRequestId = undefined
          attempt = pending.current
          stream.controller.abort()
        }
        const cancelResult = status.attempt?.cancellation
        const cancellationNotice: Notice | undefined = cancelResult === 'cancelled' ||
          (cancelResult === 'already_settled' && Boolean(cancellationAtQuery)) ? {
            requestId, hasProse: Boolean(attempt?.requestId === requestId && attempt?.hasProse),
            code: cancelResult === 'cancelled' ? 'GENERATION_CANCELLED' : 'GENERATION_ALREADY_SETTLED',
            refunded: status.attempt?.status === 'refunded',
            canRecoverOutput: status.attempt?.status === 'succeeded',
          } : undefined
        if (cancellationAtQuery && cancelling.current === cancellationAtQuery) {
          if (cancelResult === 'cancelled' || cancelResult === 'already_settled') {
            persistCancellation(null)
          } else if (status.active && status.active.id !== requestId) {
            persistCancellation(null)
          } else if (status.active?.cancelRequested && cancellationAtQuery.phase !== 'requested') {
            persistCancellation({ requestId: cancellationAtQuery.requestId, phase: 'requested' })
          }
        }
        if (status.active) {
          missingSince = undefined
          waitStarted ??= Date.now()
          const previousOutput = latest.current.active?.id === status.active.id ? latest.current.notice?.recoveredOutput : undefined
          const outcome = resolveGenerationPollOutcome({
            status,
            attempt,
            priorNotice: latest.current.notice,
            cancellationAtQuery,
            elapsedWaitMs: Date.now() - waitStarted,
            hasRecoveryFor: (id, isActive) => Boolean(!reading.current && recoveryFor(id, isActive)),
            requestId,
          })
          if (outcome.kind === 'timeout') {
            waitStarted = undefined
            persist(null)
            publish(outcome.view)
            return
          }
          if (outcome.kind === 'active') {
            publish({ ...outcome.view, notice: outcome.view.notice ? { ...outcome.view.notice, recoveredOutput: previousOutput } : outcome.view.notice })
            if (outcome.shouldReadOutput) {
              const output = await readGenerationOutput(storyId, status.active.id, controller.signal).catch(() => undefined)
              if (controller.signal.aborted) return
              if (output && outcome.view.notice) {
                publish({ ...outcome.view, notice: { ...outcome.view.notice, recoveredOutput: output } })
              }
            }
            timer = window.setTimeout(() => void query(), outcome.nextDelayMs)
            return
          }
        }
        if (reading.current) {
          publish({ phase: 'ready', notice: cancellationNotice ?? latest.current.notice })
          if (cancelling.current?.phase === 'requested') timer = window.setTimeout(() => void query(), 1000)
          return
        }
        if (attempt?.confirmMissing && !status.attempt && !cancelling.current) {
          if (missingRequest !== attempt.requestId) missingSince = undefined
          missingRequest = attempt.requestId
          missingSince ??= Date.now()
          const delay = checkInterval - (Date.now() - missingSince)
          if (delay > 0) {
            publish({ phase: 'checking', notice: attempt })
            timer = window.setTimeout(() => void query(), delay)
            return
          }
        }
        const priorNotice = latest.current.notice
        const priorPhase = latest.current.phase
        const attemptStatus = status.attempt?.id === attempt?.requestId ? status.attempt : null
        const awaitingSettlementNow = attemptStatus?.status === 'running' || attemptStatus?.status === 'reserved' || attemptStatus?.status === 'refund_pending'
        if (awaitingSettlementNow) {
          waitStarted ??= Date.now()
        }
        const outcome = resolveGenerationPollOutcome({
          status,
          attempt,
          priorNotice,
          cancellationAtQuery,
          elapsedWaitMs: waitStarted === undefined ? 0 : Date.now() - waitStarted,
          hasRecoveryFor: (id, isActive) => Boolean(!reading.current && recoveryFor(id, isActive)),
          requestId,
        })
        if (outcome.kind === 'timeout') {
          waitStarted = undefined
          missingSince = undefined
          persist(null)
          publish(outcome.view)
          return
        }
        if (outcome.kind === 'awaiting_settlement') {
          missingSince = undefined
          const previousOutput = priorNotice?.requestId === attempt?.requestId ? priorNotice?.recoveredOutput : undefined
          const waitingNotice = outcome.view.notice ? { ...outcome.view.notice, recoveredOutput: previousOutput } : outcome.view.notice
          publish({ ...outcome.view, notice: waitingNotice })
          if (outcome.shouldReadOutput && attempt) {
            const output = await readGenerationOutput(storyId, attempt.requestId, controller.signal).catch(() => undefined)
            if (controller.signal.aborted) return
            if (output && waitingNotice) {
              publish({ ...outcome.view, notice: { ...waitingNotice, recoveredOutput: output } })
            }
          }
          timer = window.setTimeout(() => void query(), outcome.nextDelayMs)
          return
        }
        if (waitStarted !== undefined || (attempt && !attempt.settled)) notifyCredits('settled')
        waitStarted = undefined
        missingSince = undefined
        let notice: Notice | null = outcome.kind === 'settled' ? outcome.notice : null
        if (notice?.canRecoverOutput && notice.requestId) {
          const cached = priorPhase === 'ready' && priorNotice?.requestId === notice.requestId ? priorNotice.recoveredOutput : undefined
          // Try the existing request before re-enabling generation. A transient read failure leaves the manual recovery action available.
          if (cached === undefined) publish({ phase: 'checking', notice })
          const recoveredOutput = cached === undefined
            ? await readGenerationOutput(storyId, notice.requestId, controller.signal).catch(() => undefined)
            : cached
          if (controller.signal.aborted) return
          notice = { ...notice, recoveredOutput }
        }
        // Retain the request reference after reconciliation so a reload can still recover its text.
        persist(notice?.canRecoverOutput && notice.requestId ? {
          ...(pending.current?.requestId === notice.requestId ? pending.current : undefined),
          requestId: notice.requestId, code: notice.code, hasProse: notice.hasProse, confirmMissing: false, settled: true, reconnecting: false,
        } : null)
        publish({ phase: 'ready', notice })
        if (cancelling.current?.phase === 'requested') timer = window.setTimeout(() => void query(), 1000)
        else if (notice?.canRecoverOutput && notice.requestId && notice.recoveredOutput === undefined && retriedOutput !== notice.requestId) {
          retriedOutput = notice.requestId
          timer = window.setTimeout(() => void query(), checkInterval)
        }
      } catch {
        if (!controller.signal.aborted) {
          if (!reconcilingStream || !reading.current) publish({ phase: 'unavailable', notice: attempt ?? latest.current.notice, loginExpired })
          if (!loginExpired && (cancelling.current || attempt)) {
            timer = window.setTimeout(() => void query(), cancelling.current || attempt?.reconnecting ? checkInterval : 10_000)
          }
        }
      } finally {
        if (inFlight === controller) inFlight = undefined
      }
    }

    const leave = () => {
      const current = reading.current
      if (!current) return
      reading.current = null
      reportGenerationEvent(storyId, current.requestId, 'browser_left')
      current.controller.abort()
    }
    const refresh = () => {
      if (document.hidden) {
        resumedRequestId = reading.current?.requestId
        pause()
        return
      }
      void query()
      flushGenerationEvents()
    }
    const refreshVisibility = () => {
      if (!document.hidden) resumedRequestId = reading.current?.requestId
      refresh()
    }
    polling.current = { check: () => void query(), pause }
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', refreshVisibility)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', refreshVisibility)
    if (hasStoredRecovery || !hasReadyInitialStatus) {
      refresh()
    } else {
      flushGenerationEvents()
    }
    return () => {
      pause()
      leave()
      polling.current = null
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', refreshVisibility)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', refreshVisibility)
    }
  }, [cancellationKey, hasReadyInitialStatus, persist, persistCancellation, publish, recoveryFor, recoveryKey, storageKey, storyId])

  const controls = useMemo(() => ({ begin, proseWritten, checkpoint, forgetDraft, recoveryFor, provideOutput, isReading, finish, fail, reconnect, cancel, check, canGenerate }),
    [begin, proseWritten, checkpoint, forgetDraft, recoveryFor, provideOutput, isReading, finish, fail, reconnect, cancel, check, canGenerate])
  return [{ ...view, cancellation }, controls] as const
}
