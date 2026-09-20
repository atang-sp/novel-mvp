import { createClient } from '@/utils/supabase/server'
import { Metadata } from 'next'
import Link from 'next/link'
import PublicReaderClient from './PublicReaderClient'
import { BookOpen, Sparkles } from 'lucide-react'

export async function generateMetadata({
  params,
}: {
  params: { id: string }
}): Promise<Metadata> {
  const supabase = createClient()
  const { data: story } = await supabase
    .from('stories')
    .select('title, premise')
    .eq('id', params.id)
    .eq('is_public', true)
    .single()

  if (!story) {
    return {
      title: '故事分享 · AI 小说创作',
    }
  }

  return {
    title: `${story.title} · AI 小说创作`,
    description: story.premise || `在线沉浸阅读小说《${story.title}》`,
    openGraph: {
      title: story.title,
      description: story.premise || `在线阅读小说《${story.title}》`,
      type: 'article',
    },
  }
}

export default async function PublicSharePage({
  params,
}: {
  params: { id: string }
}) {
  const supabase = createClient()

  // 查询公开小说信息（RLS 会确保仅 is_public = true 可读）
  const { data: story } = await supabase
    .from('stories')
    .select('id, title, premise, is_public, updated_at')
    .eq('id', params.id)
    .eq('is_public', true)
    .single()

  if (!story) {
    return (
      <div className="mx-auto max-w-lg pt-16 text-center space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
          <BookOpen className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-bold text-stone-900">故事暂未公开或链接已失效</h1>
        <p className="text-sm leading-relaxed text-stone-500">
          作者尚未开启此故事的公开分享，或者故事已被设为私密。
        </p>
        <div className="pt-4">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-xl bg-amber-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-800"
          >
            <Sparkles className="h-4 w-4" /> 我也要创作小说
          </Link>
        </div>
      </div>
    )
  }

  const { data: segments } = await supabase
    .from('story_segments')
    .select('id, sequence, title, content')
    .eq('story_id', params.id)
    .order('sequence', { ascending: true })

  return (
    <div className="mx-auto max-w-3xl pt-6 relative">
      {/* 顶部导航 */}
      <div className="flex items-center justify-between pb-6 border-b border-stone-200/60 mb-8">
        <div className="flex items-center gap-2 text-stone-600 text-sm">
          <BookOpen className="h-4 w-4 text-amber-700" />
          <span className="font-medium">AI 故事分享</span>
        </div>
        <Link
          href="/login"
          className="text-xs font-medium text-amber-800 hover:text-amber-950 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg hover:bg-amber-100/80 transition-colors"
        >
          我也要创作 →
        </Link>
      </div>

      {/* 故事主标题与梗概 */}
      <div className="text-center space-y-3 mb-10">
        <h1 className="text-3xl sm:text-4xl font-bold text-stone-900 tracking-tight">
          {story.title}
        </h1>
        {story.premise && (
          <p className="mx-auto max-w-xl text-sm leading-relaxed text-stone-500">
            {story.premise}
          </p>
        )}
      </div>

      <PublicReaderClient
        storyId={story.id}
        title={story.title}
        premise={story.premise || ''}
        segments={segments || []}
      />
    </div>
  )
}
