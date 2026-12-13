import { Link } from '@/i18n/routing'
import { ShieldCheck } from 'lucide-react'
import { getTranslations } from 'next-intl/server'

export default async function AgeGate({ id, locale, chapter, trial }: {
  id: string; locale: string; chapter?: number; trial?: boolean
}) {
  const t = await getTranslations({ locale, namespace: 'PublicSharePage' })
  return <div className="mx-auto max-w-lg space-y-6 pt-16 text-center"><ShieldCheck className="mx-auto h-12 w-12 text-amber-700"/><h1 className="text-2xl font-bold">{t('ageTitle')}</h1><p className="text-sm leading-relaxed text-stone-600">{t('ageDescription')}</p><form action={`/api/share/${id}/age-confirmation`} method="post"><input type="hidden" name="locale" value={locale}/>{trial && <input type="hidden" name="trial" value="1"/>}{chapter && <input type="hidden" name="chapter" value={chapter}/>}<button className="rounded-xl bg-stone-900 px-6 py-3 text-sm font-semibold text-white">{t('ageConfirm')}</button></form><Link href="/" className="block text-sm text-stone-500">{t('leave')}</Link></div>
}
