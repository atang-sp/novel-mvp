'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { notifyCredits } from './credits-client'
import { flushGenerationEvents, reportGenerationEvent } from './generation-events-client'
import type { BrowserGenerationEvent, GenerationCancellation, StoryGenerationStatus } from './generation-status'

type Phase = 'checking' | 'active' | 'unavailable' | 'ready'
type Attempt = { requestId: string; hasProse: boolean; code: string; confirmMissing: boolean; settled?: boolean }
type RecoveredOutput = { content: string; complete: boolean }
type Notice = { requestId?: string; hasProse: boolean; code: string; refunded?: boolean; uncharged?: boolean; canRecoverOutput?: boolean; recoveredOutput?: RecoveredOutput | null }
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

export async function readGenerationOutput(storyId: string, requestId: string, signal?: AbortSignal): Promise<RecoveredOutput | null> {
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

export function useGenerationStatus(storyId: string) {
  const storageKey = `novel-generation-attempt:${storyId}`
  const cancellationKey = `${storageKey}:cancellation`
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
  const initial: GenerationStatusView = { phase: 'checking', notice: null }
  const [view, setView] = useState<GenerationStatusView>(initial)
  const latest = useRef<GenerationStatusView>(initial)
  const polling = useRef<{ check: () => void; pause: () => void } | null>(null)

  const publish = useCallback((next: GenerationStatusView) => {
    latest.current = next
    setView(next)
  }, [])

  const persist = useCallback((attempt: Attempt | null) => {
    pending.current = attempt
    try {
      if (attempt) sessionStorage.setItem(storageKey, JSON.stringify(attempt))
      else sessionStorage.removeItem(storageKey)
    } catch { /* Keep the attempt for the lifetime of this page. */ }
  }, [storageKey])

  const begin = useCallback((requestId: string, controller: AbortController) => {
    polling.current?.pause()
    if (cancelling.current) persistCancellation(null)
    reading.current = { requestId, controller }
    persist({ requestId, hasProse: false, code: interrupted, confirmMissing: true })
    publish({ phase: 'ready', notice: null })
  }, [persist, persistCancellation, publish])

  const proseWritten = useCallback((requestId: string) => {
    const attempt = pending.current
    if (attempt?.requestId === requestId && !attempt.hasProse) {
      persist({ ...attempt, hasProse: true, confirmMissing: false })
    }
  }, [persist])

  const finish = useCallback((requestId: string) => {
    if (reading.current?.requestId !== requestId) return false
    reading.current = null
    if (cancelling.current) {
      polling.current?.check()
    } else {
      persist(null)
    }
    reportGenerationEvent(storyId, requestId, 'browser_finished')
    return true
  }, [persist, storyId])

  const fail = useCallback((requestId: string, code: string, confirmMissing: boolean, event?: BrowserGenerationEvent) => {
    const attempt = pending.current
    if (reading.current?.requestId !== requestId || attempt?.requestId !== requestId) return
    reading.current = null
    const next = { ...attempt, code, confirmMissing: !attempt.hasProse && confirmMissing }
    persist(next)
    if (event) reportGenerationEvent(storyId, requestId, event)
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
    try {
      const savedCancellation = JSON.parse(sessionStorage.getItem(cancellationKey) || 'null') as Cancellation | null
      if (savedCancellation?.requestId) persistCancellation({
        ...savedCancellation,
        phase: savedCancellation.phase === 'sending' ? 'uncertain' : savedCancellation.phase,
      })
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || 'null') as Attempt | null
      if (stored?.requestId) {
        pending.current = stored
        publish({ phase: 'checking', notice: stored })
      }
    } catch { /* No recoverable attempt. */ }

    let timer: number | undefined
    let inFlight: AbortController | undefined
    let waitStarted: number | undefined
    let missingSince: number | undefined
    let missingRequest: string | undefined
    const pause = () => {
      window.clearTimeout(timer)
      inFlight?.abort()
      inFlight = undefined
    }
    const query = async () => {
      if ((reading.current && !cancelling.current) || document.hidden) return
      pause()
      const controller = new AbortController()
      inFlight = controller
      const attempt = pending.current
      const cancellationAtQuery = cancelling.current
      const requestId = cancellationAtQuery?.requestId ?? (latest.current.active?.cancelRequested ? latest.current.active.id : attempt?.requestId)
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
          const { active } = status
          const activeNotice = {
            requestId: active.id, hasProse: Boolean(attempt?.requestId === active.id && attempt.hasProse),
            code: active.cancelRequested ? 'GENERATION_CANCELLING' : 'GENERATION_IN_PROGRESS',
          }
          publish({ phase: 'active', active, notice: active.cancelRequested ? activeNotice : attempt ?? activeNotice })
          const delay = status.active.cancelRequested ? 1000
            : Date.now() - waitStarted >= waitBeforeSlowPolling ? 10_000 : checkInterval
          timer = window.setTimeout(() => void query(), delay)
          return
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
        if (waitStarted !== undefined || (attempt && !attempt.settled)) notifyCredits('settled')
        waitStarted = undefined
        missingSince = undefined
        const priorNotice = latest.current.notice
        const attemptStatus = status.attempt?.id === attempt?.requestId ? status.attempt : null
        let notice: Notice | null = cancellationNotice ?? (attempt ? {
          ...attempt,
          code: attemptStatus?.cancellation === 'cancelled' ? 'GENERATION_CANCELLED'
            : attemptStatus?.status === 'succeeded' && [interrupted, 'GENERATION_STOPPED', 'GENERATION_TIMEOUT'].includes(attempt.code)
            ? 'GENERATION_SETTLED_AFTER_DISCONNECT'
            : ['GENERATION_IN_PROGRESS', 'REQUEST_ALREADY_RUNNING', 'REQUEST_ALREADY_PROCESSED'].includes(attempt.code)
              ? 'GENERATION_AVAILABLE' : attempt.code,
          refunded: attemptStatus?.status === 'refunded',
          uncharged: attemptStatus?.status == null,
          canRecoverOutput: attemptStatus?.status === 'succeeded',
        } : priorNotice && ['GENERATION_IN_PROGRESS', 'GENERATION_CANCELLING'].includes(priorNotice.code) ? { ...priorNotice, code: 'GENERATION_AVAILABLE' } : priorNotice)
        if (notice?.canRecoverOutput && notice.requestId) {
          const cached = priorNotice?.requestId === notice.requestId ? priorNotice.recoveredOutput : undefined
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
          requestId: notice.requestId, code: notice.code, hasProse: notice.hasProse, confirmMissing: false, settled: true,
        } : null)
        publish({ phase: 'ready', notice })
        if (cancelling.current?.phase === 'requested') timer = window.setTimeout(() => void query(), 1000)
      } catch {
        if (!controller.signal.aborted) {
          publish({ phase: 'unavailable', notice: attempt ?? latest.current.notice, loginExpired })
          if (!loginExpired && (cancelling.current || attempt)) {
            timer = window.setTimeout(() => void query(), cancelling.current ? checkInterval : 10_000)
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
      if (document.hidden) { pause(); return }
      void query()
      flushGenerationEvents()
    }
    polling.current = { check: () => void query(), pause }
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', refresh)
    refresh()
    return () => {
      pause()
      leave()
      polling.current = null
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [cancellationKey, persist, persistCancellation, publish, storageKey, storyId])

  const controls = useMemo(() => ({ begin, proseWritten, finish, fail, cancel, check, canGenerate }),
    [begin, proseWritten, finish, fail, cancel, check, canGenerate])
  return [{ ...view, cancellation }, controls] as const
}
