import { streamText } from 'ai'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { EDITORIAL_RULES, EVAL_JUDGE_PROMPT, applyDirectLanguageRule, checkNeedsRevision, missingPlanEvidenceIssues, reviewParagraphs, validateEvalEvidence } from '@/lib/eval-judge'
import { inspectChapter, planContext, SerialStateSchema, extractThemeDirectives, type ContinuityIssue, type SerialState } from '@/lib/serial-continuity'
import { acquireAiRequestGuard } from '@/lib/ai-request-guard'
import { hasEarlierParagraph } from '@/lib/paragraph-summary'
import { activeLorePrompt } from '@/lib/lore-activation'

export const maxDuration = 120
export const runtime = 'nodejs'

const requestSchema = z.object({
  storyId: z.string().uuid().optional(),
  sequence: z.number().int().positive().optional(),
  replacementSegmentId: z.string().uuid().optional(),
  locale: z.enum(['zh', 'zh-TW', 'en']).optional(),
  content: z.string().max(50000).optional(),
  text: z.string().max(50000).optional(),
  instruction: z.string().max(4000).optional(),
}).refine(data => !!(data.content?.trim() || data.text?.trim()), {
  message: 'content or text must be provided'
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return new Response('请先登录。', { status: 401 })
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  }

  const rawText = (parsed.data.content || parsed.data.text || '').trim()
  if (rawText.length < 10) {
    return Response.json({ error: 'TEXT_TOO_SHORT', message: '文字过短，无需质检。' }, { status: 400 })
  }

  const guard = await acquireAiRequestGuard(user.id, 'evaluate')
  if (!guard.ok) return Response.json({ error: guard.error, retryable: guard.status === 503 }, { status: guard.status })

  try {
  let continuityIssues: ContinuityIssue[] = []
  let contextComplete = false
  let serialState: SerialState | null = null
  let chapterPlan: SerialState['chapterPlans'][number] | undefined
  let reviewedMemorySequence = 0
  let outputLocale: 'zh' | 'zh-TW' | 'en' = parsed.data.locale || 'zh'
  let savedPremise = ''
  let priorChapterExcerpt = ''
  let relevantLore = '无'
  if (parsed.data.storyId && parsed.data.sequence) {
    const [storyResult, priorResult, loreResult] = await Promise.all([
      supabase.from('stories').select('premise, settings, last_memory_sequence').eq('id', parsed.data.storyId).eq('user_id', user.id).single(),
      supabase.from('story_segments').select('content').eq('story_id', parsed.data.storyId)
        .lt('sequence', parsed.data.sequence).order('sequence', { ascending: false }).limit(1),
      supabase.from('lore_cards')
        .select('name, aliases, category, content, entity_state, pinned').eq('story_id', parsed.data.storyId),
    ])
    const story = storyResult.data
    if (!story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
    savedPremise = story.premise || ''
    if (!parsed.data.locale) {
      const savedLocale = (story.settings as Record<string, unknown>)?.language
      if (savedLocale === 'zh' || savedLocale === 'zh-TW' || savedLocale === 'en') outputLocale = savedLocale
    }
    let rawState: unknown = (story.settings as Record<string, unknown>)?.serialState
    if (parsed.data.replacementSegmentId) {
      const { data: segment } = await supabase.from('story_segments').select('id').eq('id', parsed.data.replacementSegmentId).eq('story_id', parsed.data.storyId).eq('sequence', parsed.data.sequence).single()
      if (!segment) return Response.json({ error: 'SEGMENT_NOT_FOUND' }, { status: 404 })
      const { data: snapshot } = await getSupabaseAdmin().from('serial_state_snapshots').select('state').eq('story_id', parsed.data.storyId).eq('chapter', parsed.data.sequence - 1).single()
      rawState = snapshot?.state
    }
    const stateResult = SerialStateSchema.safeParse(rawState)
    const { data: prior, error: priorError } = priorResult
    priorChapterExcerpt = prior?.[0]?.content?.slice(-1000) || ''
    const { data: loreCards, error: loreError } = loreResult
    if (loreError) return Response.json({ error: 'LORE_CONTEXT_PENDING' }, { status: 503 })
    relevantLore = activeLorePrompt(loreCards || [], `${rawText}\n${parsed.data.instruction || ''}`, card =>
      `${card.name}（${card.category}）：${card.content}${card.entity_state ? `\n当前状态：${JSON.stringify(card.entity_state)}` : ''}`, 4000)
    if (!priorError && stateResult.success) {
      reviewedMemorySequence = parsed.data.replacementSegmentId ? parsed.data.sequence - 1 : story.last_memory_sequence
      serialState = stateResult.data
      if (serialState.themeDirectives.length === 0 && savedPremise) {
        serialState.themeDirectives = extractThemeDirectives(savedPremise)
      }
      chapterPlan = stateResult.data.chapterPlans.find(plan => plan.chapter === parsed.data.sequence)
      continuityIssues = inspectChapter(rawText, stateResult.data, parsed.data.sequence, (prior || []).map(item => item.content))
      try {
        if (await hasEarlierParagraph(getSupabaseAdmin(), parsed.data.storyId, parsed.data.sequence, rawText))
          continuityIssues.push({ code: 'REPEATED_PARAGRAPH', detail: '整段正文与前章重复', blocking: true })
      } catch { return Response.json({ error: 'CONTINUITY_CONTEXT_PENDING' }, { status: 503 }) }
      contextComplete = !!chapterPlan && (parsed.data.replacementSegmentId ? true : story.last_memory_sequence === parsed.data.sequence - 1)
    }
  }

  let ai
  try {
    ai = await getAiModel()
  } catch (error) {
    console.error('[eval.config]', error instanceof Error ? error.message : 'AI provider config error')
    return new Response('AI 质检服务暂未配置。', { status: 503 })
  }

  try {
    const languageInstruction = outputLocale === 'en'
      ? 'Write every user-facing explanation, feedback field, and rule detail in English. Keep each rule field exactly equal to its canonical Chinese rule name from the prompt. Copy evidence quotes exactly from the story text and keep them in the original language.'
      : outputLocale === 'zh-TW'
        ? '所有面向使用者的說明、評語與規則細節都請使用繁體中文。rule 欄位必須保留提示中指定的標準中文規則名稱。證據引文須逐字引用正文，並保留原文語言。'
        : '所有面向使用者的说明、评语与规则细节都请使用简体中文。rule 字段必须保留提示中指定的标准中文规则名称。证据引文须逐字引用正文，并保留原文语言。'
    const trimmedText = rawText.slice(0, 20000)
    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: ai.model as any,
      system: `${EVAL_JUDGE_PROMPT}\n\n${languageInstruction}`,
      prompt: `请对以下小说文本进行严格质检打分，并给出剧情推进及承诺兑现的正文原句证据。不得把未发生的情节算作已完成。尤其检查正文是否采纳用户设定和本章指令，是否用同样的冲突、训话、动作或句式反复填充。\n\n[用户保存的原始设定]\n${savedPremise || '无'}\n\n[用户本章指令]\n${parsed.data.instruction || '无单独指令'}\n\n[相关设定卡]\n${relevantLore}\n\n${serialState && serialState.themeDirectives.length ? `[题材核心指令——requestAdherence 必须逐项核查]\n${serialState.themeDirectives.map(d => `- [${d.id}] ${d.description}（频率: ${d.frequency === 'every' ? '每章必须' : d.frequency === 'most' ? '大多数章' : '弧线级'}）`).join('\n')}\n如果本章正文缺少上述任何「每章必须」指令所要求的内容，requestAdherence.followed 必须为 false，detail 中须指出缺失了哪条指令。\n\n` : ''}[上一章结尾，供检查跨章重复]\n${priorChapterExcerpt || '无'}\n\n[全书约束及本章计划]\n${serialState && chapterPlan ? planContext(serialState, parsed.data.sequence!, 4000) : '无'}\n\n[本章正文（段落编号仅供定位，不属于正文）]\n${reviewParagraphs(trimmedText).map((paragraph, index) => `[P${index + 1}] ${paragraph}`).join('\n\n')}\n\n必须填写 literaryScores、plotEvidence、paragraphComments 和 requestAdherence。requestAdherence 要逐项核查原始设定、本章指令和相关设定卡，任何明确要求被忽略或违背时 followed 必须为 false，并在 detail 写出具体要求。对具体问题给出逐段 CR 式意见：段落号、原文引句、具体原因、可执行改法。原始设定或本章指令被忽略时，指出对应段落以及被忽略的要求。没有段落问题时 paragraphComments 返回 []。plotEvidence.quote 直接复制正文中唯一的剧情推进原句；resolvedPromises 对每个已兑现的到期承诺填写原 ID 和兑现原句。不得用概述代替引文。${chapterPlan ? `\n\n本章计划存在时必须额外填写 planEvidence：objectiveQuote 是证明目标推进或完成的正文原句；beats 必须按原顺序逐项列出这些节拍，并为每项提供正文引文；requiredPayoffs 必须逐项列出全部必需回收点并提供正文引文。beat/payoff 字段必须与计划文字完全一致。若目标、节拍或回收点没有完成，对应 quote 必须填空字符串，不得编造证据；仍须逐项列出。\n计划目标：${chapterPlan.objective}\n计划节拍：${JSON.stringify(chapterPlan.beats)}\n必需回收点：${JSON.stringify(chapterPlan.requiredPayoffs)}` : ''}`,
      temperature: 0.1,
      maxOutputTokens: 8000,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(110000)]),
      maxRetries: 0,
    })

    const response = await result
    const fullText = await response.text
    const usage = await response.usage
    console.info('[ai.evaluate.finish]', { storyId: parsed.data.storyId, sequence: parsed.data.sequence, provider: ai.provider, model: ai.modelName, finishReason: await response.finishReason, usage })
    let clean = fullText.trim()
    if (clean.startsWith('```json')) clean = clean.substring(7)
    if (clean.startsWith('```')) clean = clean.substring(3)
    if (clean.endsWith('```')) clean = clean.substring(0, clean.length - 3)

    const modelReview = validateEvalEvidence(JSON.parse(clean.trim()), rawText, chapterPlan)
    const reviewedRules = new Set(modelReview.evaluations.map(item => item.rule))
    if (modelReview.evaluations.length !== EDITORIAL_RULES.length ||
      EDITORIAL_RULES.some(rule => !reviewedRules.has(rule))) throw new Error('Incomplete editorial rules')
    if (!modelReview.requestAdherence || !Array.isArray(modelReview.paragraphComments) ||
      ((modelReview.evaluations.some(item => item.violated) || !modelReview.requestAdherence.followed) && modelReview.paragraphComments.length === 0)) throw new Error('Missing paragraph review')
    const evalResult = applyDirectLanguageRule(modelReview, rawText, outputLocale)
    evalResult.evaluations = evalResult.evaluations.map(item => ({ ...item, deduction: Math.abs(item.deduction) }))
    const literaryAvg = evalResult.literaryScores
      ? Math.round((evalResult.literaryScores.prose + evalResult.literaryScores.continuity + evalResult.literaryScores.plotProgress) / 3)
      : 100
    const deductions = evalResult.evaluations.reduce((total, item) => total + Math.abs(item.deduction), 0)
    evalResult.base_score = literaryAvg
    evalResult.final_score = Math.max(0, literaryAvg - deductions)
    const evidence = evalResult.plotEvidence
    if (!evidence) throw new Error('Missing plot evidence')
    if (chapterPlan && evalResult.planEvidence) continuityIssues.push(...missingPlanEvidenceIssues(chapterPlan, evalResult.planEvidence, outputLocale))
    if (serialState && parsed.data.sequence) {
      const due = serialState.promises.filter(item => !item.resolvedBy && item.dueChapter <= parsed.data.sequence!)
      for (const item of due) if (!evidence.resolvedPromises.some(paid => paid.id === item.id && !!paid.quote && rawText.includes(paid.quote))) continuityIssues.push({ code: 'OVERDUE_PROMISE', detail: item.description, evidence: item.evidence.quote, blocking: true })
      if (parsed.data.sequence >= serialState.localArc.dueChapter && !serialState.localArc.resolvedBy &&
        (!evidence.localArcPayoffQuote || !rawText.includes(evidence.localArcPayoffQuote))) continuityIssues.push({ code: 'LOCAL_ARC_OPEN', detail: serialState.localArc.goal, blocking: true })
    }
    const reviewStatus = contextComplete ? 'complete' : 'incomplete'
    if (!contextComplete) continuityIssues.push({ code: 'MISSING_CONTEXT', detail: '缺少全书计划或前情，未完成连续性评审', blocking: true })
    evalResult.continuityIssues = continuityIssues
    evalResult.reviewStatus = reviewStatus
    const needsRevision = checkNeedsRevision(evalResult)
    if (!needsRevision && contextComplete && parsed.data.storyId && parsed.data.sequence) {
      const admin = getSupabaseAdmin()
      const { error: receiptError } = await admin.from('story_review_receipts').upsert({
        story_id: parsed.data.storyId, user_id: user.id, sequence: parsed.data.sequence,
        content_hash: createHash('sha256').update(rawText).digest('hex'),
        reviewed_memory_sequence: reviewedMemorySequence,
        created_at: new Date().toISOString(),
      })
      if (receiptError) throw new Error(`Review receipt failed: ${receiptError.message}`)
    }

    return Response.json({
      ...evalResult,
      needsRevision,
    })
  } catch (error) {
    console.error('[eval.run]', error instanceof Error ? error.message : 'unknown error')
    const incompleteMessage = outputLocale === 'en'
      ? 'Review did not finish. The review timed out, could not be parsed, or lacked evidence. Please try again.'
      : outputLocale === 'zh-TW'
        ? '複核未完成：可能逾時、解析失敗或證據不足，請重試。'
        : '评审未完成：可能超时、解析失败或证据不足，请重试。'
    return Response.json({
      reviewStatus: 'incomplete',
      base_score: 100,
      evaluations: [],
      final_score: 0,
      feedback: incompleteMessage,
      continuityIssues: [{ code: 'REVIEW_FAILED', detail: incompleteMessage, blocking: true }],
      needsRevision: true,
    }, { status: 200 })
  }
  } finally {
    await guard.release()
  }
}
