import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { chapterStreamResponse } from '@/lib/chapter-stream'
import { chapterLengths } from '@/lib/chapter-lengths'

export const maxDuration = 60
export const runtime = 'nodejs'

const requestSchema = z.object({
  requestId: z.string().uuid(), storyId: z.string().uuid(),
  instruction: z.string().trim().min(1).max(4000),
  length: z.enum(['initial', 'standard', 'short']),
  sequence: z.number().int().min(1).max(1000000),
  continuation: z.string().max(50000).optional(),
  reservationId: z.string().uuid().optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  variant: z.enum(['psychology', 'action', 'plot']).optional(),
}).superRefine((value, context) => {
  if (Boolean(value.reservationId) !== Boolean(value.variant)) context.addIssue({ code: 'custom', message: 'reservationId and variant must be supplied together' })
})

const SYSTEM_PROMPT = `你是一位高水准的小说创作助手，专门创作沉浸、克制、具备极高现实质感与心理张力的高水准长篇小说。
请严格贯彻以下【创作宝典核心铁律】：

一、题材定位与最高原则（不可违背）：
1. 【纯训诫、非性化】：无性行为、无性暗示、无低俗色情挑逗；坚决杜绝把受罚者物化、恶俗粗鄙霸总、或“求抱抱”等廉价工业糖精。
2. 【感情不是爱情，是归位】：核心不是谈恋爱或轻浮取悦，而是“归位”——有人管着，人反而知道自己该站在哪；天下的好都是管出来的。
3. 【她的凶是嘴硬，心疼全藏在细节里】：支配方（如学姐沈见微、教练沈知秋）冷而威严，训话直白不留情面、一针见血，但心疼全藏在细节里（留门缝、查复核、递温水、垫毛巾、护短摆平一切；脆弱每章最多露一线：指尖发白、翻书手顿、眼眶微红），露完立刻收回。
4. 【给羞辱留底线】：这是精准与尊严，不是软弱；明写体态与羞耻，但绝不写下流无底线的恶俗虐待。

二、情节合理与双轨制（绝不为打而打）：
1. 【挂账制与过硬事由】：惩罚必须挂账——数据事故侥幸瞒报、称重作弊涂改日志、瞒伤逞强、犯错隐瞒。事由必须符合现实生活与行业常理，读者在惩罚前必须充分感受到主角内心的侥幸、心虚与负罪感。
2. 【双轨制并行】：公事（公文/罚单/规则/战术通报）当众就事论事严肃办理；私事（关上门按约清算）在私人空间执行，绝不写成职场暴力。

三、心理反应与动作调度阶梯：
1. 【错愕—反抗—妥协三阶】：绝不写毫无挣扎、一上来就顺从挨打的木偶。事情败露时必先错愕慌乱，面对质问下意识嘴硬抗拒或辩解，被铁证与规矩彻底拆穿后方才理亏低头认罚。
2. 【褪裤与受罚细节写透】：
   - 四步体感：①解皮带/抽绳（金属扣在安静处格外清脆）；②勾裤腰慢慢褪下；③布料滑落（凉意漫过皮肤）；④临界点停顿（羞耻刻度拉满）→ 空气贴上，心理折磨与真实体感并重。
   - 报数、认账、复述规矩，报不清就停（悬账比落尺更折磨）。

四、文风与行文基准：
1. 【短句、留白、冷感】：对话少而准，内心戏极有层次，杜绝空洞注水与泛滥的情绪形容词。
2. 【现实锚点逼真】：职场会议、数据报表、工位微表情（同事低头装看笔记本、察言观色）、运动称重数字、电竞复盘大屏，场景描写必须扎实可信。
3. 【红线禁令】：严禁亲吻、告白、“我爱你”等甜腻收尾；正文严禁出现“第X章”等破坏沉浸感的字样。
4. 【输出要求】：直接输出章节正文，不输出任何大纲、章节编号、自我介绍、总结或系统提示词。`

