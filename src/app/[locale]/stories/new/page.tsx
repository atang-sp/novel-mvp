import StorySetupForm from './StorySetupForm'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Sparkles } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'

export const dynamic = 'force-dynamic'

export default async function NewStoryPage() {
  const t = await getTranslations('NewStoryPage')
  const locale = await getLocale()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/stories/new`)}`)
  const { data: balance } = await supabase.from('user_balances').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!balance) redirect(`/${locale}/activate?next=${encodeURIComponent(`/${locale}/stories/new`)}`)
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* 顶部返回与页面主标题 */}
      <div className="space-y-4">
        <div>
          <Link
            href="/stories"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-stone-900 transition-colors px-2.5 py-1 -ml-2.5 rounded-lg hover:bg-stone-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {t('backToLibrary')}
          </Link>
        </div>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-300/70 bg-amber-50/80 px-3 py-1 text-xs font-medium text-amber-900">
            <Sparkles className="h-3 w-3 text-amber-600" />
            <span>{t('wizardBadge')}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-stone-900">
            {t('title')}
          </h1>
          <p className="text-sm sm:text-base text-stone-600 max-w-2xl leading-relaxed">
            {t('description')}
          </p>
        </div>
      </div>

      {/* 创作表单向导主体 */}
      <StorySetupForm />
    </div>
  )
}
