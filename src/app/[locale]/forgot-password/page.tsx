import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Mail } from 'lucide-react'
import { requestPasswordReset } from '../login/actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export const dynamic = 'force-dynamic'

export default async function ForgotPasswordPage() {
  const t = await getTranslations('ForgotPassword')
  const locale = await getLocale()
  return (
    <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-stone-200 bg-white p-6 shadow-xl shadow-stone-900/5 sm:p-8">
        <Link href="/login" className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-stone-900">
          <ArrowLeft className="h-3.5 w-3.5" /> {t('backToLogin')}
        </Link>
        <div className="space-y-2 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-stone-900 text-white">
            <Mail className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold text-stone-900">{t('title')}</h1>
          <p className="text-sm leading-relaxed text-stone-600">{t('description')}</p>
        </div>
        <form action={requestPasswordReset} className="space-y-4">
          <input type="hidden" name="locale" value={locale} />
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-xs font-medium text-stone-700">{t('email')}</Label>
            <Input id="email" name="email" type="email" required placeholder="author@example.com"
              className="h-11 border-stone-200 bg-stone-50/70 text-sm focus:bg-white" />
          </div>
          <button type="submit"
            className="h-11 w-full rounded-xl bg-stone-900 text-sm font-semibold text-white transition-colors hover:bg-stone-800">
            {t('submit')}
          </button>
        </form>
      </div>
    </div>
  )
}
