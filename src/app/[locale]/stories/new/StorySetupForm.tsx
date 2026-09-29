'use client'

import { useState } from 'react'
import AdvancedStoryForm from './AdvancedStoryForm'
import QuickStoryForm from './QuickStoryForm'
import TagStoryForm from './TagStoryForm'
import { useTranslations } from 'next-intl'

export default function StorySetupForm() {
  const t = useTranslations('StorySetupForm')
  const [mode, setMode] = useState<'tag' | 'quick' | 'advanced'>('tag')
  return (
    <div className="space-y-8">
      <div role="tablist" aria-label={t('modeSelection')} className="flex flex-wrap gap-2">
        <button type="button" role="tab" aria-selected={mode === 'tag'} onClick={() => setMode('tag')} className={`rounded-lg px-5 py-2 ${mode === 'tag' ? 'bg-stone-900 text-white' : 'bg-white text-stone-700'}`}>{t('tagTab')}</button>
        <button type="button" role="tab" aria-selected={mode === 'quick'} onClick={() => setMode('quick')} className={`rounded-lg px-5 py-2 ${mode === 'quick' ? 'bg-stone-900 text-white' : 'bg-white text-stone-700'}`}>{t('quickTab')}</button>
        <button type="button" role="tab" aria-selected={mode === 'advanced'} onClick={() => setMode('advanced')} className={`rounded-lg px-5 py-2 ${mode === 'advanced' ? 'bg-stone-900 text-white' : 'bg-white text-stone-700'}`}>{t('advancedTab')}</button>
      </div>
      {mode === 'tag' && <TagStoryForm />}
      {mode === 'quick' && <QuickStoryForm />}
      {mode === 'advanced' && <AdvancedStoryForm />}
    </div>
  )
}
