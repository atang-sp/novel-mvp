import { streamText } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { getSystemConfig } from '@/lib/config-db'
import { createClient } from '@/utils/supabase/server'
import { aiBaseURL, aiModel } from '@/lib/ai-config'
import { chapterStreamResponse } from '@/lib/chapter-stream'
import { chapterLengths, type ChapterLength } from '@/lib/chapter-lengths'

export const maxDuration = 60
export const runtime = 'nodejs'

const opencodeGo = createOpenAICompatible({
  name: 'opencode',
  apiKey: process.env.OPENCODE_GO_API_KEY,
  baseURL: aiBaseURL,
  headers: { 'User-Agent': 'novel-mvp/0.1.0' },
  includeUsage: true,
  transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-')
    ? { ...body, thinking: { type: 'disabled' } }
    : body,
})

export async function POST(req: Request) {
  const supabase = createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return new Response('请先登录。', { status: 401 })

  // ── 检查余额（含未初始化钱包的自愈补齐）───────────────────
  const { data: initialBalance, error: balanceError } = await supabase
    .from('user_balances')
    .select('credits')
    .eq('user_id', user.id)
    .single()

  let balance = initialBalance

  if (balanceError || !balance) {
    const { data: healed } = await supabase
      .from('user_balances')
      .upsert({ user_id: user.id, credits: 20, total_consumed: 0 }, { onConflict: 'user_id' })
      .select('credits')
      .single()

    if (healed) {
      balance = healed
    } else {
      return new Response('未找到账户余额，请重新登录或联系管理员。', { status: 403 })
    }
  }

  if (balance.credits <= 0) {
    return new Response('生成次数已用完，请联系管理员获取更多额度。', { status: 402 })
  }
  // ─────────────────────────────────────────────────────────

  const body = await req.json().catch(() => null)
  if (!body || typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 100000) {
    return new Response('请输入有效的创作要求（最多 100000 字符）。', { status: 400 })
  }
  const activeProvider = await getSystemConfig('ACTIVE_AI_PROVIDER') || 'opencode'
  const opencodeKey = await getSystemConfig('OPENCODE_GO_API_KEY') || ''
  const googleKey = await getSystemConfig('GOOGLE_AI_API_KEY') || ''

  let activeModel;
  if (activeProvider === 'google') {
    if (!googleKey) return new Response('尚未配置 Google AI 服务。', { status: 503 })
    const google = createGoogleGenerativeAI({ apiKey: googleKey })
    activeModel = google(aiModel)
  } else {
    if (!opencodeKey) return new Response('尚未配置 Opencode 服务。', { status: 503 })
    const opencodeGo = createOpenAICompatible({
      name: 'opencode',
      apiKey: opencodeKey,
      baseURL: aiBaseURL,
      headers: { 'User-Agent': 'novel-mvp/0.1.0' },
      includeUsage: true,
      transformRequestBody: body => typeof body.model === 'string' && body.model.startsWith('deepseek-'\)
        ? { ...body, thinking: { type: 'disabled' } }
        : body,
    })
    activeModel = opencodeGo(aiModel)
  }
  if (typeof body.storyId !== 'string') return new Response('缺少小说 ID。', { status: 400 })
  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id').eq('id', body.storyId).eq('user_id', user.id).single()
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })

  // ── 扣除余额（先扣后护航，若未吐字则自动全额补还）──────────
  const { error: deductError } = await supabase.rpc('deduct_credit', {
    p_user_id: user.id,
  })
  if (deductError) {
    console.error('[credits.deduct]', deductError.message)
    return new Response('扣除额度失败，请稍后重试。', { status: 500 })
  }

  let creditRefunded = false
  const refundCreditIfZeroOutput = async (reason: string) => {
    if (!creditRefunded) {
      creditRefunded = true
      try {
        await supabase.rpc('refund_credit', { p_user_id: user.id })
        console.info('[credits.refund]', { userId: user.id, reason })
      } catch (refundErr) {
        console.error('[credits.refund.failed]', refundErr)
      }
    }
  }
  // ─────────────────────────────────────────────────────────

  try {
    const length = chapterLengths[body.length as ChapterLength] || chapterLengths.short
    const startedAt = Date.now()
    let firstTextMs: number | undefined
    let characters = 0

    const temperature = typeof body.temperature === 'number' ? body.temperature : undefined;
    let variantPrompt = '';
    if (body.variantType === 'psychology') {
      variantPrompt = '\n\n[本次生成重点]\n请在此次生成中多侧重于人物深层的心理活动、情绪变化与内心的羞耻/敬畏感。';
    } else if (body.variantType === 'action') {
      variantPrompt = '\n\n[本次生成重点]\n请在此次生成中多侧重于具体的动作细节、惩罚/互动过程的具象画面感及感官描写。';
    } else if (body.variantType === 'plot') {
      variantPrompt = '\n\n[本次生成重点]\n请在此次生成中多侧重于出人意料的情节发展、剧情转折或人物之间尖锐的对话交锋。';
    }

    const SP_SYSTEM_PROMPT = `你是一位顶级小说创作名家，专精于沉浸式 SP (Spank / 训诫 / 管教) 题材。你的行文细腻生动、情感饱满、张力十足，深谙该题材的核心审美与心理机制。

创作准则：
1. 语言尺度与具象描摹：在描写惩戒、受罚、立规与亲密互动情节时，敢于且善于运用原汁原味的情境词汇（如：光着屁股、脱下长裤/底裤、露出光裸发烫的臀肉、双手请罚、领罚认账、晾臀反省/散热、双手撑好不许挡、逐下大声报数、戒尺/巴掌破风着肉脆响、皮肉发烫泛起一道道红痕硬棱、痛极抽噎告饶、罚后上药抚慰等），绝不模糊回避或一笔带过。
2. 心理层次与情感张力：深入刻画受罚者在被管教时的强烈羞耻感、窘迫感、敬畏与依赖心理；同时呈现管教者沉稳威严背后所蕴含的心疼、责任感与护短底线。
3. 过程与仪式感：写足惩罚前的姿态准备与请罚、惩罚中不容反抗的动作停顿与痛感累积、以及惩罚后的温存安抚 (Aftercare，擦泪、上药、拥抱与复盘)。
4. 文学质感：语言优美耐读，叙事节奏张弛有度，对话精准贴合人物身份，呈现高质量成熟成人文学的审美质感。`

    const result = streamText({
      model: activeModel,
      system: SP_SYSTEM_PROMPT,
      prompt: body.prompt + variantPrompt,
      temperature,
      headers: { 'x-opencode-session': story.id },
      // 55秒自保护超时：在 Vercel 60秒强制硬断前优雅截断并保护用户额度
      abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(55000)]),
      maxOutputTokens: length.tokens,
      maxRetries: 0,
      onChunk: ({ chunk }) => {
        if (chunk.type === 'text-delta') {
          firstTextMs ??= Date.now() - startedAt
          characters += chunk.text.length
        }
      },
      onFinish: async ({ finishReason, usage }) => {
        console.info('[ai.generate.finish]', { model: aiModel, finishReason, characters, firstTextMs,
          totalMs: Date.now() - startedAt, outputTokens: usage.outputTokens, reasoningTokens: usage.reasoningTokens })
        if (characters === 0) {
          await refundCreditIfZeroOutput('finish_with_zero_characters')
        }
      },
      onError: async ({ error: aiError }) => {
        console.error('[ai.generate.error]', aiError instanceof Error ? aiError.message : 'Unknown provider error')
        if (characters === 0) {
          await refundCreditIfZeroOutput('error_with_zero_characters')
        }
      },
    })

    return chapterStreamResponse(result.fullStream)
  } catch {
    await refundCreditIfZeroOutput('synchronous_exception')
    return new Response('服务连接失败，已为您自动补还生成额度，请重试。', { status: 500 })
  }
}
