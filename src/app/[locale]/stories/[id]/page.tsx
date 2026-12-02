import { createClient } from '@/utils/supabase/server'
import { notFound } from 'next/navigation'
import ReaderClient from './ReaderClient'
import { Link } from '@/i18n/routing'
import { isAdvancedStory } from '@/lib/prompts/advanced'
import { SerialStateSchema } from '@/lib/serial-continuity'
import { queueLegacyContinuityRebuild } from './actions'
import { getTranslations } from 'next-intl/server'
import { listChapterDirectory } from '@/lib/chapter-pages'
import { authorOutline } from '@/lib/memory-context'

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

  const [{ data: latest, error: latestError }, { count: chapterCount, error: countError }] = await Promise.all([
    supabase.from('story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('story_segments').select('id', { count: 'exact', head: true }).eq('story_id', id),
  ])
  if (latestError || countError || chapterCount === null) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const latestSequence = latest?.sequence || 0
  const requestedChapter = Number(query.chapter)
  const target = Number.isSafeInteger(requestedChapter) && requestedChapter > 0 && requestedChapter <= latestSequence ? requestedChapter : latestSequence
  // Fetch one bounded directory window around the requested chapter.
  let directory
  try { directory = await listChapterDirectory(supabase, id, target === latestSequence
    ? { before: latestSequence + 1 } : { after: Math.max(0, target - 100) }) }
  catch {
    return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  }
  const selected = directory.find(segment => segment.sequence === target) || directory.at(-1)
  const { data: body, error: bodyError } = selected
    ? await supabase.from('story_segments').select('id, sequence, title, content, review_status').eq('story_id', id).eq('id', selected.id).single()
    : { data: null, error: null }
  if (bodyError) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const segments = directory.map(segment => ({ ...segment, title: segment.title || undefined, content: segment.id === body?.id ? body.content : '' }))
  const settings = story.settings as Record<string, unknown> | null
  const advanced = isAdvancedStory(settings)
  const serialParsed = SerialStateSchema.safeParse(settings?.serialState)
  const hasSerialState = serialParsed.success
  const initialChapterPlan = !advanced && serialParsed.success
    ? serialParsed.data.chapterPlans.find(plan => plan.chapter === latestSequence + 1) ?? null
    : null
  const memoryPending = hasSerialState && latestSequence > Number(story.last_memory_sequence || 0)
  const { data: failedMemory } = memoryPending
    ? await supabase.from('memory_jobs').select('sequence').eq('story_id', id).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
    : { data: null }

  // Fetch cloud draft
  const { data: cloudDraft } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state')
    .eq('story_id', id)
    .single()

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-4 relative">
      <div className="max-w-3xl mx-auto">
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
      </div>
      <ReaderClient
        key={story.id}
        storyId={story.id}
        title={story.title}
        initialSegments={segments || []}
        initialChapterCount={chapterCount || 0}
        initialLatestSequence={latestSequence}
        initialCloudDraft={cloudDraft || null}
        premise={story.premise || ''}
        initialOutline={authorOutline(story.settings || {}, story.long_term_outline)}
        initialChapterPlan={initialChapterPlan}
        initialReviewPreferencesVersion={story.review_preferences_version}
        initialChapter={Number(query.chapter) || undefined}
        advanced={advanced}
        initialLength={advanced && settings?.storyLength === 'short' ? 'short' : undefined}
        initAutoStart={query.init === 'true'}
        initMultiStage={query.init === 'multi' || query.init === 'true'}
        initialIsPublic={!!story.is_public}
        initialMemoryUpdate={memoryPending ? { sequence: latestSequence, status: failedMemory ? 'failed' : 'pending', failedSequence: failedMemory?.sequence } : null}
      />
    </div>
  )
}
