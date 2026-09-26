import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { BookOpen, ShieldCheck } from 'lucide-react'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isReviewedShareReady } from '@/lib/serial-continuity'
import PublicReaderClient from './PublicReaderClient'

export const metadata: Metadata = {
  title: '成人故事分享 · 窈歌AI',
  description: '仅限成年人访问的虚构作品。',
  robots: { index: false, follow: false },
  openGraph: { title: '成人故事分享 · 窈歌AI', description: '仅限成年人访问的虚构作品。', type: 'article' },
}

export default async function PublicSharePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ageConfirmed = (await cookies()).get('age_confirmed')?.value === '1'
  if (!ageConfirmed) {
    return <div className="mx-auto max-w-lg space-y-6 pt-16 text-center"><ShieldCheck className="mx-auto h-12 w-12 text-amber-700"/><h1 className="text-2xl font-bold">18+ 成人内容提示</h1><p className="text-sm leading-relaxed text-stone-600">本站分享内容仅面向年满 18 周岁的成年人，作品均为虚构，并要求遵守明确同意边界。确认前不会加载故事正文。</p><form action={`/api/share/${id}/age-confirmation`} method="post"><button className="rounded-xl bg-stone-900 px-6 py-3 text-sm font-semibold text-white">我已年满 18 周岁，继续</button></form><Link href="/" className="block text-sm text-stone-500">离开</Link></div>
  }

  const admin = getSupabaseAdmin()
  const { data: segments, error } = await admin.from('story_segments').select('id, sequence, title, content').eq('story_id', id).order('sequence')
  if (error) throw new Error('公开章节读取失败')
  const { data: story } = await admin.from('stories').select('id, title, public_summary, updated_at, settings, last_memory_sequence').eq('id', id).eq('is_public', true).single()
  if (!story) notFound()
  const lastChapter = segments?.at(-1)?.sequence || 0
  if (!isReviewedShareReady((story.settings as Record<string, unknown>)?.serialState, story.last_memory_sequence, lastChapter)) notFound()
  return <div className="mx-auto max-w-3xl pt-6"><div className="mb-8 flex items-center gap-2 border-b pb-6 text-sm text-stone-600"><BookOpen className="h-4 w-4"/>成人虚构作品</div><div className="mb-10 space-y-3 text-center"><h1 className="text-3xl font-bold">{story.title}</h1><p className="text-sm text-stone-500">{story.public_summary}</p></div><PublicReaderClient storyId={story.id} title={story.title} premise={story.public_summary || ''} segments={segments || []}/></div>
}
