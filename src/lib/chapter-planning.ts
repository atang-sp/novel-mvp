import { chapterHandoffPrompt } from '@/lib/chapter-handoff'
import { generateText, Output } from 'ai'
import { z, ZodError } from 'zod'
import { getAiModel } from '@/lib/ai-provider'
import {
  GeneratedChapterPlanSchema,
  SerialStateSchema,
  disciplineSpecSchema,
  getCurrentVolume,
  parseJsonObject,
  sanitizeDisciplineSpec,
  shouldPromptNextVolume,
  suggestNextDisciplineBeat,
  tryRepairJson,
  type SerialState,
} from '@/lib/serial-continuity'
import { analyzeDisciplineContext } from '@/lib/prompts/shared'
import {
  collectDisciplineHistory,
  findSpecCollisions,
  formatCollisionRepairNote,
  formatVariationDirective,
  planDisciplineVariation,
} from '@/lib/discipline-variation'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'
import { formatHandoffSearchText, formatWritingMemory, writingMemory, writingOutline } from '@/lib/memory-context'
import { activeLorePrompt, type ActivatableLoreCard } from '@/lib/lore-activation'
import { continuationPlanSchema, retiredPlanDirectionsSchema, type GenerationWritingContext, type WritingReference } from './generation-writing-context'
import { withoutReferencedFacts } from './writing-references'
import { chapterPlanVersion } from './scoped-chapter-plan'
import { getPromptProvider } from './prompts/index'
import { acquireAiSlot, AiThrottleTimeoutError } from './ai-throttle'
import { classifyAiProviderError, logAppError } from './app-error-log'

type AdminClient = ReturnType<typeof getSupabaseAdmin>
type PlanInput = {
  admin: AdminClient
  storyId: string
  userId: string
  sequence: number
  directions?: string
  latestDirection?: string
  existingProse?: string
  premise: string
  outline?: string | null
  reviewPreferences?: string
  refresh?: boolean
  continuationPlan?: SerialState['chapterPlans'][number]
  scopedRefresh?: boolean
  directionSources?: { key: string; text: string }[]
  inheritedPlanChanges?: GenerationWritingContext['planChanges']
  referencePrompt?: string
  references?: WritingReference[]
  settings: Record<string, unknown>
  priorEnding?: string
  refillGuidance?: string
  saveRefillPlan?: (plan: SerialState['chapterPlans'][number]) => Promise<string | null>
  lengthRange?: string
  loreCards?: (ActivatableLoreCard & { category: string; content: string; entity_state: unknown })[]
  signal?: AbortSignal
  timing?: import('./generation-timing').GenerationTiming
  beforeModel?: () => Promise<void>
}

type PlanResult = { ok: true; state: SerialState; continuationPlan?: SerialState['chapterPlans'][number]; refillPlanVersion?: string; planChanges?: GenerationWritingContext['planChanges'] } | { ok: false; error: 'CHAPTER_PLAN_UNAVAILABLE' | 'CONTINUITY_CONTEXT_PENDING' | 'GENERATION_TIMEOUT' }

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

const planChanges = z.object({
  replacedBeats: z.array(z.string()).max(50),
  replacedPayoffs: z.array(z.string()).max(50),
  retiredDirections: retiredPlanDirectionsSchema.default([]),
  completed: z.array(z.object({ item: z.string(), quote: z.string().min(3).max(500) })).max(50).default([]),
})

function parsePlanPayload(rawText: string, sequence: number) {
  let obj: unknown
  try {
    obj = parseJsonObject(rawText)
  } catch (syntaxError) {
    const repaired = tryRepairJson(rawText)
    if (!repaired) throw syntaxError
    obj = repaired
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new SyntaxError('Chapter plan output is not a JSON object')
  }
  const parsed: Record<string, unknown> = { ...(obj as Record<string, unknown>), chapter: sequence }
  if (parsed.disciplineSpec !== undefined) {
    const specResult = disciplineSpecSchema.safeParse(parsed.disciplineSpec)
    if (!specResult.success) {
      delete parsed.disciplineSpec
    } else {
      parsed.disciplineSpec = sanitizeDisciplineSpec(specResult.data)
    }
  }
  const plan = GeneratedChapterPlanSchema.parse(parsed)
  return { parsed, plan }
}

