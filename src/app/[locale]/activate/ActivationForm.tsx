'use client'

import { KeyRound } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { activateAccount } from './actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export default function ActivationForm({ next, errorMessage }: { next: string; errorMessage?: string }) {
  const locale = useLocale()
  const t = useTranslations('Activation')
  return (
    <div className="w-full max-w-md space-y-5 rounded-2xl border border-amber-200 bg-white p-6 shadow-xl shadow-stone-900/5">
      <div className="space-y-2 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-600 to-stone-900 text-white">
          <KeyRound className="h-5 w-5" />
        </div>
        <h1 className="text-xl font-bold text-stone-900">{t('title')}</h1>
        <p className="text-sm leading-relaxed text-stone-600">{t('description')}</p>
      </div>
      <form action={activateAccount} className="space-y-4">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={next} />
        <div className="space-y-1.5">
          <Label htmlFor="invite_code" className="text-xs font-medium text-stone-700">{t('code')}</Label>
          <Input
            id="invite_code"
            name="invite_code"
            autoComplete="off"
            autoFocus
            required
            className="h-11 border-amber-200 bg-amber-50/50 font-mono text-sm uppercase tracking-wider focus:border-amber-500 focus:bg-white"
            placeholder={t('placeholder')}
          />
        </div>
        {errorMessage && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs leading-relaxed text-red-700" role="alert">
            {errorMessage}
          </div>
        )}
        <button
          type="submit"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-stone-900 text-sm font-semibold text-white transition-colors hover:bg-stone-800"
        >
          <KeyRound className="h-4 w-4" />
          {t('activate')}
        </button>
      </form>
      <p className="text-center text-[11px] leading-relaxed text-stone-500">{t('privacy')}</p>
    </div>
  )
}
