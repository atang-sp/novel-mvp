import { createClient } from '@/utils/supabase/server'
import Link from 'next/link'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { buttonVariants } from '@/components/ui/button'
import { BookOpen, Plus } from 'lucide-react'
import { redirect } from 'next/navigation'

export default async function StoriesPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: stories, error } = await supabase
    .from('stories')
    .select('id, title, premise, updated_at, story_segments(sequence)')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })

  if (error) {
    console.error('[stories.list]', error.message, { code: error.code })
    return (
      <Card>
        <CardHeader>
          <CardTitle>暂时无法加载小说</CardTitle>
          <CardDescription role="alert">
            小说列表暂时不可用，请稍后重试。
          </CardDescription>
          <p className="text-xs text-stone-500">错误代码：{error.code || 'unknown'}</p>
          <a href="/stories" className="text-sm underline">重新加载</a>
        </CardHeader>
      </Card>
    )
  }

  const totalChapters = (stories || []).reduce((total, story) => total + story.story_segments.length, 0)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">我的小说</h1>
          <p className="mt-2 text-sm text-stone-500">你的个人创作空间，随时回看、接着写。</p>
        </div>
        <Link href="/stories/new" className={buttonVariants()}>
          <Plus aria-hidden="true" className="h-4 w-4" /> 新建小说
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-xl border border-stone-200 bg-white p-5">
          <p className="text-sm text-stone-500">已创建小说</p>
          <p className="mt-2 text-3xl font-semibold">{stories?.length || 0}<span className="ml-2 text-sm font-normal text-stone-500">本</span></p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-5">
          <p className="text-sm text-stone-500">已保存章节</p>
          <p className="mt-2 text-3xl font-semibold">{totalChapters}<span className="ml-2 text-sm font-normal text-stone-500">章</span></p>
        </div>
      </div>

      {!stories || stories.length === 0 ? (
        <div className="text-center py-20 text-stone-500">
          你还没有创建任何小说。点击右上角开始创作吧！
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {stories.map((story) => (
            <Card key={story.id} className="transition-shadow hover:shadow-md">
              <CardHeader>
                <div className="flex items-center justify-between gap-3">
                  <BookOpen aria-hidden="true" className="h-5 w-5 text-stone-400" />
                  <span className="rounded-full bg-stone-100 px-3 py-1 text-xs text-stone-600">
                    {story.story_segments.length > 0 ? `${story.story_segments.length} 章` : '等待创作'}
                  </span>
                </div>
                <CardTitle className="text-lg">
                  <Link href={`/stories/${story.id}`} className="hover:underline">{story.title}</Link>
                </CardTitle>
                <CardDescription className="line-clamp-2">{story.premise || '暂无简介'}</CardDescription>
                <p className="text-xs text-stone-400 pt-2">更新于 {new Date(story.updated_at).toLocaleDateString('zh-CN')}</p>
                <div className="flex flex-wrap gap-3 pt-3">
                  {story.story_segments.length > 0 && (
                    <Link href={`/stories/${story.id}?chapter=${Math.min(...story.story_segments.map(segment => segment.sequence))}`} className={buttonVariants({ variant: 'outline' })}>从头阅读</Link>
                  )}
                  <Link href={`/stories/${story.id}${story.story_segments.length === 0 ? '?init=true' : ''}`} className={buttonVariants()}>
                    {story.story_segments.length > 0 ? '继续创作' : '开始第一章'}
                  </Link>
                </div>
              </CardHeader>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
