'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { createStoryForGeneration } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { getTagCategories } from '@/lib/tag-story-presets'

export default function TagStoryForm() {
  const locale = useLocale()
  const t = useTranslations('QuickStoryForm') // Reuse some general translations like title placeholder
  const wizard = useTranslations('TagWizard')
  const tagCategories = getTagCategories(locale)
  const router = useRouter()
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

  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({})
  const [customOpen, setCustomOpen] = useState<Record<string, boolean>>({})

  const toggleTag = (id: string, multiSelect: boolean, categoryOptions: ReturnType<typeof getTagCategories>[number]['options']) => {
    if (multiSelect) {
      setSelectedTags(prev => prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id])
    } else {
      const otherOptionIds = categoryOptions.map(o => o.id).filter(oId => oId !== id)
      setSelectedTags(prev => [...prev.filter(t => !otherOptionIds.includes(t)), id])
    }
  }

  const toggleCustom = (categoryId: string) => {
    setCustomOpen(prev => {
      const next = { ...prev, [categoryId]: !prev[categoryId] }
      if (!next[categoryId]) setCustomTexts(p => { const n = { ...p }; delete n[categoryId]; return n })
      return next
    })
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
      <input type="hidden" name="creationMode" value="tag" />
      <input type="hidden" name="language" value={locale} />
      {selectedTags.map(tagId => (
        <input key={tagId} type="hidden" name="tagIds" value={tagId} />
      ))}
      {Object.entries(customTexts).map(([catId, text]) => (
        text.trim() ? <input key={`ct_${catId}`} type="hidden" name={`customTag_${catId}`} value={text} /> : null
      ))}

      <div className="space-y-2">
        <h2 className="text-lg font-bold">{wizard('title')}</h2>
        <p className="text-sm text-stone-600">{wizard('description')}</p>
      </div>

      <div className="space-y-8 mt-6">
        {tagCategories.map(category => (
          <fieldset key={category.id} className="block space-y-3">
            <div>
              <legend className="text-base font-bold text-stone-900">{category.label}</legend>
              {category.description && <p className="text-sm text-stone-500">{category.description}</p>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {category.options.map(option => {
                const isSelected = selectedTags.includes(option.id);
                return (
                  <label key={option.id} className={`relative flex cursor-pointer rounded-lg border p-4 items-start gap-3 transition-colors ${isSelected ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-500' : 'border-stone-200 bg-stone-50 hover:bg-amber-50/50 hover:border-amber-200'}`}>
                    <div className="flex h-5 items-center mt-0.5">
                      <input
                        type={category.multiSelect ? "checkbox" : "radio"}
                        name={`ui_fake_${category.id}`}
                        checked={isSelected}
                        onChange={() => toggleTag(option.id, category.multiSelect ?? false, category.options)}
                        className="h-4 w-4 rounded-sm border-stone-300 text-amber-600 focus:ring-amber-600"
                      />
                    </div>
                    <div className="flex flex-col">
                      <span className="text-sm font-semibold text-stone-900">{option.label}</span>
                    </div>
                  </label>
                )
              })}
              <button
                type="button"
                onClick={() => toggleCustom(category.id)}
                className={`relative flex cursor-pointer rounded-lg border p-4 items-center gap-3 transition-colors text-left ${customOpen[category.id] ? 'bg-violet-50 border-violet-500 ring-1 ring-violet-500' : 'border-dashed border-stone-300 bg-white hover:bg-violet-50/50 hover:border-violet-300'}`}
              >
                <span className="text-lg leading-none">{customOpen[category.id] ? '−' : '+'}</span>
                <span className="text-sm font-semibold text-stone-700">{wizard('custom')}</span>
              </button>
            </div>
            {customOpen[category.id] && (
              <Textarea
                value={customTexts[category.id] || ''}
                onChange={e => setCustomTexts(prev => ({ ...prev, [category.id]: e.target.value }))}
                maxLength={2000}
                rows={3}
                placeholder={wizard('customPlaceholder')}
                className="mt-2"
              />
            )}
          </fieldset>
        ))}
      </div>

      <div className="pt-6 border-t border-stone-100 space-y-5">
        <label className="block space-y-2 text-sm font-medium">
          {t('bookTitle')}
          <Input name="title" maxLength={160} placeholder={t('titlePlaceholder')} />
        </label>

        <label className="block space-y-2 text-sm font-medium">
          {t('storyLength')}
          <select name="storyLength" className="w-full rounded-lg border border-stone-300 p-3" required>
            <option value="long">{t('lengthLong')}</option>
            <option value="short">{t('lengthShort')}</option>
          </select>
        </label>

        <label className="block space-y-2 text-sm font-medium">
          {t('notes')}
          <Textarea name="notes" maxLength={12000} rows={4} placeholder={wizard('notesPlaceholder')} />
        </label>
      </div>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {!pending && (
        <>
          <CreateStorySubmit />
          <p className="text-center text-xs text-stone-500">{t('costHint')}</p>
        </>
      )}

      {pending && <p role="status">{t('creating')}</p>}
    </form>
  )
}
