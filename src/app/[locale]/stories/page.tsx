import { createClient } from '@/utils/supabase/server'
import { Link } from '@/i18n/routing'
import { BookOpen, Feather, Plus, Sparkles } from 'lucide-react'
import StoryCard from './StoryCard'
import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'

export default async function StoriesPage() {
  const t = await getTranslations('StoriesPage')
  const locale = await getLocale()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [{ data: stories, error }, { data: balance }] = await Promise.all([
    supabase
      .from('stories')
      .select('id, title, premise, long_term_outline, is_public, updated_at, story_segments!story_segments_story_id_fkey(count)')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false }),
    supabase
      .from('user_balances')
      .select('credits, total_consumed')
      .eq('user_id', user.id)
      .single()
  ])

  if (error) {
    console.error('[stories.list]', error.message, { code: error.code })
    return (
      <div className="max-w-5xl mx-auto px-4 py-12">
        <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center space-y-4 shadow-sm">
          <h2 className="text-xl font-bold text-stone-900">{t('loadErrorTitle')}</h2>
          <p className="text-sm text-stone-500">{t('loadError')}</p>
          <p className="text-xs text-stone-400">{t('errorCode', { code: error.code || 'unknown' })}</p>
          <div className="pt-2">
            <Link href="/stories" className="inline-flex items-center gap-1 text-sm font-medium text-amber-800 hover:underline">
              {t('reload')}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const totalChapters = (stories || []).reduce((total, story) => total + (story.story_segments?.[0]?.count ?? 0), 0)
  const remainingCredits = balance?.credits ?? 0

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* 头部标题与新建按钮 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-stone-900">
            {t('title')}
          </h1>
          <p className="mt-1.5 text-xs sm:text-sm text-stone-500">
            {t('description')}
          </p>
        </div>
        <div>
          <Link
            href="/stories/new"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-stone-800 transition-all hover:scale-[1.02]"
          >
            <Plus className="h-4 w-4" />
            {t('newStory')}
          </Link>
        </div>
      </div>

      {/* Bento Grid 统计卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* 卡片 1: 创作总本数 */}
        <div className="rounded-2xl border border-stone-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-stone-500">{t('projects')}</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-700">
              <BookOpen className="h-4 w-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-extrabold text-stone-900 tracking-tight">{stories?.length || 0}</span>
            <span className="text-xs font-normal text-stone-400">{t('books')}</span>
          </div>
        </div>

        {/* 卡片 2: 章节产出 */}
        <div className="rounded-2xl border border-stone-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-stone-500">{t('chapters')}</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-700">
              <Feather className="h-4 w-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-extrabold text-stone-900 tracking-tight">{totalChapters}</span>
            <span className="text-xs font-normal text-stone-400">{t('chapterUnit')}</span>
          </div>
        </div>

        {/* 卡片 3: 创作额度 (琥珀金高亮, 可点击) */}
        <Link href="/account" className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/90 to-amber-100/40 p-5 sm:p-6 shadow-xs space-y-3 hover:shadow-md transition-shadow block">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-amber-900">{t('availableCredits')}</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-200/60 text-amber-800">
              <Sparkles className="h-4 w-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold text-amber-950 tracking-tight">{remainingCredits}</span>
              <span className="text-xs font-medium text-amber-800">{t('generations')}</span>
            </div>
            {balance?.total_consumed ? (
              <span className="text-[11px] text-amber-700/80">{t('used', { count: balance.total_consumed.toLocaleString(locale) })}</span>
            ) : null}
          </div>
        </Link>
      </div>

      {/* 小说列表 / 空状态 */}
      {!stories || stories.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-stone-300 bg-white/60 p-12 sm:p-16 text-center space-y-5">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-800 border border-amber-200/60">
            <BookOpen className="h-7 w-7" />
          </div>
          <div className="space-y-1.5 max-w-sm mx-auto">
            <h3 className="text-lg font-bold text-stone-900">{t('emptyTitle')}</h3>
            <p className="text-xs sm:text-sm text-stone-500 leading-relaxed">
              {t('emptyDescription')}
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/stories/new"
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-6 py-3 text-sm font-semibold text-white hover:bg-stone-800 shadow-sm transition-all hover:scale-105"
            >
              <Sparkles className="h-4 w-4 text-amber-400" />
              {t('createFirst')}
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs font-medium text-stone-400">
            <span>{t('works', { count: stories.length.toLocaleString(locale) })}</span>
            <span>{t('sortUpdated')}</span>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {stories.map((story) => (
              <StoryCard key={story.id} story={{ ...story, chapterCount: story.story_segments?.[0]?.count ?? 0 }} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
