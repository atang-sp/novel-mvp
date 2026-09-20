import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import ReaderClient from './ReaderClient'
import Link from 'next/link'

export default async function StoryReaderPage({
  params,
  searchParams
}: {
  params: { id: string }
  searchParams: { init?: string; chapter?: string }
}) {
  const supabase = createClient()

  // Fetch story
  const { data: story, error: storyError } = await supabase
    .from('stories')
    .select('*')
    .eq('id', params.id)
    .single()

  if (storyError || !story) {
    notFound()
  }

  // Fetch segments
  const { data: segments, error: segmentsError } = await supabase
    .from('story_segments')
    .select('id, sequence, title, content')
    .eq('story_id', params.id)
    .order('sequence', { ascending: true })

  if (segmentsError) {
    return <div className="p-8 text-red-500">Failed to load story segments</div>
  }

  // Fetch cloud draft
  const { data: cloudDraft } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content')
    .eq('story_id', params.id)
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
        initialChapter={Number(searchParams.chapter) || undefined}
        initAutoStart={searchParams.init === 'true'}
        initialIsPublic={!!story.is_public}
      />
    </div>
  )
}
