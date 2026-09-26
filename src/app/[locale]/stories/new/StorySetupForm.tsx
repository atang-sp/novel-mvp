'use client'

import { useState } from 'react'
import AdvancedStoryForm from './AdvancedStoryForm'
import QuickStoryForm from './QuickStoryForm'
import { useTranslations } from 'next-intl'

export default function StorySetupForm() {
  const t = useTranslations('StorySetupForm')
  const [mode, setMode] = useState<'quick' | 'advanced'>('quick')
  return (
    <div className="space-y-8">
      <div role="tablist" aria-label={t('modeSelection')} className="flex gap-2">
        <button type="button" role="tab" aria-selected={mode === 'quick'} onClick={() => setMode('quick')} className={`rounded-lg px-5 py-2 ${mode === 'quick' ? 'bg-stone-900 text-white' : 'bg-white text-stone-700'}`}>{t('quickTab')}</button>
        <button type="button" role="tab" aria-selected={mode === 'advanced'} onClick={() => setMode('advanced')} className={`rounded-lg px-5 py-2 ${mode === 'advanced' ? 'bg-stone-900 text-white' : 'bg-white text-stone-700'}`}>{t('advancedTab')}</button>
      </div>
      {mode === 'quick' ? <QuickStoryForm /> : <AdvancedStoryForm />}
    </div>
  )
}
