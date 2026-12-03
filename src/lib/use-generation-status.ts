'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { notifyCredits } from './credits-client'
import { flushGenerationEvents, reportGenerationEvent } from './generation-events-client'
import type { BrowserGenerationEvent, StoryGenerationStatus } from './generation-status'

type Phase = 'checking' | 'active' | 'unavailable' | 'ready'
type Attempt = { requestId: string; hasProse: boolean; code: string; confirmMissing: boolean }
type Notice = { requestId?: string; hasProse: boolean; code: string; refunded?: boolean }
export type GenerationStatusView = { phase: Phase; notice: Notice | null; loginExpired?: boolean }

const interrupted = 'GENERATION_CONNECTION_INTERRUPTED'
const checkInterval = 3000
const waitBeforeSlowPolling = 120_000

export function useGenerationStatus(storyId: string) {
  const storageKey = `novel-generation-attempt:${storyId}`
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
    reading.current = { requestId, controller }
    persist({ requestId, hasProse: false, code: interrupted, confirmMissing: true })
    publish({ phase: 'ready', notice: null })
  }, [persist, publish])

  const proseWritten = useCallback((requestId: string) => {
    const attempt = pending.current
    if (attempt?.requestId === requestId && !attempt.hasProse) {
      persist({ ...attempt, hasProse: true, confirmMissing: false })
    }
  }, [persist])

  const finish = useCallback((requestId: string) => {
    if (reading.current?.requestId !== requestId) return false
    reading.current = null
    persist(null)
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

  const stop = useCallback(() => {
    const current = reading.current
    if (!current) return
    fail(current.requestId, 'GENERATION_STOPPED', true, 'browser_stopped')
    current.controller.abort()
  }, [fail])

  const check = useCallback(() => polling.current?.check(), [])
  const canGenerate = useCallback(() => latest.current.phase === 'ready', [])

  useEffect(() => {
    try {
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
      if (reading.current || document.hidden) return
      pause()
      const controller = new AbortController()
      inFlight = controller
      const attempt = pending.current
      let loginExpired = false
      try {
        const suffix = attempt ? `?requestId=${encodeURIComponent(attempt.requestId)}` : ''
        const response = await fetch(`/api/stories/${storyId}/generation-status${suffix}`, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        })
        loginExpired = response.status === 401
        if (!response.ok) throw new Error('GENERATION_STATUS_UNAVAILABLE')
        const status = await response.json() as StoryGenerationStatus
        if (status.active === undefined || status.attempt === undefined) throw new Error('GENERATION_STATUS_UNAVAILABLE')
        if (controller.signal.aborted) return
        if (status.active) {
          missingSince = undefined
          waitStarted ??= Date.now()
          publish({ phase: 'active', notice: attempt ?? { requestId: status.active.id, hasProse: false, code: 'GENERATION_IN_PROGRESS' } })
          const delay = Date.now() - waitStarted >= waitBeforeSlowPolling ? 10_000 : checkInterval
          timer = window.setTimeout(() => void query(), delay)
          return
        }
        if (attempt?.confirmMissing && !status.attempt) {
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
        if (waitStarted !== undefined || attempt) notifyCredits('settled')
        waitStarted = undefined
        missingSince = undefined
        const priorNotice = latest.current.notice
        const notice = attempt ? {
          ...attempt,
          code: status.attempt?.status === 'succeeded' && [interrupted, 'GENERATION_STOPPED'].includes(attempt.code)
            ? 'GENERATION_SETTLED_AFTER_DISCONNECT'
            : ['GENERATION_IN_PROGRESS', 'REQUEST_ALREADY_RUNNING', 'REQUEST_ALREADY_PROCESSED'].includes(attempt.code)
              ? 'GENERATION_AVAILABLE' : attempt.code,
          refunded: status.attempt?.status === 'refunded',
        } : priorNotice?.code === 'GENERATION_IN_PROGRESS' ? { ...priorNotice, code: 'GENERATION_AVAILABLE' } : priorNotice
        persist(null)
        publish({ phase: 'ready', notice })
      } catch {
        if (!controller.signal.aborted) publish({ phase: 'unavailable', notice: attempt ?? latest.current.notice, loginExpired })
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
  }, [persist, publish, storageKey, storyId])

  const controls = useMemo(() => ({ begin, proseWritten, finish, fail, stop, check, canGenerate }),
    [begin, proseWritten, finish, fail, stop, check, canGenerate])
  return [view, controls] as const
}
