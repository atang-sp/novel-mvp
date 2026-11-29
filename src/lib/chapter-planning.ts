import { generateText } from 'ai'
import { getAiModel } from '@/lib/ai-provider'
import { GeneratedChapterPlanSchema, SerialStateSchema, parseJsonObject, themeDirectiveContentKeywords, type SerialState } from '@/lib/serial-continuity'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'
import { recentOutline } from '@/lib/memory-context'
import { serialPromptState } from '@/lib/serial-continuity'

type AdminClient = ReturnType<typeof getSupabaseAdmin>
type ChapterExcerpt = { sequence: number; title?: string | null; content: string }
type PlanInput = {
  admin: AdminClient
  storyId: string
  userId: string
  sequence: number
  directions?: string
  existingProse?: string
  premise: string
  outline?: string | null
  reviewPreferences?: string
  refresh?: boolean
  settings: Record<string, unknown>
  recentSegments: ChapterExcerpt[]
  signal?: AbortSignal
}

type PlanResult = { ok: true; state: SerialState } | { ok: false; error: 'CHAPTER_PLAN_UNAVAILABLE' | 'CONTINUITY_CONTEXT_PENDING' }

export async function checkChapterPlanLimit(admin: AdminClient, userId: string): Promise<{ ok: boolean; status: number }> {
  const minute = await admin.rpc('check_rate_limit', { p_scope: 'chapter-plan:minute', p_subject_hash: userId, p_window_seconds: 60, p_limit: 5 })
  if (minute.error || typeof minute.data !== 'boolean') return { ok: false, status: 503 }
  if (!minute.data) return { ok: false, status: 429 }
  const day = await admin.rpc('check_rate_limit', { p_scope: 'chapter-plan:day', p_subject_hash: userId, p_window_seconds: 86400, p_limit: 30 })
  if (day.error || typeof day.data !== 'boolean') return { ok: false, status: 503 }
  return { ok: day.data, status: day.data ? 200 : 429 }
}

function parsePersistResult(data: unknown): { status?: string; serial_state?: unknown } {
  if (Array.isArray(data)) return (data[0] || {}) as { status?: string; serial_state?: unknown }
  return (data || {}) as { status?: string; serial_state?: unknown }
}

