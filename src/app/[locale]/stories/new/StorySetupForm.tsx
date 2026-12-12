'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import QuickStartForm from './QuickStartForm'
import TagStoryForm from './TagStoryForm'
import AdvancedStoryForm from './AdvancedStoryForm'

type Mode = 'quick-start' | 'tag' | 'advanced'

export default function StorySetupForm() {
  const t = useTranslations('StorySetupForm')
  const [mode, setMode] = useState<Mode>('quick-start')

  const tabs: { id: Mode; label: string; desc: string }[] = [
    { id: 'quick-start', label: t('quickStartTab'), desc: t('quickStartDesc') },
    { id: 'tag', label: t('tagTab'), desc: t('quickModeDesc') },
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

      <div hidden={mode !== 'quick-start'}><QuickStartForm /></div>
      <div hidden={mode !== 'tag'}><TagStoryForm /></div>
      <div hidden={mode !== 'advanced'}><AdvancedStoryForm /></div>
    </div>
  )
}