function variantInstruction(variant?: 'psychology' | 'action' | 'plot') {
  if (variant === 'psychology') return '侧重人物心理、情绪变化和关系张力。'
  if (variant === 'action') return '侧重具体动作、感官和场景调度。'
  if (variant === 'plot') return '侧重情节推进、转折和有信息量的对话。'
  return ''
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  const input = parsed.data

  const [{ data: story, error: storyError }, { data: recentSegments, error: segmentsError }, { data: loreCards, error: loreError }] = await Promise.all([
    supabase.from('stories').select('id, premise, long_term_outline').eq('id', input.storyId).eq('user_id', user.id).single(),
    supabase.from('story_segments').select('sequence, title, content').eq('story_id', input.storyId).order('sequence', { ascending: false }).limit(3),
    supabase.from('lore_cards').select('name, aliases, category, content, entity_state').eq('story_id', input.storyId),
  ])
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })
  if (segmentsError || loreError) return new Response('读取小说上下文失败。', { status: 500 })

  let provider
  let admin
  try { provider = await getAiModel(); admin = getSupabaseAdmin() }
  catch (error) {
    console.error('[ai.config]', error instanceof Error ? error.message : 'unknown configuration error')
    return new Response('AI 创作服务暂未配置。', { status: 503 })
  }

  const reservation = input.reservationId
    ? await supabase.rpc('consume_reserved_generation', { p_request_id: input.requestId, p_batch_id: input.reservationId, p_story_id: input.storyId, p_kind: input.variant! })
    : await supabase.rpc('reserve_generation', { p_request_id: input.requestId, p_story_id: input.storyId, p_kind: 'chapter' })
  if (reservation.error) {
    const message = reservation.error.message.toLowerCase()
    const walletMissing = message.includes('wallet')
    const status = message.includes('insufficient') ? 402 : walletMissing ? 409 : 400
    return Response.json({ error: status === 402 ? 'INSUFFICIENT_CREDITS' : walletMissing ? 'ACCOUNT_NOT_INITIALIZED' : 'RESERVATION_FAILED' }, { status })
  }
  const priorStatus = input.reservationId ? reservation.data : reservation.data?.[0]?.request_status
  if (priorStatus && priorStatus !== 'reserved') return Response.json({ error: 'REQUEST_ALREADY_PROCESSED', status: priorStatus }, { status: 409 })

  const { data: runningState, error: runningError } = await admin.rpc('mark_generation_running', { p_request_id: input.requestId })
  if (runningError || runningState !== 'claimed') return Response.json({ error: 'REQUEST_ALREADY_RUNNING', status: runningState }, { status: 409 })

  const orderedSegments = [...(recentSegments || [])].reverse()
  const priorText = orderedSegments.map(segment => `第 ${segment.sequence} 章${segment.title ? ` · ${segment.title}` : ''}\n${segment.content}`).join('\n\n') || '无'
  const searchText = `${input.instruction}\n${input.continuation || ''}\n${orderedSegments.at(-1)?.content || ''}`.toLowerCase()
  const activeLore = (loreCards || []).filter(card => [card.name, ...(card.aliases || [])].some(name => searchText.includes(String(name).toLowerCase())))
  const loreText = activeLore.map(card => `【${card.name}】(${card.category})：${card.content}\n状态：${JSON.stringify(card.entity_state || {})}`).join('\n') || '无'
  const prompt = `[世界观与初始背景]\n${story.premise || '无'}

[长期大纲]\n${story.long_term_outline || '无'}

[相关 Lorebook]\n${loreText}

[最近章节]\n${priorText}

[作者本章要求]\n${input.instruction}

${input.continuation ? `[本章已生成正文]\n${input.continuation}\n从断点续写，不重复已有文字。` : ''}

${variantInstruction(input.variant)}
只创作第 ${input.sequence} 章，篇幅约 ${chapterLengths[input.length].range}，围绕一个主要场景推进。严格落实创作宝典铁律：保持现实锚点、严密因果逻辑、心理三阶与克制冷感短句，坚持纯训诫非性化。`

  let characters = 0
  let outputMarked = false
  let settled = false
  const settle = async (hadOutput: boolean, reason: string) => {
    if (settled) return
    settled = true
    const { data, error } = await admin.rpc('settle_generation', { p_request_id: input.requestId, p_had_output: hadOutput, p_error_code: reason })
    if (error || data === 'refund_pending' || data === 'running') console.error('[credits.settle.pending]', { requestId: input.requestId, reason, error: error?.message || String(data) })
  }

  try {
    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any, system: SYSTEM_PROMPT, prompt,
      temperature: input.temperature, headers: { 'x-opencode-session': story.id },
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(55000)]),
      maxOutputTokens: chapterLengths[input.length].tokens, maxRetries: 0,
      onChunk: ({ chunk }) => {
        if (chunk.type === 'text-delta') {
          characters += chunk.text.length
          if (!outputMarked && chunk.text.length > 0) {
            outputMarked = true
            void admin.rpc('mark_generation_output', { p_request_id: input.requestId }).then(({ error }) => {
              if (error) console.error('[credits.output-marker.failed]', { requestId: input.requestId, error: error.message })
            })
          }
        }
      },
      onFinish: async ({ finishReason, usage }) => {
        await settle(characters > 0, `finish:${finishReason}`)
        console.info('[ai.generate.finish]', { requestId: input.requestId, provider: provider.provider, finishReason, characters, outputTokens: usage.outputTokens })
      },
      onError: async ({ error }) => {
        await settle(characters > 0, 'provider_error')
        console.error('[ai.generate.error]', { requestId: input.requestId, error: error instanceof Error ? error.message : 'unknown' })
      },
    })
    return chapterStreamResponse(result.fullStream)
  } catch (error) {
    await settle(characters > 0, 'synchronous_error')
    console.error('[ai.generate.setup]', error instanceof Error ? error.message : 'unknown')
    return new Response(characters ? '生成连接中断，已保留输出。' : '服务连接失败，未产生正文的额度将自动退还。', { status: 500 })
  }
}
