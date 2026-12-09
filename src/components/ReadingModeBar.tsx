'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { ChevronLeft, ChevronRight, Minimize2 } from 'lucide-react'

type Theme = 'paper' | 'eye' | 'night'
type FontSize = 'sm' | 'base' | 'lg'

interface ReadingModeBarProps {
  chapter: number
  total: number
  onExit: () => void
  onPrev: () => void
  onNext: () => void
  prevDisabled: boolean
  nextDisabled: boolean
  theme?: Theme
  fontSize?: FontSize
  onThemeChange?: (theme: Theme) => void
  onFontSizeChange?: (size: FontSize) => void
  exitLabel: string
}

const AUTO_HIDE_MS = 3000

export default function ReadingModeBar({
  chapter,
  total,
  onExit,
  onPrev,
  onNext,
  prevDisabled,
  nextDisabled,
  theme,
  fontSize,
  onThemeChange,
  onFontSizeChange,
  exitLabel,
}: ReadingModeBarProps) {
  const [visible, setVisible] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const resetTimer = useCallback(() => {
    setVisible(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setVisible(false), AUTO_HIDE_MS)
  }, [])

  useEffect(() => {
    resetTimer()
    const events = ['mousemove', 'touchstart', 'scroll', 'keydown'] as const
    for (const ev of events) window.addEventListener(ev, resetTimer, { passive: true })
    return () => {
      for (const ev of events) window.removeEventListener(ev, resetTimer)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [resetTimer])

  const themeButton = (value: Theme, bg: string, activeBorder: string, inactiveBorder: string, title: string) => (
    <button
      type="button"
      onClick={() => onThemeChange?.(value)}
      title={title}
      className={`h-5 w-5 rounded-full ${bg} border ${theme === value ? `${activeBorder} ring-1 ${activeBorder.replace('border-', 'ring-')}` : inactiveBorder}`}
    />
  )

  const fontButton = (value: FontSize, label: string) => (
    <button
      type="button"
      onClick={() => onFontSizeChange?.(value)}
      className={`px-1.5 py-0.5 rounded ${fontSize === value ? 'bg-white/30 font-bold' : 'opacity-70 hover:opacity-100'}`}
    >
      {label}
    </button>
  )

  return (
    <div
      className={`fixed bottom-6 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2 rounded-full border border-stone-200/60 bg-stone-900/80 px-4 py-2 text-white shadow-xl backdrop-blur-md transition-opacity duration-500 ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
      onMouseEnter={() => { if (timer.current) clearTimeout(timer.current); setVisible(true) }}
      onMouseLeave={resetTimer}
    >
      {/* Exit */}
      <button
        type="button"
        onClick={onExit}
        title={exitLabel}
        className="flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium hover:bg-white/15 transition-colors"
      >
        <Minimize2 className="h-3.5 w-3.5" />
      </button>

      <span className="h-4 w-px bg-white/20" />

      {/* Chapter navigation */}
      <button type="button" disabled={prevDisabled} onClick={onPrev} className="rounded-full p-1 hover:bg-white/15 disabled:opacity-30 transition-colors">
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="min-w-[3.5rem] text-center text-xs tabular-nums">{chapter} / {total}</span>
      <button type="button" disabled={nextDisabled} onClick={onNext} className="rounded-full p-1 hover:bg-white/15 disabled:opacity-30 transition-colors">
        <ChevronRight className="h-4 w-4" />
      </button>

      {/* Theme + font controls (optional) */}
      {onThemeChange && (
        <>
          <span className="h-4 w-px bg-white/20" />
          <div className="flex items-center gap-1">
            {themeButton('paper', 'bg-[#fffdf9]', 'border-amber-500', 'border-stone-500', 'Paper')}
            {themeButton('eye', 'bg-[#e8f3e6]', 'border-emerald-500', 'border-emerald-800', 'Eye comfort')}
            {themeButton('night', 'bg-[#1c1917]', 'border-amber-400', 'border-stone-700', 'Night')}
          </div>
        </>
      )}
      {onFontSizeChange && (
        <>
          <span className="h-4 w-px bg-white/20" />
          <div className="flex items-center gap-0.5 text-xs">
            {fontButton('sm', 'A-')}
            {fontButton('base', 'A')}
            {fontButton('lg', 'A+')}
          </div>
        </>
      )}
    </div>
  )
}