const PLAN_TIMEOUT_MS = 25_000
const MIN_PLAN_REPAIR_BUDGET_MS = 10_000

export async function ensureChapterPlan(input: PlanInput): Promise<PlanResult> {
  const parsedState = SerialStateSchema.safeParse(input.settings.serialState)
  if (!parsedState.success) return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
  const current = parsedState.data
  const hasExistingPlan = current.chapterPlans.some(plan => plan.chapter === input.sequence)
  if (!input.refresh && (hasExistingPlan || input.continuationPlan)) return { ok: true, state: current }

  let generatedPlan
  const deadline = Date.now() + PLAN_TIMEOUT_MS
  const timeoutController = new AbortController()
  const timeoutTimer = setTimeout(() => timeoutController.abort(), PLAN_TIMEOUT_MS)
  if (typeof timeoutTimer === 'object' && 'unref' in timeoutTimer) timeoutTimer.unref()
  const basePlan = current.chapterPlans.find(plan => plan.chapter === input.sequence)
  const scopedPrior = input.scopedRefresh ? input.continuationPlan ?? basePlan : undefined
  const preferences = input.reviewPreferences?.trim()
  const directions = input.directions?.trim()
  const latestDirection = input.latestDirection?.trim()
  const tagIds = Array.isArray(input.settings.tagIds) ? input.settings.tagIds.filter((id): id is string => typeof id === 'string') : []
  const elementIds = Array.isArray(input.settings.elementIds) ? input.settings.elementIds.filter((id): id is string => typeof id === 'string') : []
  const discipline = analyzeDisciplineContext({
    creationMode: typeof input.settings.creationMode === 'string' ? input.settings.creationMode : undefined,
    styleId: typeof input.settings.styleId === 'string' ? input.settings.styleId : undefined,
    tagIds,
    elementIds,
    background: input.premise,
    notes: typeof input.settings.notes === 'string' ? input.settings.notes : undefined,
    reviewPreferences: preferences,
    chapterGoal: directions,
    latestDirection,
    sequence: input.sequence,
  })
  let providerName: string | undefined
  let lastRawText = ''
  try {
    const ai = await getAiModel({ purpose: 'judge' }, input.timing?.http('plan'))
    providerName = ai.provider
    const prose = input.existingProse
    const locale = typeof input.settings.language === 'string' ? input.settings.language : 'zh'
    const outline = writingOutline(input.settings, input.outline, locale)
    const focus = [latestDirection || directions, prose?.slice(-1500)].filter(Boolean).join('\n')
    const memory = writingMemory(withoutReferencedFacts(current, input.references ?? []), input.sequence, focus)
    const memoryText = formatWritingMemory(memory, locale)
    const prompts = getPromptProvider(locale)
    const lore = activeLorePrompt(input.loreCards || [],
      [focus, input.premise, prose, formatHandoffSearchText(memory)].filter(Boolean).join('\n'),
      card => prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state, card.aliases), 4000, focus)
    const priorPlan = scopedPrior ?? (input.refresh ? current.chapterPlans.find(plan => plan.chapter === input.sequence) : undefined)
    const currentVolume = getCurrentVolume(current, input.sequence)
    const suggestedBeat = (currentVolume || current.disciplineLog.length > 0 || current.chapterPlans.some(p => p.disciplineBeat))
      ? suggestNextDisciplineBeat(current.chapterPlans, input.sequence, currentVolume)
      : undefined
    const volumePromptNote = currentVolume
      ? `[当前分卷目标] 第${currentVolume.index}卷「${currentVolume.title}」（第${currentVolume.chapterRange[0]}–${currentVolume.chapterRange[1]}章）：${currentVolume.goal}｜关系阶段：${currentVolume.relationshipStage}｜卷末高潮：${currentVolume.climax}｜惩罚强度：${currentVolume.punishmentIntensity}${shouldPromptNextVolume(current, input.sequence) ? '。本卷即将收尾，请在 requiredPayoffs 或结尾交代向下一卷过渡的引子，并提示作者规划下一卷。' : ''}`
      : ''
    const beatNote = suggestedBeat
      ? `建议本章 disciplineBeat 为 "${suggestedBeat}"（若前两章连续安排了正面惩罚 scene，本章建议转为 aftermath 或 none，避免节奏疲劳；可选返回 disciplineBeat）。`
      : ''
    const needsDisciplineSpec =
      !discipline.suppressDisciplineGuidance &&
      !discipline.negatesPunishment &&
      (discipline.hasExplicitPunishmentIntent || suggestedBeat === 'scene')
    const disciplineSpecPrompt = needsDisciplineSpec
      ? `[惩戒执行规格规划] 若本章包含实际管教或惩罚（且作者未要求“只训不打/打断/暂缓”），请将 disciplineBeat 设为 "scene"，并附加 disciplineSpec 对象（6 个必填字段，全程使用直白白话，严禁出现“臀部/臀峰/臀瓣/臀腿交界/臀沟/褪去衣物/裸露的皮肤”等书面委婉词，避免抽象词）：
- trigger：本次具体诱因与对质导火索（2-160字，不复用旧章套路）
- implement：本次选用的具体刑具（1-80字，如作者未指定，尽量避开近期已用刑具）
- exposureAndPosition：用直白白话明确脱裤/光屁股程度与受罚姿势（2-160字，如“自己脱了裤子光着屁股趴在桌沿”）
- intensityArc：分阶段落刑节奏与破防点（2-200字，写明起手→加压/挣扎→结束条件，所列阶段与下数须能在正文中完整执行、绝不中途缩水或略过）
- lectureAngle：紧扣当下事件的个性化训话切入点（2-160字，严禁任何形式的报数/自己数着/复述规矩/重复为什么挨打）
- aftermathState：惩后必须留下的具体伤势、姿势受限或关系变化（2-160字，用“屁股/大腿”等白话描述部位）`
      : ''
    // Code, not the model, decides what is off-limits this chapter (implement / posture / place / mood / reason / aftermath).
    const variationHistory = needsDisciplineSpec ? collectDisciplineHistory(current, input.sequence) : []
    const variationPlan = needsDisciplineSpec
      ? planDisciplineVariation({
        history: variationHistory,
        sequence: input.sequence,
        seed: input.storyId,
        authorFocus: [latestDirection, directions].filter(Boolean).join('\n'),
        settingText: [input.premise, typeof input.settings.notes === 'string' ? input.settings.notes : '', preferences].filter(Boolean).join('\n'),
      })
      : undefined
    const variationDirective = variationPlan ? formatVariationDirective(variationPlan, variationHistory.length > 0) : ''
    const prompt = [
      latestDirection && `[作者本次指令]\n${latestDirection}`,
      directions && `[作者当前生效指令]\n${directions}`,
      `请为第${input.sequence}章给出 objective、2 至 5 个 beats 和 0 至 6 个 requiredPayoffs。objective 为字符串，beats 与 requiredPayoffs 均为字符串数组。每条 beat 必须写明具体人物行动/对峙/抉择及随之产生的结果变化（避免“渲染气氛”“积累张力”等空泛注水描述），每项须能由正文中的事件或原句核验。`,
      volumePromptNote,
      beatNote,
      disciplineSpecPrompt,
      variationDirective,
      input.lengthRange && `本次目标新增篇幅：${input.lengthRange}。作者另有指定时以作者为准。`,
      '依据既定事实和章末交接规划。需要改变时间、地点、人物状态或物品归属时，安排可理解的过渡。安排行将到期或已经到期的承诺。',
      priorPlan && `[待调整的本章计划]\n${JSON.stringify(priorPlan)}`,
      scopedPrior ? '只调整断点之后的计划，objective 写当前目标，beats 与 requiredPayoffs 只列新增项。另返回 replacedBeats、replacedPayoffs，逐字复制旧计划中尚未发生且与本次指令明确冲突的项；没有则返回空数组。保留相容项。新增节拍只写可核查的最小动作。沿用已有的人物分工，不指定作者和正文尚未确定的人物分工、手续或道具。不把独立到期承诺重复列为新增节拍。completed 列出已经发生的旧项，每项包括旧计划原文 item 及已有草稿的逐字 quote。勿撤销已经发生的剧情或独立到期承诺。' :
        priorPlan && '保留尚待完成的相容节拍和独立到期承诺。',
      input.scopedRefresh && input.directionSources?.length && `[可调整的旧作者指令]
${JSON.stringify(input.directionSources)}
如旧作者指令的独立叙事条款与本次指令明确冲突且尚未落实，返回 retiredDirections [{key,quote}]。quote 只逐字复制要取代的完整条款，不含相邻相容条款。没有则返回 []。不得移除既定事实或独立承诺。`,
      input.referencePrompt,
      `[故事设定]\n${input.premise.slice(0, 6000)}`,
      preferences && `[作品创作与质检偏好]\n${preferences}`,
      outline,
      lore !== '无' && `[相关设定卡]\n${lore}`,
      memoryText && `[剧情进度与既定事实]\n${memoryText}`,
      input.priorEnding && chapterHandoffPrompt(input.priorEnding),
      input.refillGuidance,
      prose && `[本章已有草稿]\n${prose.length <= 8000 ? prose : `${prose.slice(0, 4000)}\n…\n${prose.slice(-4000)}`}\n区分已有正文中已经完成的事件和待推进事项，只规划断点之后的新增部分。沿用相容事实，按最新指示展开人物选择、互动与后果，慢写时不强加冲突或转折。`,
    ].filter(Boolean).join('\n\n').toWellFormed()

    const abortSignal = input.signal
      ? AbortSignal.any([input.signal, timeoutController.signal])
      : timeoutController.signal
    const waitBudget = Math.max(500, Math.min(10_000, deadline - Date.now() - 8_000))
    const slot = acquireAiSlot(waitBudget, abortSignal)
    const release = await (input.timing?.measure('planQueueMs', slot) ?? slot)
    let parsedAndValidated: ReturnType<typeof parsePlanPayload>
    try {
      const structuredOutput = typeof Output?.json === 'function' ? { output: Output.json() } : {}
      const callPlanModel = async (callPrompt: string, maxRetries: number) => {
        await input.beforeModel?.()
        abortSignal.throwIfAborted()
        const result = await generateText({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          model: ai.model as any,
          ...structuredOutput,
          system: '你是连载小说的剧情策划。只返回一个 JSON 对象，不要 Markdown 或解释。保持既定事实连贯，以作者当前指令决定后续剧情。计划中的承诺仍待正文兑现。',
          prompt: callPrompt,
          temperature: 0.2,
          abortSignal,
          maxOutputTokens: 1500,
          maxRetries,
        })
        lastRawText = result.text
        console.info('[ai.chapter-plan.finish]', { storyId: input.storyId, sequence: input.sequence, provider: ai.provider, model: ai.modelName, finishReason: result.finishReason, usage: result.usage })
        return result
      }

      const first = await callPlanModel(prompt, 1)
      try {
        parsedAndValidated = parsePlanPayload(first.text, input.sequence)
      } catch (parseError) {
        const isSchemaOrJsonError = parseError instanceof SyntaxError || parseError instanceof ZodError || (parseError instanceof Error && parseError.name === 'ZodError')
        const remaining = deadline - Date.now()
        if (!isSchemaOrJsonError || remaining < MIN_PLAN_REPAIR_BUDGET_MS || abortSignal.aborted) {
          throw parseError
        }
        const errHint = parseError instanceof Error ? parseError.message.slice(0, 400) : 'invalid json'
        const repairPrompt = `${prompt}\n\n[JSON 格式修复要求]\n上一次返回无法解析或校验失败（${errHint}）。请严格仅返回一个合法 JSON 对象：包含字符串 objective、2 至 5 个条目的字符串数组 beats、0 至 6 个条目的字符串数组 requiredPayoffs${scopedPrior ? '，以及 replacedBeats、replacedPayoffs、completed 数组' : ''}。`
        const repaired = await callPlanModel(repairPrompt, 0)
        parsedAndValidated = parsePlanPayload(repaired.text, input.sequence)
      }

      // Similarity / exclusion gate: if the planned scene repeats a recent one, ask once for only the colliding fields.
      const plannedSpec = parsedAndValidated.plan.disciplineSpec
      if (variationPlan && plannedSpec && !discipline.negatesPunishment) {
        const collisions = findSpecCollisions(plannedSpec, variationPlan, variationHistory)
        let repaired = false
        if (collisions.length > 0 && deadline - Date.now() >= MIN_PLAN_REPAIR_BUDGET_MS && !abortSignal.aborted) {
          try {
            const retried = await callPlanModel(
              `${prompt}\n\n[上一次返回]\n${JSON.stringify(parsedAndValidated.parsed)}\n\n${formatCollisionRepairNote(collisions)}`,
              0,
            )
            const candidate = parsePlanPayload(retried.text, input.sequence)
            const remaining = candidate.plan.disciplineSpec
              ? findSpecCollisions(candidate.plan.disciplineSpec, variationPlan, variationHistory)
              : collisions
            if (candidate.plan.disciplineSpec && remaining.length < collisions.length) {
              parsedAndValidated = candidate
              repaired = true
            }
          } catch (retryError) {
            // The first plan is valid; a failed variation retry must never fail the chapter. Client aborts still propagate.
            if (input.signal?.aborted) throw retryError
          }
        }
        if (collisions.length > 0) {
          console.info('[ai.chapter-plan.variation]', { storyId: input.storyId, sequence: input.sequence, collisions: collisions.map(item => item.dimension), repaired })
        }
      }
    } finally {
      release()
    }

    const { parsed } = parsedAndValidated
    generatedPlan = parsedAndValidated.plan
    const retiredDirections = input.scopedRefresh ? retiredPlanDirectionsSchema.parse(
      (parsed as { retiredDirections?: unknown }).retiredDirections ?? []).filter(item =>
      input.directionSources?.some(source => source.key === item.key && source.text.includes(item.quote))) : []
    const mergedRetired = [...input.inheritedPlanChanges?.retiredDirections ?? [], ...retiredDirections].slice(-30)
    const saveRefill = async (plan: SerialState['chapterPlans'][number]) => {
      const version = await input.saveRefillPlan?.(plan)
      if (!version) return { ok: false as const, error: 'CONTINUITY_CONTEXT_PENDING' as const }
      return { ok: true as const, state: { ...current, chapterPlans: [
        ...current.chapterPlans.filter(item => item.chapter !== input.sequence), plan,
      ] }, refillPlanVersion: version }
    }
    if (input.scopedRefresh && !scopedPrior) {
      if (input.saveRefillPlan) {
        const saved = await saveRefill(generatedPlan)
        return saved.ok ? { ...saved, continuationPlan: generatedPlan, planChanges: {
          baseVersion: chapterPlanVersion(generatedPlan), newBeats: generatedPlan.beats, newPayoffs: generatedPlan.requiredPayoffs, retiredDirections: mergedRetired,
        } } : saved
      }
      return { ok: true, state: current, continuationPlan: generatedPlan,
        planChanges: { baseVersion: chapterPlanVersion(basePlan), newBeats: generatedPlan.beats, newPayoffs: generatedPlan.requiredPayoffs, retiredDirections: mergedRetired } }
    }
    if (scopedPrior) {
      const changes = planChanges.parse(parsed)
      const completed = new Set(changes.completed.filter(item => !!prose?.includes(item.quote)).map(item => item.item))
      const merge = (items: string[], replaced: string[], added: string[]) =>
        [...new Set([...items.filter(item => completed.has(item) || !replaced.includes(item)), ...added])]
      const reconciled = {
        ...generatedPlan,
        beats: merge(scopedPrior.beats, changes.replacedBeats, generatedPlan.beats),
        requiredPayoffs: merge(scopedPrior.requiredPayoffs, changes.replacedPayoffs, generatedPlan.requiredPayoffs),
        disciplineBeat: discipline.negatesPunishment
          ? (generatedPlan.disciplineBeat ?? 'none')
          : (generatedPlan.disciplineBeat ?? scopedPrior.disciplineBeat),
        ...(discipline.negatesPunishment
          ? { disciplineSpec: undefined }
          : (generatedPlan.disciplineSpec ?? scopedPrior.disciplineSpec)
            ? { disciplineSpec: generatedPlan.disciplineSpec ?? scopedPrior.disciplineSpec }
            : {}),
      }
      const continuationPlan = continuationPlanSchema.parse(reconciled)
      const saved = input.saveRefillPlan ? await saveRefill(continuationPlan) : { ok: true as const, state: current }
      if (!saved.ok) return saved
      return { ...saved, continuationPlan, planChanges: {
        baseVersion: chapterPlanVersion(input.saveRefillPlan ? continuationPlan : basePlan),
        newBeats: generatedPlan.beats.filter(item => !scopedPrior.beats.includes(item)),
        newPayoffs: generatedPlan.requiredPayoffs.filter(item => !scopedPrior.requiredPayoffs.includes(item)),
        retiredDirections: mergedRetired,
      } }
    }
    if (input.saveRefillPlan) return await saveRefill(generatedPlan)
  } catch (error) {
    const timedOut = timeoutController.signal.aborted
    const classified = error instanceof AiThrottleTimeoutError ? null : classifyAiProviderError(error, { fallbackCode: 'CHAPTER_PLAN_UNAVAILABLE' })
    await logAppError({
      source: 'chapter_plan_generate',
      route: 'ensureChapterPlan',
      level: error instanceof AiThrottleTimeoutError ? 'warn' : 'error',
      errorCode: timedOut ? 'GENERATION_TIMEOUT' : error instanceof AiThrottleTimeoutError ? 'SERVER_BUSY' : 'CHAPTER_PLAN_UNAVAILABLE',
      userId: input.userId,
      storyId: input.storyId,
      provider: providerName,
      upstreamStatus: classified?.upstreamStatus,
      error,
      details: {
        sequence: input.sequence,
        scopedRefresh: Boolean(input.scopedRefresh),
        rawSnippet: lastRawText ? lastRawText.slice(0, 300) : undefined,
      },
    })
    return { ok: false, error: timedOut ? 'GENERATION_TIMEOUT' : 'CHAPTER_PLAN_UNAVAILABLE' }
  } finally {
    clearTimeout(timeoutTimer)
  }

  try {
    input.signal?.throwIfAborted()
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
      await logAppError({ source: 'chapter_plan_persist', route: 'ensureChapterPlan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', userId: input.userId, storyId: input.storyId, error, details: { sequence: input.sequence, rpcName } })
      return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
    }
    const result = parsePersistResult(data)
    if (result.status === 'memory_pending') return { ok: false, error: 'CONTINUITY_CONTEXT_PENDING' }
    if (result.status !== 'stored' && (isReplacing || (result.status !== 'exists' && result.status !== 'stale'))) {
      await logAppError({ source: 'chapter_plan_persist', route: 'ensureChapterPlan', level: 'warn', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', userId: input.userId, storyId: input.storyId, details: { sequence: input.sequence, rpcStatus: result.status } })
      return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
    }
    const saved = SerialStateSchema.safeParse(result.serial_state)
    if (!saved.success || !saved.data.chapterPlans.some(plan => plan.chapter === input.sequence)) {
      await logAppError({ source: 'chapter_plan_persist', route: 'ensureChapterPlan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', userId: input.userId, storyId: input.storyId, error: saved.success ? undefined : saved.error, details: { sequence: input.sequence, rpcStatus: result.status } })
      return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
    }
    if (result.status === 'stored' && (generatedPlan.disciplineBeat || (generatedPlan.disciplineSpec && !discipline.negatesPunishment))) {
      const overlaidState: SerialState = {
        ...saved.data,
        chapterPlans: saved.data.chapterPlans.map(plan =>
          plan.chapter === input.sequence
            ? {
                ...plan,
                ...(plan.disciplineBeat ? {} : generatedPlan.disciplineBeat ? { disciplineBeat: generatedPlan.disciplineBeat } : {}),
                ...(plan.disciplineSpec || discipline.negatesPunishment
                  ? {}
                  : generatedPlan.disciplineSpec
                    ? { disciplineSpec: generatedPlan.disciplineSpec }
                    : {}),
              }
            : plan,
        ),
      }
      return { ok: true, state: overlaidState }
    }
    return { ok: true, state: saved.data }
  } catch (error) {
    await logAppError({ source: 'chapter_plan_persist', route: 'ensureChapterPlan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', userId: input.userId, storyId: input.storyId, error, details: { sequence: input.sequence } })
    return { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
  }
}
