'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { createStoryForGeneration } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

export default function AdvancedStoryForm() {
  const locale = useLocale()
  const t = useTranslations('AdvancedStoryForm')
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (!String(data.get('premise') || '').trim()) {
      setError(t('requiredPrompt'))
      return
    }
    if (!String(data.get('title') || '').trim()) data.set('title', t('defaultTitle'))
    setPending(true)
    setError('')
    try {
      const result = await createStoryForGeneration(data)
      if ('error' in result) throw new Error(result.error)
      router.push(`/stories/${result.id}?init=multi`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('createError'))
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
      <input type="hidden" name="creationMode" value="advanced" />
      <input type="hidden" name="language" value={locale} />
      <div className="space-y-2">
        <h2 className="text-lg font-bold">{t('heading')}</h2>
        <p className="text-sm text-stone-600">{t('description')}</p>
      </div>
      <label className="block space-y-2 text-sm font-medium">
        {t('prompt')}
        <Textarea name="premise" maxLength={20000} rows={10} placeholder={t('backgroundPlaceholder')} />
      </label>
      <label className="block space-y-2 text-sm font-medium">
        {t('title')}
        <Input name="title" maxLength={160} placeholder={t('titlePlaceholder')} />
      </label>
      <label className="block space-y-2 text-sm font-medium">
        {t('storyLength')}
        <select name="storyLength" className="w-full rounded-lg border border-stone-300 p-3" defaultValue="long">
          <option value="long">{t('lengthLong')}</option>
          <option value="short">{t('lengthShort')}</option>
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!pending && <><CreateStorySubmit /><p className="text-center text-xs text-stone-500">{t('costHint')}</p></>}
      {pending && <p role="status">{t('creating')}</p>}
    </form>
  )
}
