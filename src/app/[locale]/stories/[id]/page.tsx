import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import ReaderClient from './ReaderClient'
import { Link } from '@/i18n/routing'

export default async function StoryReaderPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ init?: string; chapter?: string }>
}) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const supabase = await createClient()

  // Fetch story
  const { data: story, error: storyError } = await supabase
    .from('stories')
    .select('*')
    .eq('id', id)
    .single()

  if (storyError || !story) {
    notFound()
  }

  // Fetch segments
  const { data: segments, error: segmentsError } = await supabase
    .from('story_segments')
    .select('id, sequence, title, content')
    .eq('story_id', id)
    .order('sequence', { ascending: true })

  if (segmentsError) {
    return <div className="p-8 text-red-500">Failed to load story segments</div>
  }

  // Fetch cloud draft
  const { data: cloudDraft } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content, revision, device_id, updated_at')
    .eq('story_id', id)
    .single()

  return (
    <div className="max-w-3xl mx-auto pt-4 relative">
      <Link href="/stories" className="mb-6 inline-block text-sm text-stone-500 hover:text-stone-900">← 我的小说</Link>
      <h1 className="text-3xl font-bold text-center mb-10 text-stone-900">
        {story.title}
      </h1>

      <ReaderClient
        key={story.id}
        storyId={story.id}
        title={story.title}
        initialSegments={segments || []}
        initialCloudDraft={cloudDraft || null}
        premise={story.premise || ''}
        initialChapter={Number(query.chapter) || undefined}
        initAutoStart={query.init === 'true'}
        initMultiStage={query.init === 'multi'}
        initialIsPublic={!!story.is_public}
      />
    </div>
  )
}
