import { parseRefillQuery } from '@/lib/refill-target'
import { readRefillTarget, refillDraftQuery } from '@/lib/refill-context'
import { continuationPlanSchema } from '@/lib/generation-writing-context'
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
  searchParams: Promise<{ init?: string; chapter?: string; view?: string; refill?: string; visibilityVersion?: string }>
}) {
  const [{ id, locale }, query] = await Promise.all([params, searchParams])
  const t = await getTranslations({ locale, namespace: 'StoryReaderPage' })
  const supabase = await createClient()

  // Fetch story
  const { data: story, error: storyError } = await supabase
    .from('stories')
    .select('id, title, premise, settings, is_public, long_term_outline, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, review_preferences_version, review_context_version')
    .eq('id', id)
    .single()

  if (storyError || !story) {
    notFound()
  }

  const refillParams = new URLSearchParams()
  if (query.refill !== undefined) refillParams.set('refill', query.refill)
  if (query.visibilityVersion !== undefined) refillParams.set('visibilityVersion', query.visibilityVersion)
  const scope = parseRefillQuery(refillParams)
  if (!scope.success) notFound()
  const refillRow = scope.data ? await readRefillTarget(supabase, id, scope.data) : null
  if (refillRow?.error) return <div role="alert" className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  if (scope.data && !refillRow?.data) notFound()
  const refill = scope.data && refillRow?.data ? { ...scope.data, ...refillRow.data } : undefined

  const [{ data: latest, error: latestError }, { count: chapterCount, error: countError }] = await Promise.all([
    supabase.from('story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('story_segments').select('id', { count: 'exact', head: true }).eq('story_id', id),
  ])
  if (latestError || countError || chapterCount === null) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const latestSequence = latest?.sequence || 0
  const requestedChapter = Number(query.chapter)
  const explicitChapter = !refill && query.chapter !== undefined
  if (explicitChapter && (!Number.isSafeInteger(requestedChapter) || requestedChapter < 1 || requestedChapter > latestSequence)) notFound()
  const readFromStart = !refill && !explicitChapter && query.view === 'start'
  const target = explicitChapter ? requestedChapter : latestSequence
  // Fetch one bounded directory window around the requested chapter.
  let directory
  try { directory = await listChapterDirectory(supabase, id, readFromStart ? { after: 0 } : target === latestSequence
    ? { before: latestSequence + 1 } : { after: Math.max(0, target - 100) }) }
  catch {
    return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  }
  const selected = readFromStart ? directory[0] : !refill ? directory.find(segment => segment.sequence === target) : undefined
  if (explicitChapter && !selected) notFound()
  const { data: body, error: bodyError } = selected
    ? await supabase.from('story_segments').select('id, sequence, title, content, review_status, visibility_version').eq('story_id', id).eq('id', selected.id).single()
    : { data: null, error: null }
  if (bodyError) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const segments = directory.map(segment => ({ ...segment, title: segment.title || undefined, content: segment.id === body?.id ? body.content : '', review_status: segment.id === body?.id ? body.review_status : undefined, visibility_version: segment.id === body?.id ? body.visibility_version : undefined }))
  const settings = story.settings as Record<string, unknown> | null
  const advanced = isAdvancedStory(settings)
  const serialParsed = SerialStateSchema.safeParse(settings?.serialState)
  const hasSerialState = serialParsed.success
  const lastAllocated = story.last_allocated_sequence ?? latestSequence
  const rebuilding = story.memory_rebuild_from != null
  const tailPlan = !advanced && !rebuilding && serialParsed.success
    ? serialParsed.data.chapterPlans.find(plan => plan.chapter === lastAllocated + 1) ?? null
    : null
  const memoryPending = rebuilding || (hasSerialState && latestSequence > Number(story.last_memory_sequence || 0))
  const { data: failedMemory } = memoryPending
    ? await supabase.from('memory_jobs').select('sequence').eq('story_id', id).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
    : { data: null }

  // Fetch cloud draft
  const refillDraft = refill ? await refillDraftQuery(supabase, id, refill).maybeSingle() : null
  if (refillDraft?.error) return <div role="alert" className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const { data: cloudDraft } = refill ? (refillDraft ?? { data: null }) : await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state')
    .eq('story_id', id)
    .single()

  const refillPlan = refillDraft?.data?.plan_context_version === story.review_context_version
    ? continuationPlanSchema.safeParse(refillDraft?.data?.plan).data ?? null : null

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-4 relative">
      <div className="max-w-3xl mx-auto">
        <Link href="/stories" data-reading-chrome="" className="mb-6 inline-block text-sm text-stone-500 hover:text-stone-900">← {t('myStories')}</Link>
        <h1 data-reading-chrome="" className="text-3xl font-bold text-center mb-10 text-stone-900">
          {story.title}
        </h1>
        {!rebuilding && !hasSerialState && (
          <form action={queueLegacyContinuityRebuild.bind(null, story.id, locale)} className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-stone-800">
            <p>{t('legacyNotice')}</p>
            <button type="submit" className="mt-3 rounded-lg bg-stone-900 px-3 py-2 text-white">{t('rebuild')}</button>
          </form>
        )}
      </div>
      <ReaderClient
        key={`${story.id}:${story.chapter_visibility_revision ?? 0}:${refill?.segmentId ?? ""}:${refill?.visibilityVersion ?? ""}`}
        refill={refill}
        storyId={story.id}
        title={story.title}
        initialSegments={segments || []}
        initialChapterCount={chapterCount || 0}
        initialLatestSequence={latestSequence}
        initialAllocatedSequence={lastAllocated}
        reviewContextVersion={story.review_context_version ?? 0}
        memoryRevision={story.chapter_visibility_revision ?? 0}
        initialCloudDraft={cloudDraft || null}
        premise={story.premise || ''}
        initialOutline={authorOutline(story.settings || {}, story.long_term_outline)}
        initialChapterPlan={refill ? refillPlan : tailPlan}
        initialReviewPreferencesVersion={story.review_preferences_version}
        initialChapter={selected?.sequence}
        preferInitialChapter={Boolean(selected) && (readFromStart || query.view === 'chapter')}
        advanced={advanced}
        initQuickStart={!refill && query.init === 'quick'}
        initAutoStart={!refill && (query.init === 'true' || query.init === 'quick')}
        initMultiStage={!refill && (query.init === 'multi' || query.init === 'true')}
        initialIsPublic={!!story.is_public}
        initialMemoryUpdate={memoryPending ? { sequence: latestSequence, rebuilding, status: failedMemory ? 'failed' : 'pending', failedSequence: failedMemory?.sequence } : null}
      />
    </div>
  )
}
