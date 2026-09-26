'use client'

import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'

export default function CreateStorySubmit() {
  const t = useTranslations('CreateStorySubmit')
  return (
    <div className="space-y-4 pt-2">
      <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
        <input name="adult_terms" value="2026-09-21" required type="checkbox" className="mt-0.5" />
        <span>{t('adultTerms')}</span>
      </label>
      <Button
        type="submit"
        className="w-full h-13 py-3.5 text-base font-semibold shadow-lg shadow-amber-600/10 bg-stone-900 hover:bg-stone-800 text-stone-100 rounded-xl transition-all active:scale-[0.99] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
      >
            <Sparkles aria-hidden="true" className="h-5 w-5 text-amber-400" />
            <span>{t('submit')}</span>
      </Button>
    </div>
  )
}
