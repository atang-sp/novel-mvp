import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import ReaderClient from './ReaderClient'
import { Link } from '@/i18n/routing'
import { SerialStateSchema } from '@/lib/serial-continuity'
import { queueLegacyContinuityRebuild } from './actions'
import { getTranslations } from 'next-intl/server'

export default async function StoryReaderPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string; locale: string }>
  searchParams: Promise<{ init?: string; chapter?: string }>
}) {
  const [{ id, locale }, query] = await Promise.all([params, searchParams])
  const t = await getTranslations({ locale, namespace: 'StoryReaderPage' })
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
    return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  }
  const hasSerialState = SerialStateSchema.safeParse((story.settings as Record<string, unknown>)?.serialState).success
  const latestSequence = Math.max(0, ...(segments || []).map(segment => segment.sequence))
  const memoryPending = hasSerialState && latestSequence > Number(story.last_memory_sequence || 0)
  const { data: failedMemory } = memoryPending
    ? await supabase.from('memory_jobs').select('sequence').eq('story_id', id).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
    : { data: null }

  // Fetch cloud draft
  const { data: cloudDraft } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content, revision, device_id, updated_at')
    .eq('story_id', id)
    .single()

  return (
    <div className="max-w-3xl mx-auto pt-4 relative">
      <Link href="/stories" className="mb-6 inline-block text-sm text-stone-500 hover:text-stone-900">← {t('myStories')}</Link>
      <h1 className="text-3xl font-bold text-center mb-10 text-stone-900">
        {story.title}
      </h1>
      {!hasSerialState && (
        <form action={queueLegacyContinuityRebuild.bind(null, story.id, locale)} className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-stone-800">
          <p>{t('legacyNotice')}</p>
          <button type="submit" className="mt-3 rounded-lg bg-stone-900 px-3 py-2 text-white">{t('rebuild')}</button>
        </form>
      )}
      <ReaderClient
        key={story.id}
        storyId={story.id}
        title={story.title}
        initialSegments={segments || []}
        initialCloudDraft={cloudDraft || null}
        premise={story.premise || ''}
        initialChapter={Number(query.chapter) || undefined}
        initAutoStart={query.init === 'true'}
        initMultiStage={query.init === 'multi' || query.init === 'true'}
        initialIsPublic={!!story.is_public}
        initialMemoryUpdate={memoryPending ? { sequence: latestSequence, status: failedMemory ? 'failed' : 'pending', failedSequence: failedMemory?.sequence } : null}
      />
    </div>
  )
}
