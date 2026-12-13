import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { ArrowLeft, ShieldCheck } from 'lucide-react'

export const dynamic = 'force-static'

export default async function PrivacyPage() {
  const t = await getTranslations('PrivacyPage')
  const sections = t.raw('sections') as { title: string; body: string }[]
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-10 sm:px-6">
      <Link href="/stories" className="inline-flex items-center gap-2 text-sm text-stone-500 hover:text-stone-900">
        <ArrowLeft className="h-4 w-4" /> {t('back')}
      </Link>
      <header className="space-y-3 border-b border-stone-200 pb-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
          <ShieldCheck className="h-3.5 w-3.5" /> {t('badge')}
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-stone-900">{t('title')}</h1>
        <p className="text-sm leading-relaxed text-stone-600">{t('intro')}</p>
        <p className="text-xs text-stone-400">{t('updated')}</p>
      </header>
      <div className="space-y-6">
        {sections.map((section, index) => (
          <section key={section.title} className="space-y-2">
            <h2 className="text-lg font-semibold text-stone-900">{index + 1}. {section.title}</h2>
            <p className="text-sm leading-7 text-stone-700">{section.body}</p>
          </section>
        ))}
      </div>
    </div>
  )
}
