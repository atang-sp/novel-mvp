'use client'

import { useEffect, useState } from 'react'
import { BookOpen, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

export default function StorySettingsPanel({ storyId, initialPremise, initialOutline, onClose, onLorebook }: {
  storyId: string
  initialPremise: string
  initialOutline: string
  onClose: () => void
  onLorebook: () => void
}) {
  const t = useTranslations('StorySettingsPanel')
  const [settings, setSettings] = useState({ premise: initialPremise, outline: initialOutline })
  const [error, setError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/stories/${storyId}/settings`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Settings unavailable')
        return response.json() as Promise<{ premise: string; outline: string }>
      })
      .then(value => { setSettings(value); setError(false) })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [storyId])

  return <div className="fixed inset-0 z-[60] flex justify-end bg-black/45" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <aside role="dialog" aria-modal="true" aria-label={t('title')} className="flex h-full w-full max-w-xl flex-col bg-white text-stone-900 shadow-2xl">
      <div className="flex items-center justify-between border-b px-5 py-4">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="rounded-lg p-2 hover:bg-stone-100"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-6 overflow-y-auto p-5">
        {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('refreshFailed')}</p>}
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t('premise')}</h3>
          <div className="whitespace-pre-wrap break-words rounded-xl border bg-stone-50 p-4 text-sm leading-7">{settings.premise || t('empty')}</div>
        </section>
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t('outline')}</h3>
          <div className="whitespace-pre-wrap break-words rounded-xl border bg-stone-50 p-4 text-sm leading-7">{settings.outline || t('emptyOutline')}</div>
        </section>
        <Button type="button" variant="outline" onClick={onLorebook}><BookOpen className="mr-2 h-4 w-4" />{t('openLorebook')}</Button>
      </div>
    </aside>
  </div>
}
