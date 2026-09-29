'use client'

import TagStoryForm from './TagStoryForm'
import { useTranslations } from 'next-intl'

export default function StorySetupForm() {
  // const t = useTranslations('StorySetupForm')
  
  return (
    <div className="space-y-8">
      {/* 
        Temporarily hiding mode selection tabs to strongly recommend Tag Wizard mode.
        <div role="tablist" aria-label={t('modeSelection')} className="flex flex-wrap gap-2">...</div>
      */}
      <TagStoryForm />
    </div>
  )
}
