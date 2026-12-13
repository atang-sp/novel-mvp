import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'

export default async function Footer() {
  const t = await getTranslations('Footer')
  return (
    <footer className="site-footer w-full border-t border-stone-200/60 bg-[#faf9f6] py-8 text-stone-500 text-xs mt-auto">
      <div className="mx-auto flex max-w-5xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-2">
          <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="font-medium text-stone-700">{t('engine')}</span>
          <span className="text-stone-300">·</span>
          <span>{t('continuity')}</span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-stone-400">
          <span>{t('draftProtection')}</span>
          <span>·</span>
          <span>{t('refunds')}</span>
          <span>·</span>
          <a
            href="https://atang-sp.run.place"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-amber-800 transition-colors underline underline-offset-2"
          >
            {t('forum')}
          </a>
          <span>·</span>
          <Link href="/privacy" className="hover:text-amber-800 transition-colors underline underline-offset-2">
            {t('privacy')}
          </Link>
          <span>·</span>
          <span>{t('copyright')}</span>
        </div>
      </div>
    </footer>
  )
}
