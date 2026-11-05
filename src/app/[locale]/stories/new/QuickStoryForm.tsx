'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { getQuickStoryPresets } from '@/lib/quick-story-presets'
import { createStoryForGeneration } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

export default function QuickStoryForm() {
  const locale = useLocale()
  const t = useTranslations('QuickStoryForm')
  const router = useRouter()
  const { pairings, styles, elements } = getQuickStoryPresets(locale)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      const result = await createStoryForGeneration(new FormData(event.currentTarget))
      if ('error' in result) throw new Error(result.error)
      router.push(`/stories/${result.id}?init=multi`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('createError'))
      setPending(false)
    }
  }

  return <form onSubmit={submit} className="space-y-5 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
    <input type="hidden" name="creationMode" value="quick" />
    <input type="hidden" name="language" value={locale} />
    <h2 className="text-lg font-bold">{t('title')}</h2>
    <p className="text-sm text-stone-600">{t('description')}</p>
    <label className="block space-y-2 text-sm font-medium">{t('pairing')}
      <select name="pairingId" className="w-full rounded-lg border border-stone-300 p-3" required>{pairings.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
    </label>
    <label className="block space-y-2 text-sm font-medium">{t('style')}
      <select name="styleId" className="w-full rounded-lg border border-stone-300 p-3" required>{styles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
    </label>
    <label className="block space-y-2 text-sm font-medium">{t('storyLength') || '篇幅'}
      <select name="storyLength" className="w-full rounded-lg border border-stone-300 p-3" required>
        <option value="long">{t('lengthLong') || '长篇小说 (细致铺垫，节奏缓慢)'}</option>
        <option value="short">{t('lengthShort') || '短篇小说 (直入主题，节奏紧凑)'}</option>
      </select>
    </label>
    <fieldset className="block space-y-2 text-sm font-medium">
      <legend>{t('elements') || '涉及到的元素'}</legend>
      <div className="grid grid-cols-2 gap-2 mt-2">
        {elements.map(item => (
          <label key={item.id} className="flex items-center space-x-2 bg-stone-50 p-2 rounded-lg border border-stone-200">
            <input type="checkbox" name="elementIds" value={item.id} className="rounded text-amber-600 focus:ring-amber-500 w-4 h-4" />
            <span className="text-stone-700">{item.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
    <label className="block space-y-2 text-sm font-medium">{t('bookTitle')}<Input name="title" maxLength={160} placeholder={t('titlePlaceholder')} /></label>
    <label className="block space-y-2 text-sm font-medium">{t('notes')}<Textarea name="notes" maxLength={12000} rows={4} placeholder={t('notesPlaceholder')} /></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!pending && <><CreateStorySubmit /><p className="text-center text-xs text-stone-500">{t('costHint')}</p></>}
    {pending && <p role="status">{t('creating')}</p>}
  </form>
}
