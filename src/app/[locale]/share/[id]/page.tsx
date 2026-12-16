import { isAdvancedStory } from '@/lib/prompts/advanced'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import AgeGate from './AgeGate'
import { BookOpen } from 'lucide-react'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isReviewedShareReady } from '@/lib/serial-continuity'
import PublicReaderClient from './PublicReaderClient'
import { getTranslations } from 'next-intl/server'
import { listChapterDirectory } from '@/lib/chapter-pages'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'PublicSharePage' })
  const title = t('metadataTitle')
  const description = t('metadataDescription')
  return {
  title,
  description,
  robots: { index: false, follow: false },
  openGraph: { title, description, type: 'article' },
  }
}

export default async function PublicSharePage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ chapter?: string }> }) {
  const { id, locale } = await params
  const t = await getTranslations({ locale, namespace: 'PublicSharePage' })
  const requested = (await searchParams).chapter
  const chapter = Number(requested)
  if (requested !== undefined && (!Number.isSafeInteger(chapter) || chapter < 1)) notFound()
  const ageConfirmed = (await cookies()).get('age_confirmed')?.value === '1'
  if (!ageConfirmed) {
    return <AgeGate id={id} locale={locale} chapter={requested ? chapter : undefined} />
  }

  const admin = getSupabaseAdmin()
  const { data: story } = await admin.from('stories').select('id, title, public_summary, updated_at, settings, last_memory_sequence').eq('id', id).eq('is_public', true).single()
  if (!story) notFound()

  const bodyQuery = requested !== undefined
    ? admin.from('shared_story_segments').select('id, sequence, title, content').eq('story_id', id).eq('sequence', chapter).maybeSingle()
    : admin.from('shared_story_segments').select('id, sequence, title, content').eq('story_id', id).order('sequence', { ascending: true }).limit(1).maybeSingle()

  const [
    { data: latest, error: latestError },
    { count: chapterCount, error: countError },
    directoryResult,
    firstResult,
  ] = await Promise.all([
    admin.from('shared_story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    admin.from('shared_story_segments').select('id', { count: 'exact', head: true }).eq('story_id', id),
    listChapterDirectory(admin, id, { shared: true, after: requested ? Math.max(0, chapter - 100) : 0 }).then(
      data => ({ data, error: false as const }),
      () => ({ data: null, error: true as const })
    ),
    bodyQuery,
  ])

  if (latestError || countError || chapterCount === null || directoryResult.error || !directoryResult.data) {
    return <div role="alert" className="mx-auto max-w-3xl px-4 py-12 text-center text-sm text-stone-600">{t('loadError')}</div>
  }
  const directory = directoryResult.data
  const lastChapter = latest?.sequence || 0
  const settings = story.settings as Record<string, unknown> | null
  if (!isReviewedShareReady(settings?.serialState, story.last_memory_sequence, lastChapter, isAdvancedStory(settings))) notFound()
  const selected = requested ? directory.find(item => item.sequence === chapter) : directory[0]
  if (!selected) notFound()

  let first = firstResult.data
  let error = firstResult.error
  if (!error && first?.id !== selected.id) {
    const fallback = await admin.from('shared_story_segments').select('id, sequence, title, content')
      .eq('story_id', id).eq('id', selected.id).maybeSingle()
    first = fallback.data
    error = fallback.error
  }
  if (!error && !first) notFound()
  if (error) return <div role="alert" className="mx-auto max-w-3xl px-4 py-12 text-center text-sm text-stone-600">{t('loadError')}</div>
  const segments = directory.map(segment => ({ ...segment, title: segment.title || undefined, content: segment.id === first?.id ? first.content : '' }))
  return <div className="mx-auto max-w-3xl pt-6"><div className="mb-8 flex items-center gap-2 border-b pb-6 text-sm text-stone-600"><BookOpen className="h-4 w-4"/>{t('header')}</div><div className="mb-10 space-y-3 text-center"><h1 className="text-3xl font-bold">{story.title}</h1><p className="text-sm text-stone-500">{story.public_summary}</p></div><PublicReaderClient storyId={story.id} title={story.title} premise={story.public_summary || ''} segments={segments || []} chapterCount={chapterCount || 0} latestSequence={lastChapter} initialChapterId={selected.id}/></div>
}