export async function ensureChapterPlan(input: PlanInput): Promise<PlanResult> {
  const parsedState = SerialStateSchema.safeParse(input.settings.serialState)
  if (!parsedState.success) return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
  const current = parsedState.data
  const hasExistingPlan = current.chapterPlans.some(plan => plan.chapter === input.sequence)
  if (!input.refresh && hasExistingPlan) return { ok: true, state: current }

  let generatedPlan
  try {
    const ai = await getAiModel()
    const context = {
      ...serialPromptState(current, input.sequence),
      chapterPlan: undefined,
      previousPlans: current.chapterPlans.filter(plan => plan.chapter < input.sequence).slice(-3),
      recentChapters: [...input.recentSegments].reverse().map(segment => ({
        sequence: segment.sequence,
        title: segment.title || '',
        ending: segment.content.slice(-1400),
      })),
      outline: recentOutline(input.outline),
    }
    const everyDirectives = current.themeDirectives.filter(d => d.frequency === 'every')
    const preferences = input.reviewPreferences?.trim()
    const directions = input.directions?.trim()
    const prose = input.existingProse
    const themeBlock = current.themeDirectives.length
      ? `\n\n【题材核心指令——必须遵守，违反将导致章节重写】\n${current.themeDirectives.map(d => `- [${d.id}] ${d.description}（频率: ${d.frequency === 'every' ? '每章必须出现' : d.frequency === 'most' ? '大多数章' : '弧线级'}）`).join('\n')}\n上述指令是本书的题材根基。频率为「每章必须出现」的指令，其对应的具体情节或后果必须出现在 beats 中至少一项。如果 beats 中没有任何一项与核心指令相关，计划将被驳回。`
      : ''
    const basePrompt = `请为第${input.sequence}章生成一个可由正文核验的专属计划。给出 objective、2 至 5 个 beats，以及 0 至 6 个 requiredPayoffs。每个节拍和回收点都必须能在本章正文中通过明确事件或原句验证。不要复写旧章目标。

规划准则：
1. 严格围绕以下「故事设定」、${preferences ? '「作品创作与质检偏好」、' : ''}「作者当前生效指令」${prose ? '、「本章已有草稿」' : ''}与「recentChapters（近期前情）」构思 objective、beats 和 requiredPayoffs；按作品真实基调与当前指令推进，切勿套用无关模板或擅自编造脱离设定的步骤。
2. 若「作者当前生效指令」包含明确写法要求、场景选择或剧情转向，objective 与 beats 必须体现作者要求的方向，不得强行插入与指令冲突或无关的环节。${prose ? '\n3. 若已提供「本章已有草稿」，必须与已写内容保持连贯，只规划后续尚未写出部分的推进节拍（beats），确保与作者最新指令一致。' : ''}${themeBlock}

[故事设定]
${input.premise.slice(0, 6000)}${preferences ? `\n\n[作品创作与质检偏好]\n${preferences}` : ''}${directions ? `\n\n[作者当前生效指令]\n${directions}` : ''}

[既有全书状态]
${JSON.stringify(context)}`
    const draftContext = prose
      ? `\n\n[本章已有草稿]\n${prose.length <= 8000 ? prose : `${prose.slice(0, 4000)}\n…\n${prose.slice(-4000)}`}\n请承接以上已有正文已经发生的事件与人物状态，仅针对剩余未写完的篇幅制定契合最新指令的 beats，并保留需要本章兑现的既有承诺。`
      : ''
    let missedIds: string[] = []
    for (let attempt = 1; attempt <= 2; attempt++) {
      const result = await generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: ai.model as any,
        system: '你是连载小说的剧情策划。只返回一个 JSON 对象，不要 Markdown 或解释。计划必须承接已发生事实与作者明确指令，不得把尚未兑现的承诺标记为已兑现。',
        prompt: attempt === 1 ? basePrompt + draftContext : `${basePrompt}${draftContext}\n\n【上一次生成的计划被驳回】原因：beats 中没有任何一项与以下核心指令相关：${missedIds.join('、')}。请务必在 beats 中加入至少一项与上述指令直接相关的具体情节。`,
        temperature: attempt === 1 ? 0.2 : 0.4,
        abortSignal: AbortSignal.any([input.signal || new AbortController().signal, AbortSignal.timeout(30000)]),
        maxOutputTokens: 1200,
        maxRetries: 1,
      })
      console.info('[ai.chapter-plan.finish]', { storyId: input.storyId, sequence: input.sequence, attempt, provider: ai.provider, model: ai.modelName, finishReason: result.finishReason, usage: result.usage })
      generatedPlan = GeneratedChapterPlanSchema.parse({ ...parseJsonObject(result.text) as object, chapter: input.sequence })
      const beatText = [generatedPlan.objective, ...generatedPlan.beats, ...generatedPlan.requiredPayoffs].join(' ')
      missedIds = everyDirectives
        .filter(d => { const kws = themeDirectiveContentKeywords(d.id); return kws.length > 0 && !kws.some(kw => beatText.includes(kw)) })
        .map(d => d.id)
      if (missedIds.length === 0) break
      console.warn('[chapter.plan.directive-miss]', { storyId: input.storyId, chapter: input.sequence, attempt, missed: missedIds })
      if (attempt === 2) {
        console.warn('[chapter.plan.directive-miss.exhausted]', { storyId: input.storyId, chapter: input.sequence, missed: missedIds })
      }
    }
  } catch (error) {
    console.error('[chapter.plan.generate]', error instanceof Error ? error.message : 'unknown')
    return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
  }

  try {
    const isReplacing = Boolean(input.refresh && hasExistingPlan)
    const rpcName = isReplacing ? 'replace_story_chapter_plan' : 'persist_story_chapter_plan'
    const { data, error } = await input.admin.rpc(rpcName, {
      p_story_id: input.storyId,
      p_user_id: input.userId,
      p_chapter: input.sequence,
      p_expected_state: input.settings.serialState,
      p_plan: generatedPlan,
    })
    if (error) {
      console.error('[chapter.plan.persist]', error.message)
      return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
    }
    const result = parsePersistResult(data)
    if (result.status === 'memory_pending') return { ok: false, error: 'CONTINUITY_CONTEXT_PENDING' }
    if (result.status !== 'stored' && (isReplacing || (result.status !== 'exists' && result.status !== 'stale'))) {
      return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
    }
    const saved = SerialStateSchema.safeParse(result.serial_state)
    if (!saved.success || !saved.data.chapterPlans.some(plan => plan.chapter === input.sequence)) {
      return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
    }
    return { ok: true, state: saved.data }
  } catch (error) {
    console.error('[chapter.plan.persist]', error instanceof Error ? error.message : 'unknown')
    return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
  }
}
