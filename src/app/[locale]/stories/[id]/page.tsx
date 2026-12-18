import { parseRefillQuery } from '@/lib/refill-target'
import { readRefillTarget, refillDraftQuery } from '@/lib/refill-context'
import { continuationPlanSchema } from '@/lib/generation-writing-context'
import { getRequestSupabase } from '@/utils/supabase/cached-auth'
import { notFound } from 'next/navigation'
import ReaderClient from './ReaderClient'
import { Link } from '@/i18n/routing'
import { isAdvancedStory } from '@/lib/prompts/advanced'
import { SerialStateSchema } from '@/lib/serial-continuity'
import { queueLegacyContinuityRebuild } from './actions'
import { getTranslations } from 'next-intl/server'
import { listChapterDirectory } from '@/lib/chapter-pages'
import { authorOutline } from '@/lib/memory-context'
import type { StoryGenerationStatus } from '@/lib/generation-status'
import { gachaEnabled } from '@/lib/feature-flags'

const bodyColumns = 'id, sequence, title, content, review_status, visibility_version'

export default async function StoryReaderPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string; locale: string }>
  searchParams: Promise<{ init?: string; chapter?: string; view?: string; refill?: string; visibilityVersion?: string }>
}) {
  const [{ id, locale }, query] = await Promise.all([params, searchParams])

  const refillParams = new URLSearchParams()
  if (query.refill !== undefined) refillParams.set('refill', query.refill)
  if (query.visibilityVersion !== undefined) refillParams.set('visibilityVersion', query.visibilityVersion)
  const scope = parseRefillQuery(refillParams)
  if (!scope.success) notFound()

  const requestedChapter = Number(query.chapter)
  const explicitChapter = !scope.data && query.chapter !== undefined
  if (explicitChapter && (!Number.isSafeInteger(requestedChapter) || requestedChapter < 1)) notFound()
  const readFromStart = !scope.data && !explicitChapter && query.view === 'start'

  const [t, supabase] = await Promise.all([
    getTranslations({ locale, namespace: 'StoryReaderPage' }),
    getRequestSupabase(),
  ])

  const directoryOptions = readFromStart
    ? { after: 0 }
    : explicitChapter
    ? { after: Math.max(0, requestedChapter - 100) }
    : { latest: true }

  const bodyPromise = scope.data
    ? Promise.resolve({ data: null, error: null })
    : readFromStart
    ? supabase.from('story_segments').select(bodyColumns).eq('story_id', id).order('sequence', { ascending: true }).limit(1).maybeSingle()
    : explicitChapter
    ? supabase.from('story_segments').select(bodyColumns).eq('story_id', id).eq('sequence', requestedChapter).maybeSingle()
    : supabase.from('story_segments').select(bodyColumns).eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle()

  const genStatusPromise = typeof (supabase as { rpc?: unknown }).rpc === 'function'
    ? Promise.resolve(supabase.rpc('story_generation_status', { p_story_id: id, p_request_id: null })).catch(() => ({ data: null, error: null }))
    : Promise.resolve({ data: null, error: null })

  const [
    { data: story, error: storyError },
    { data: latest, error: latestError },
    { count: chapterCount, error: countError },
    directoryResult,
    bodyResult,
    refillRow,
    { data: nonRefillDraft },
    genStatusResult,
  ] = await Promise.all([
    supabase
      .from('stories')
      .select('id, title, premise, settings, is_public, long_term_outline, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, review_preferences_version, review_context_version')
      .eq('id', id)
      .single(),
    supabase.from('story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('story_segments').select('id', { count: 'exact', head: true }).eq('story_id', id),
    listChapterDirectory(supabase, id, directoryOptions).then(
      data => ({ data, error: false as const }),
      () => ({ data: null, error: true as const })
    ),
    bodyPromise,
    scope.data ? readRefillTarget(supabase, id, scope.data) : Promise.resolve(null),
    !scope.data
      ? supabase
          .from('story_drafts')
          .select('id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state')
          .eq('story_id', id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    genStatusPromise,
  ])

  if (storyError || !story) {
    notFound()
  }

  if (refillRow?.error) return <div role="alert" className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  if (scope.data && !refillRow?.data) notFound()
  const refill = scope.data && refillRow?.data ? { ...scope.data, ...refillRow.data } : undefined

  if (latestError || countError || chapterCount === null) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const latestSequence = latest?.sequence || 0
  if (explicitChapter && requestedChapter > latestSequence) notFound()
  if (directoryResult.error || !directoryResult.data) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const directory = directoryResult.data
  const target = explicitChapter ? requestedChapter : latestSequence
  const selected = readFromStart ? directory[0] : !refill ? directory.find(segment => segment.sequence === target) : undefined
  if (explicitChapter && !selected) notFound()

  let body = bodyResult.data
  let bodyError = bodyResult.error
  if (!bodyError && selected && body?.id !== selected.id) {
    const fallback = await supabase
      .from('story_segments')
      .select(bodyColumns)
      .eq('story_id', id)
      .eq('id', selected.id)
      .single()
    body = fallback.data
    bodyError = fallback.error
  }
  if (bodyError) return <div className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>

  const segments = directory.map(segment => ({
    ...segment,
    title: segment.title || undefined,
    content: segment.id === body?.id ? body.content : '',
    review_status: segment.id === body?.id ? body.review_status : undefined,
    visibility_version: segment.id === body?.id ? body.visibility_version : undefined,
  }))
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

  const [{ data: failedMemory }, refillDraft] = await Promise.all([
    memoryPending
      ? supabase.from('memory_jobs').select('sequence').eq('story_id', id).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    refill ? refillDraftQuery(supabase, id, refill).maybeSingle() : Promise.resolve(null),
  ])
  if (refillDraft?.error) return <div role="alert" className="p-8 text-red-500">{t('loadSegmentsFailed')}</div>
  const cloudDraft = refill ? (refillDraft?.data ?? null) : nonRefillDraft

  const refillPlan = refillDraft?.data?.plan_context_version === story.review_context_version
    ? continuationPlanSchema.safeParse(refillDraft?.data?.plan).data ?? null : null

  const rawGenStatus = !genStatusResult?.error ? (genStatusResult?.data as StoryGenerationStatus | null) : null
  const initialGenerationStatus =
    rawGenStatus && rawGenStatus.active !== undefined && rawGenStatus.attempt !== undefined
      ? rawGenStatus
      : null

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
        initialGenerationStatus={initialGenerationStatus}
        gachaEnabled={gachaEnabled()}
      />
    </div>
  )
}
