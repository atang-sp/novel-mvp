'use client'

import { useEffect, type RefObject } from 'react'
import type { TrialEvent } from '@/lib/trial-events'

let fallback: string | undefined
function session() {
  try {
    const key = 'trial-session'
    const value = sessionStorage.getItem(key) || crypto.randomUUID()
    sessionStorage.setItem(key, value)
    return value
  } catch {
    return fallback ??= crypto.randomUUID()
  }
}

export function track(id: string, event: TrialEvent, chapter = 0, segment = 0) {
  try {
    void fetch('/api/read/events', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: session(), story_id: id, event_type: event, chapter, segment }),
    }).catch(() => {})
  } catch { /* Reading works even when browser storage or crypto is disabled. */ }
}

export function TrialOpen({ id, gate = false }: { id: string; gate?: boolean }) {
  useEffect(() => {
    track(id, 'trial_open')
    const key = 'trial-age-' + id
    const remember = () => {
      try { sessionStorage.setItem(key, '1') } catch {}
    }
    if (gate) {
      const form = document.querySelector('.trial-reader form')
      form?.addEventListener('submit', remember)
      return () => form?.removeEventListener('submit', remember)
    }
    try {
      if (sessionStorage.getItem(key)) {
        sessionStorage.removeItem(key)
        track(id, 'age_confirmed')
      }
    } catch {}
  }, [id, gate])
  return null
}

export function useTrialProgress(id: string, chapter: number, number: number, last: boolean,
  bottom: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!number) return
    if (number === 1) track(id, 'read_start', chapter, number)
    if (number === 3) track(id, 'third_segment_reached', chapter, number)
  }, [id, chapter, number])

  useEffect(() => {
    if (!bottom.current || (number !== 1 && !last) || !window.IntersectionObserver) return
    let visible = false
    let remaining = 8000
    let since = performance.now()
    let timer: number | undefined
    let completed = false
    let ended = false
    function check() {
      if (!visible || document.hidden) return
      if (last && !ended) {
        ended = true
        track(id, 'read_end', chapter, number)
      }
      if (number === 1 && !completed && performance.now() - since >= remaining) {
        completed = true
        track(id, 'first_segment_complete', chapter, number)
      }
    }
    function resume() {
      since = performance.now()
      check()
      if (number === 1 && !completed) timer = window.setTimeout(check, Math.max(0, remaining) + 1)
    }
    function visibility() {
      if (document.hidden) {
        remaining -= performance.now() - since
        window.clearTimeout(timer)
      } else resume()
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      check()
    })
    observer.observe(bottom.current)
    if (!document.hidden) resume()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [bottom, id, chapter, number, last])
}
