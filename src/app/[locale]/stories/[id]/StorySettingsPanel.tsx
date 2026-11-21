'use client'

import { useEffect, useState } from 'react'
import { BookOpen, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

type ReviewPreferences = { reviewPreferences: string; reviewPreferencesVersion: number }

export default function StorySettingsPanel({ storyId, initialPremise, initialOutline, onClose, onLorebook, onReviewPreferencesVersion }: {
  storyId: string
  initialPremise: string
  initialOutline: string
  onClose: () => void
  onLorebook: () => void
  onReviewPreferencesVersion: (version: number) => void
}) {
  const t = useTranslations('StorySettingsPanel')
  const [settings, setSettings] = useState({ premise: initialPremise, outline: initialOutline })
  const [error, setError] = useState(false)
  const [savedPreferences, setSavedPreferences] = useState<ReviewPreferences | null>(null)
  const [preferenceDraft, setPreferenceDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'failed' | 'conflict' | null>(null)
  const settingsUrl = `/api/stories/${storyId}/settings`

  useEffect(() => {
    const controller = new AbortController()
    fetch(settingsUrl, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Settings unavailable')
        return response.json() as Promise<{ premise: string; outline: string } & ReviewPreferences>
      })
      .then(value => {
        if (controller.signal.aborted) return
        setSettings({ premise: value.premise, outline: value.outline })
        setSavedPreferences(value)
        setPreferenceDraft(value.reviewPreferences)
        onReviewPreferencesVersion(value.reviewPreferencesVersion)
        setError(false)
      })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [settingsUrl, onReviewPreferencesVersion])

  const savePreferences = async () => {
    if (!savedPreferences || saving) return
    setSaving(true)
    setSaveStatus(null)
    try {
      const response = await fetch(settingsUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewPreferences: preferenceDraft,
          reviewPreferencesVersion: savedPreferences.reviewPreferencesVersion,
        }),
      })
      if (!response.ok && response.status !== 409) throw new Error('Settings unavailable')
      const value = await response.json() as ReviewPreferences
      setSavedPreferences(value)
      onReviewPreferencesVersion(value.reviewPreferencesVersion)
      if (response.ok) setPreferenceDraft(value.reviewPreferences)
      setSaveStatus(response.ok ? 'saved' : 'conflict')
    } catch {
      setSaveStatus('failed')
    } finally {
      setSaving(false)
    }
  }

  return <div className="fixed inset-0 z-[60] flex justify-end bg-black/45" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <aside role="dialog" aria-modal="true" aria-label={t('title')} className="flex h-full w-full max-w-xl flex-col bg-white text-stone-900 shadow-2xl">
      <div className="flex items-center justify-between border-b px-5 py-4">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="rounded-lg p-2 hover:bg-stone-100"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-6 overflow-y-auto p-5">
        {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('refreshFailed')}</p>}
        <section className="space-y-3">
          <label htmlFor="story-review-preferences" className="block text-sm font-semibold">{t('reviewPreferences')}</label>
          <p id="story-review-preferences-hint" className="text-sm text-stone-600">{t('reviewPreferencesHint')}</p>
          <Textarea id="story-review-preferences" aria-describedby="story-review-preferences-hint" rows={4}
            value={preferenceDraft} maxLength={4000} disabled={!savedPreferences || saving}
            placeholder={t('reviewPreferencesPlaceholder')} onChange={event => {
              setPreferenceDraft(event.target.value)
              if (saveStatus !== 'conflict') setSaveStatus(null)
            }} />
          <Button type="button" size="sm"
            disabled={!savedPreferences || saving || preferenceDraft.trim() === savedPreferences.reviewPreferences}
            onClick={() => void savePreferences()}>{t(saving ? 'savingReviewPreferences' : 'saveReviewPreferences')}</Button>
          {saveStatus === 'saved' && <p role="status" className="text-sm text-emerald-700">{t('reviewPreferencesSaved')}</p>}
          {saveStatus === 'failed' && <p role="alert" className="text-sm text-rose-700">{t('reviewPreferencesFailed')}</p>}
          {saveStatus === 'conflict' && <div role="alert" className="space-y-2 text-sm text-amber-900">
            <p>{t('reviewPreferencesConflict')}</p>
            <blockquote className="whitespace-pre-wrap break-words rounded bg-amber-50 p-3">{savedPreferences?.reviewPreferences || t('reviewPreferencesEmpty')}</blockquote>
          </div>}
        </section>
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
