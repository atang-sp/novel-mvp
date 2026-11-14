'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import TagStoryForm from './TagStoryForm'
import QuickStoryForm from './QuickStoryForm'
import AdvancedStoryForm from './AdvancedStoryForm'

type Mode = 'tag' | 'quick' | 'advanced'

export default function StorySetupForm() {
  const t = useTranslations('StorySetupForm')
  const [mode, setMode] = useState<Mode>('tag')

  const tabs: { id: Mode; label: string; desc: string }[] = [
    { id: 'tag', label: t('tagTab'), desc: t('quickModeDesc') },
    { id: 'quick', label: t('quickTab'), desc: t('quickModeDesc') },
    { id: 'advanced', label: t('advancedTab'), desc: t('advancedModeDesc') },
  ]

  return (
    <div className="space-y-8">
      <div role="tablist" aria-label={t('modeSelection')} className="flex flex-wrap gap-2">
        {tabs.map(tab => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={mode === tab.id}
            onClick={() => setMode(tab.id)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              mode === tab.id
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {mode === 'tag' && <TagStoryForm />}
      {mode === 'quick' && <QuickStoryForm />}
      {mode === 'advanced' && <AdvancedStoryForm />}
    </div>
  )
}
