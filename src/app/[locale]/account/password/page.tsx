import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Lock } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { updatePassword } from '../../login/actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export const dynamic = 'force-dynamic'

export default async function AccountPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; error?: string; message?: string }>
}) {
  const locale = await getLocale()
  const t = await getTranslations('AccountPassword')
  const query = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/password`)}`)

  return (
    <div className="mx-auto flex min-h-[calc(100vh-8rem)] max-w-md items-center px-4 py-12">
      <div className="w-full space-y-5 rounded-2xl border border-stone-200 bg-white p-6 shadow-xl shadow-stone-900/5 sm:p-8">
        <Link href="/account" className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-stone-900">
          <ArrowLeft className="h-3.5 w-3.5" /> {t('backToAccount')}
        </Link>
        <div className="space-y-2 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-stone-900 text-white">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold text-stone-900">{t('title')}</h1>
          <p className="text-sm leading-relaxed text-stone-600">
            {query.mode === 'reset' ? t('resetDescription') : t('description')}
          </p>
        </div>
        <form action={updatePassword} className="space-y-4">
          <input type="hidden" name="locale" value={locale} />
          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-xs font-medium text-stone-700">{t('newPassword')}</Label>
            <Input id="password" name="password" type="password" required minLength={8}
              className="h-11 border-stone-200 bg-stone-50/70 text-sm focus:bg-white" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password_confirm" className="text-xs font-medium text-stone-700">{t('confirmPassword')}</Label>
            <Input id="password_confirm" name="password_confirm" type="password" required minLength={8}
              className="h-11 border-stone-200 bg-stone-50/70 text-sm focus:bg-white" />
          </div>
          {query.error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700" role="alert">{query.error}</div>
          )}
          {query.message && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700" role="status">{query.message}</div>
          )}
          <button type="submit"
            className="h-11 w-full rounded-xl bg-stone-900 text-sm font-semibold text-white transition-colors hover:bg-stone-800">
            {t('submit')}
          </button>
        </form>
        <p className="text-center text-[11px] leading-relaxed text-stone-500">{t('hint')}</p>
      </div>
    </div>
  )
}
