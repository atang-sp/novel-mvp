'use client'

import { useEffect, useRef, useState } from 'react'

export type StreamSmootherOptions = {
  baseCharsPerSec?: number
  catchupWindowMs?: number
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function snapCodePointEnd(text: string, index: number): number {
  if (index <= 0) return 0
  if (index >= text.length) return text.length
  if (isHighSurrogate(text.charCodeAt(index - 1)) && isLowSurrogate(text.charCodeAt(index))) {
    return index + 1
  }
  return index
}

function firstCodePointEnd(text: string, start: number): number {
  if (start >= text.length) return text.length
  return snapCodePointEnd(text, start + 1)
}

export function createStreamSmoother(options: StreamSmootherOptions = {}) {
  const baseCharsPerSec = Math.max(1, options.baseCharsPerSec ?? 50)
  const catchupWindowMs = Math.max(50, options.catchupWindowMs ?? 420)

  let targetText = ''
  let revealedLength = 0
  let carry = 0
  let lastTickMs: number | null = null
  let wasActive = false
  let revealedSinceStart = 0

  const currentSlice = () => targetText.slice(0, revealedLength)

  const snapToEnd = (nextText: string) => {
    targetText = nextText
    revealedLength = nextText.length
    carry = 0
    lastTickMs = null
    revealedSinceStart = 0
    return targetText
  }

  return {
    update(nextText: string, active: boolean, bypass = false): string {
      if (!active || bypass) {
        wasActive = false
        return snapToEnd(nextText)
      }

      const previousText = targetText
      if (!wasActive) {
        wasActive = true
        revealedSinceStart = 0
        carry = 0
        lastTickMs = null
        // Preserve already-present draft text immediately without re-typing.
        if (nextText.length <= revealedLength || !nextText.startsWith(previousText)) {
          return snapToEnd(nextText)
        }
        targetText = nextText
        if (revealedLength < targetText.length) {
          revealedLength = firstCodePointEnd(targetText, revealedLength)
          revealedSinceStart = 1
        }
        return currentSlice()
      }

      if (nextText.length < revealedLength || !nextText.startsWith(previousText.slice(0, revealedLength))) {
        return snapToEnd(nextText)
      }

      targetText = nextText
      if (nextText.length === revealedLength) {
        carry = 0
        lastTickMs = null
        return currentSlice()
      }

      if (revealedSinceStart === 0 && revealedLength < targetText.length) {
        revealedLength = firstCodePointEnd(targetText, revealedLength)
        revealedSinceStart = 1
      }

      return currentSlice()
    },

    tick(nowMs: number): string {
      if (revealedLength >= targetText.length) {
        carry = 0
        lastTickMs = null
        return targetText
      }
      const dtSec = lastTickMs === null ? 0.016 : Math.min(0.1, Math.max(0, (nowMs - lastTickMs) / 1000))
      lastTickMs = nowMs
      const backlog = targetText.length - revealedLength
      const charsPerSec = Math.max(baseCharsPerSec, (backlog * 1000) / catchupWindowMs)
      carry += charsPerSec * dtSec
      const whole = Math.floor(carry)
      if (whole <= 0) return currentSlice()
      carry -= whole
      revealedLength = snapCodePointEnd(targetText, Math.min(targetText.length, revealedLength + whole))
      revealedSinceStart += whole
      if (revealedLength >= targetText.length) {
        carry = 0
        lastTickMs = null
      }
      return currentSlice()
    },

    flush(): string {
      return snapToEnd(targetText)
    },

    hasPending(): boolean {
      return revealedLength < targetText.length
    },

    get current(): string {
      return currentSlice()
    },

    get target(): string {
      return targetText
    },
  }
}

export function useSmoothedStream(targetText: string, active: boolean): string {
  const smootherRef = useRef<ReturnType<typeof createStreamSmoother> | null>(null)
  if (!smootherRef.current) {
    smootherRef.current = createStreamSmoother()
  }

  const [bypass, setBypass] = useState(false)
  const [, setFrame] = useState(0)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null
    const sync = () => {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      setBypass(Boolean(media?.matches || hidden))
    }
    sync()
    media?.addEventListener?.('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      media?.removeEventListener?.('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  const smoother = smootherRef.current
  const shouldBypass = !active || bypass
  const immediate = smoother.update(targetText, active, shouldBypass)
  const hasPending = active && !shouldBypass && smoother.hasPending()

  useEffect(() => {
    if (!hasPending || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return
    }
    let rafId = 0
    const step = (now: number) => {
      const before = smoother.current
      const after = smoother.tick(now)
      if (after !== before) {
        setFrame(tick => tick + 1)
      }
      if (smoother.hasPending()) {
        rafId = window.requestAnimationFrame(step)
      }
    }
    rafId = window.requestAnimationFrame(step)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [hasPending, smoother, targetText])

  return shouldBypass ? targetText : immediate
}
