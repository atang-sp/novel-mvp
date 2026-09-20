import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import { BookOpen, Feather, Globe, Lock, Plus, Sparkles, ArrowRight, ExternalLink } from 'lucide-react'
import { redirect } from 'next/navigation'
import { WelcomeModal } from './WelcomeModal'

export default async function StoriesPage({
  searchParams,
}: {
  searchParams: { [key: string]: string | undefined }
}) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [{ data: stories, error }, { data: balance }] = await Promise.all([
    supabase
      .from('stories')
      .select('id, title, premise, is_public, updated_at, story_segments(sequence)')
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
          <h2 className="text-xl font-bold text-stone-900">暂时无法加载小说</h2>
          <p className="text-sm text-stone-500">小说列表暂时不可用，请稍后重试。</p>
          <p className="text-xs text-stone-400">错误代码：{error.code || 'unknown'}</p>
          <div className="pt-2">
            <a href="/stories" className="inline-flex items-center gap-1 text-sm font-medium text-amber-800 hover:underline">
              重新加载
            </a>
          </div>
        </div>
      </div>
    )
  }

  const totalChapters = (stories || []).reduce((total, story) => total + story.story_segments.length, 0)
  const remainingCredits = balance?.credits ?? 0

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {searchParams?.welcome === 'true' && (
        <WelcomeModal
          username={searchParams.username || ''}
          forumScore={searchParams.forumScore || '0'}
          bonusCredits={searchParams.bonusCredits || '0'}
          baseCredits={searchParams.baseCredits || '20'}
          totalCredits={searchParams.totalCredits || '20'}
        />
      )}

      {/* 头部标题与新建按钮 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-stone-900">
            我的小说书库
          </h1>
          <p className="mt-1.5 text-xs sm:text-sm text-stone-500">
            你的私人长篇创作空间。随时回看、接着写，或一键分享给读者。
          </p>
        </div>
        <div>
          <Link
            href="/stories/new"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-stone-800 transition-all hover:scale-[1.02]"
          >
            <Plus className="h-4 w-4" />
            新建长篇小说
          </Link>
        </div>
      </div>

      {/* Bento Grid 统计卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* 卡片 1: 创作总本数 */}
        <div className="rounded-2xl border border-stone-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-stone-500">已立项长篇</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-700">
              <BookOpen className="h-4 w-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-extrabold text-stone-900 tracking-tight">{stories?.length || 0}</span>
            <span className="text-xs font-normal text-stone-400">部</span>
          </div>
        </div>

        {/* 卡片 2: 章节产出 */}
        <div className="rounded-2xl border border-stone-200/80 bg-white p-5 sm:p-6 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-stone-500">已完稿章节</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-700">
              <Feather className="h-4 w-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-extrabold text-stone-900 tracking-tight">{totalChapters}</span>
            <span className="text-xs font-normal text-stone-400">章</span>
          </div>
        </div>

        {/* 卡片 3: 创作额度 (琥珀金高亮) */}
        <div className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/90 to-amber-100/40 p-5 sm:p-6 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-amber-900">可用创作额度</p>
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-200/60 text-amber-800">
              <Sparkles className="h-4 w-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold text-amber-950 tracking-tight">{remainingCredits}</span>
              <span className="text-xs font-medium text-amber-800">次生成</span>
            </div>
            {balance?.total_consumed ? (
              <span className="text-[11px] text-amber-700/80">已用 {balance.total_consumed} 次</span>
            ) : null}
          </div>
        </div>
      </div>

      {/* 小说列表 / 空状态 */}
      {!stories || stories.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-stone-300 bg-white/60 p-12 sm:p-16 text-center space-y-5">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-800 border border-amber-200/60">
            <BookOpen className="h-7 w-7" />
          </div>
          <div className="space-y-1.5 max-w-sm mx-auto">
            <h3 className="text-lg font-bold text-stone-900">书架尚空，静候你的第一笔墨</h3>
            <p className="text-xs sm:text-sm text-stone-500 leading-relaxed">
              设定角色与开端，AI 将以每秒数十字的高速陪你流式写出属于你的第一部长篇。
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/stories/new"
              className="inline-flex items-center gap-2 rounded-xl bg-stone-900 px-6 py-3 text-sm font-semibold text-white hover:bg-stone-800 shadow-sm transition-all hover:scale-105"
            >
              <Sparkles className="h-4 w-4 text-amber-400" />
              创建我的第一部小说
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs font-medium text-stone-400">
            <span>我的作品列表 ({stories.length})</span>
            <span>按更新时间排序</span>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {stories.map((story) => (
              <div
                key={story.id}
                className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-stone-200/80 bg-white p-6 shadow-xs hover:shadow-lg hover:-translate-y-0.5 transition-all"
              >
                {/* 拟物书脊微渐变彩边 */}
                <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b from-amber-600 via-stone-800 to-amber-900 group-hover:w-2 transition-all" />

                <div className="space-y-3.5 pl-2">
                  {/* 状态徽标与章节数 */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {story.is_public ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 border border-emerald-200">
                          <Globe className="h-3 w-3" /> 公开读者阅读中
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] text-stone-500">
                          <Lock className="h-3 w-3" /> 私密保全
                        </span>
                      )}
                    </div>
                    <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs text-stone-600 font-medium">
                      {story.story_segments.length > 0 ? `${story.story_segments.length} 章` : '待写首章'}
                    </span>
                  </div>

                  {/* 标题 */}
                  <h3 className="text-xl font-bold tracking-tight text-stone-900 group-hover:text-amber-900 transition-colors line-clamp-1">
                    <Link href={`/stories/${story.id}`}>
                      {story.title}
                    </Link>
                  </h3>

                  {/* 简介 */}
                  <p className="text-xs sm:text-sm text-stone-500 line-clamp-2 leading-relaxed">
                    {story.premise || '暂无故事背景设定'}
                  </p>
                </div>

                {/* 底部时间与操作按钮群 */}
                <div className="pt-5 mt-4 border-t border-stone-100 pl-2 space-y-3">
                  <div className="flex items-center justify-between text-[11px] text-stone-400">
                    <span>更新于 {new Date(story.updated_at).toLocaleDateString('zh-CN')}</span>
                    {story.is_public && (
                      <Link
                        href={`/share/${story.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-amber-800 hover:underline"
                      >
                        读者页 <ExternalLink className="h-3 w-3" />
                      </Link>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <Link
                      href={`/stories/${story.id}${story.story_segments.length === 0 ? '?init=true' : ''}`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 transition-colors"
                    >
                      {story.story_segments.length > 0 ? (
                        <>继续创作 <ArrowRight className="h-3.5 w-3.5" /></>
                      ) : (
                        <><Sparkles className="h-3.5 w-3.5 text-amber-400" /> 开始第一章</>
                      )}
                    </Link>

                    {story.story_segments.length > 0 && (
                      <Link
                        href={`/stories/${story.id}?chapter=${Math.min(...story.story_segments.map(s => s.sequence))}`}
                        className="inline-flex items-center justify-center rounded-xl border border-stone-200 px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 transition-colors"
                      >
                        从头翻阅
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
