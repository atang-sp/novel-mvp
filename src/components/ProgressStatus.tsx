'use client'

import { useEffect, useState } from 'react'
import { BookOpen, PenLine } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

export default function ProgressStatus({ label, hint, compact = false, activeText = false }: { label: string; hint: string; compact?: boolean; activeText?: boolean }) {
  const locale = useLocale()
  const t = useTranslations('ProgressStatus')
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="chapter-enter relative overflow-hidden rounded-xl border border-amber-100 bg-gradient-to-br from-amber-50 to-white p-5 text-sm text-stone-600">
      {!compact && <div aria-hidden="true" className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-amber-700 shadow-sm">
        <BookOpen className="writing-book h-8 w-8" />
        <PenLine className="writing-pen absolute -right-1 -top-1 h-5 w-5" />
      </div>}
      <div role="status" className="flex items-center gap-2 font-medium text-stone-800">
        <span>{label}</span>
        <span aria-hidden="true" className="flex gap-1">
          {[0, 1, 2].map(index => <span key={index} className="writing-dot h-1 w-1 rounded-full bg-amber-600" style={{ animationDelay: `${index * 0.2}s` }} />)}
        </span>
      </div>
      <p className="mt-2">{hint}</p>
      <p className="mt-1 text-xs text-stone-500" aria-live="off">{activeText ? t('generated') : t('waiting')} {seconds.toLocaleString(locale)} {t('seconds')}</p>
      <div aria-hidden="true" className="mt-4 h-1 overflow-hidden rounded-full bg-amber-100">
        <div className="writing-sweep h-full w-1/3 rounded-full bg-amber-400" />
      </div>
      {seconds >= 30 && !activeText && (
        <p role="status" className="mt-2 text-amber-700">
          {t('longWait')}
        </p>
      )}
    </div>
  )
}
