import { createClient } from '@/utils/supabase/server'
import { Link } from '@/i18n/routing'
import { ArrowRight, BookOpen, Dices, Plus, Sparkles } from 'lucide-react'
import StoryCard from './StoryCard'
import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'

function extractPreviewText(content: string | null | undefined, maxLen = 100): string {
  if (!content) return ''
  const trimmed = content.trim()
  if (trimmed.length <= maxLen) return trimmed
  return '…' + trimmed.slice(-maxLen).replace(/^[^\n]*\n/, '')
}

export default async function StoriesPage() {
  const t = await getTranslations('StoriesPage')
  const locale = await getLocale()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: stories, error } = await supabase
    .from('stories')
    .select('id, title, premise, long_term_outline, is_public, updated_at, story_segments!story_segments_story_id_fkey(count)')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })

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

  const storyList = stories || []
  const latestStoryId = storyList[0]?.id
  let latestContent: string | null = null
  let latestSequence = 0
  if (latestStoryId) {
    try {
      const { data: segs } = await supabase
        .from('story_segments')
        .select('content, sequence')
        .eq('story_id', latestStoryId)
        .order('sequence', { ascending: false })
      const seg = segs?.[0]
      if (seg) {
        latestContent = seg.content || null
        latestSequence = seg.sequence || 0
      }
    } catch { /* gracefully degrade — preview is optional */ }
  }
  const enrichedStories = storyList.map((story, idx) => ({
    ...story,
    chapterCount: (story.story_segments?.[0]?.count ?? 0) as number,
    latestContent: idx === 0 ? latestContent : null,
    latestSequence: idx === 0 ? latestSequence : 0,
  }))

  const totalChapters = enrichedStories.reduce((sum, s) => sum + s.chapterCount, 0)
  const latestStory = enrichedStories[0] || null

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* 空状态 */}
      {enrichedStories.length === 0 ? (
        <div className="space-y-8">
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
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <Link
                href="/stories/new"
                className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-6 py-3 text-sm font-semibold text-white hover:bg-stone-800 shadow-sm transition-all hover:scale-105"
              >
                <Sparkles className="h-4 w-4 text-amber-400" />
                {t('createFirst')}
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {/* 继续上次的故事 — 突出最近阅读 */}
          {latestStory && (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold text-stone-500">{t('continueReading')}</h2>
              <Link
                href={`/stories/${latestStory.id}${latestStory.chapterCount === 0 ? '?init=multi' : ''}`}
                className="group block rounded-2xl border border-stone-200/80 bg-white p-5 sm:p-6 shadow-xs hover:shadow-lg hover:-translate-y-0.5 transition-all"
              >
                <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b from-amber-600 via-stone-800 to-amber-900 rounded-l-2xl" style={{ position: 'absolute' }} />
                <div className="space-y-3 relative">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-bold text-stone-900 group-hover:text-amber-900 transition-colors truncate">
                      {latestStory.title}
                    </h3>
                    <span className="shrink-0 inline-flex items-center gap-1 text-sm font-semibold text-amber-800">
                      {t('continueBtn')} <ArrowRight className="h-4 w-4" />
                    </span>
                  </div>
                  {latestStory.latestContent ? (
                    <p className="text-sm text-stone-600 leading-relaxed line-clamp-3 font-serif">
                      {extractPreviewText(latestStory.latestContent)}
                    </p>
                  ) : (
                    <p className="text-sm text-stone-400">{t('waitingFirst')}</p>
                  )}
                  <div className="flex items-center gap-3 text-xs text-stone-400">
                    {latestStory.latestSequence > 0 && (
                      <span>{t('chapterProgress', { chapter: latestStory.latestSequence.toString() })}</span>
                    )}
                    <span>{t('updated', { date: new Intl.DateTimeFormat(locale).format(new Date(latestStory.updated_at)) })}</span>
                  </div>
                </div>
              </Link>
            </section>
          )}

          {/* 新故事入口 */}
          <div className="flex items-center gap-3">
            <Link
              href="/stories/new"
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-stone-800 transition-all hover:scale-[1.02]"
            >
              <Plus className="h-4 w-4" />
              {t('newStory')}
            </Link>
            <Link
              href="/stories/new"
              className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-medium text-stone-600 hover:bg-stone-100 transition-colors"
            >
              <Dices className="h-4 w-4" />
              {t('randomStart')}
            </Link>
          </div>

          {/* 我的故事 — 紧凑列表 */}
          {enrichedStories.length > 1 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-stone-500">{t('myStories')}</h2>
                <span className="text-xs text-stone-400">
                  {t('works', { count: enrichedStories.length.toLocaleString(locale) })} · {t('chapters')} {totalChapters.toLocaleString(locale)}
                </span>
              </div>
              <div className="rounded-xl border border-stone-200/80 bg-white divide-y divide-stone-100 overflow-hidden">
                {enrichedStories.slice(1).map(story => (
                  <Link
                    key={story.id}
                    href={`/stories/${story.id}${story.chapterCount === 0 ? '?init=multi' : ''}`}
                    className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-stone-50 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-semibold text-stone-900 truncate block">{story.title}</span>
                      {story.latestContent && (
                        <span className="text-xs text-stone-400 truncate block mt-0.5 font-serif">{extractPreviewText(story.latestContent, 60)}</span>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="text-xs text-stone-400 block">
                        {new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date(story.updated_at))}
                      </span>
                      {story.chapterCount > 0 && (
                        <span className="text-[11px] text-stone-300">{story.chapterCount} {t('chapterUnit')}</span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* 保留原始 StoryCard 网格用于详细视图（隐藏在展开入口后） */}
          {enrichedStories.length > 5 && (
            <details className="group">
              <summary className="text-xs font-medium text-stone-400 hover:text-stone-600 cursor-pointer transition-colors">
                {t('showAllCards')}
              </summary>
              <div className="grid gap-5 sm:grid-cols-2 mt-4">
                {enrichedStories.map((story) => (
                  <StoryCard key={story.id} story={{ ...story, chapterCount: story.chapterCount }} />
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
