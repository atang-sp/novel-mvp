import { advancedStoryInstruction } from '@/lib/prompts/advanced'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { getPromptProvider } from '@/lib/prompts'
import { throttledGenerateObject, AiThrottleTimeoutError } from '@/lib/ai-throttle'

export const runtime = 'nodejs'
export const maxDuration = 75

const schema = z.object({ storyId: z.string().uuid(), segmentId: z.string().uuid(), retryFailed: z.boolean().optional() })
const suggestionSchema = z.object({ suggestions: z.array(z.string().max(30)).length(3) })

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('请先登录。', { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return new Response('请求无效。', { status: 400 })

  const { data: segment } = await supabase.from('story_segments').select('id, content, story_id, stories!inner(settings,premise,chapter_visibility_revision)').eq('id', parsed.data.segmentId).eq('story_id', parsed.data.storyId).single()
  if (!segment) return new Response('章节不存在或无权访问。', { status: 404 })
  type StoryContext = { settings?: Record<string, unknown>; premise?: string; chapter_visibility_revision?: number }
  const storiesData = segment.stories as unknown as StoryContext | StoryContext[]
  const firstStory = Array.isArray(storiesData) ? storiesData[0] : storiesData
  const settings = firstStory?.settings || {}
  const prompts = getPromptProvider(typeof settings.language === 'string' ? settings.language : 'zh')
  const authorInstruction = advancedStoryInstruction(settings, firstStory?.premise || '')
  const admin = getSupabaseAdmin()
  const { data: claimed, error: claimError } = await admin.rpc('claim_plot_suggestion', {
    p_segment_id: segment.id, p_user_id: user.id, p_retry_failed: parsed.data.retryFailed || false,
  }).single()
  if (claimError?.code === '42501') return new Response('章节暂不可用。', { status: 409 })
  if (claimError || !claimed) return new Response('剧情建议任务创建失败。', { status: 500 })
  const claim = claimed as { state: 'claimed' | 'complete' | 'generating' | 'failed'; token: string | null; suggestions: string[] }
  if (claim.state === 'complete') return Response.json({ status: 'complete', suggestions: claim.suggestions })
  if (claim.state === 'generating') return Response.json({ status: 'generating' }, { status: 202 })
  if (claim.state === 'failed') return Response.json({ status: 'failed' }, { status: 503 })
  const token = claim.token
  try {
    if (firstStory?.chapter_visibility_revision != null) {
      const current = await supabase.from('stories').select('chapter_visibility_revision').eq('id', parsed.data.storyId).single()
      if (current.error || current.data?.chapter_visibility_revision !== firstStory.chapter_visibility_revision) {
        await admin.rpc('finish_plot_suggestion', { p_segment_id: segment.id, p_user_id: user.id, p_token: token, p_suggestions: [], p_success: false })
        return new Response('章节暂不可用。', { status: 409 })
      }
    }
    const [minute, daily] = await Promise.all([
      admin.rpc('check_rate_limit', { p_scope: 'plot:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 10 }),
      admin.rpc('check_rate_limit', { p_scope: 'plot:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 100 }),
    ])
    if (minute.error || daily.error || !minute.data || !daily.data) {
      await admin.rpc('finish_plot_suggestion', { p_segment_id: segment.id, p_user_id: user.id, p_token: token, p_suggestions: [], p_success: false })
      return new Response(minute.error || daily.error ? '限流服务暂不可用。' : '请求过于频繁。', { status: minute.error || daily.error ? 503 : 429 })
    }
    const provider = await getAiModel()
    const result = await throttledGenerateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any,
      schema: suggestionSchema,
      prompt: authorInstruction === undefined
        ? prompts.getSuggestPlotPrompt(segment.content.slice(-3000))
        : `Suggest three distinct, optional directions that fit the author's brief and the chapter ending. Match the author's requested language, or the language of the prose by default. Keep each suggestion to 30 characters or fewer.\n\n[Author's brief]\n${authorInstruction}\n\n[Chapter ending]\n${segment.content.slice(-3000)}`.toWellFormed(),
      abortSignal: AbortSignal.timeout(60000),
      maxRetries: 0,
    })
    const suggestions = (result.object as { suggestions: string[] }).suggestions
    const { data: saved, error: saveError } = await admin.rpc('finish_plot_suggestion', {
      p_segment_id: segment.id, p_user_id: user.id, p_token: token, p_suggestions: suggestions, p_success: true,
    })
    if (saveError) throw saveError
    if (!saved) return Response.json({ status: 'generating' }, { status: 202 })
    return Response.json({ status: 'complete', suggestions })
  } catch (error) {
    await admin.rpc('finish_plot_suggestion', { p_segment_id: segment.id, p_user_id: user.id, p_token: token, p_suggestions: [], p_success: false })
    if (error instanceof AiThrottleTimeoutError) console.warn('[ai.suggest-plot.throttle]', error.message)
    else console.error('[ai.suggest-plot.error]', error instanceof Error ? error.message : 'unknown')
    return Response.json({ status: 'failed' }, { status: 503 })
  }
}
