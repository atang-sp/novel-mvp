import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { generateObject } from 'ai'
import { z } from 'zod'
import { createClient } from '@supabase/supabase-js'
import { getSystemConfig } from '@/lib/config-db'

export const maxDuration = 60
export const runtime = 'nodejs'

export async function POST(req: Request) {
  try {
    const { storyId, segmentId, content } = await req.json()
    if (!storyId || !content) {
      return new Response('Missing storyId or content', { status: 400 })
    }

    // We must use service role key since this is a background process that might not have user auth context from request
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('Supabase credentials not found for background job')
      return new Response('Config error', { status: 500 })
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey)

    // 1. Fetch current story and lore cards
    const { data: story } = await supabase
      .from('stories')
      .select('long_term_outline')
      .eq('id', storyId)
      .single()

    if (!story) return new Response('Story not found', { status: 404 })

    const { data: loreCards } = await supabase
      .from('lore_cards')
      .select('name, aliases, category, content')
      .eq('story_id', storyId)

    const activeProvider = (await getSystemConfig('ACTIVE_AI_PROVIDER')) || process.env.ACTIVE_AI_PROVIDER || 'opencode'
    const opencodeKey = (await getSystemConfig('OPENCODE_GO_API_KEY')) || process.env.OPENCODE_GO_API_KEY || ''
    const googleKey = (await getSystemConfig('GOOGLE_AI_API_KEY')) || process.env.GOOGLE_AI_API_KEY || ''

    let model;
    if (activeProvider === 'google') {
      if (!googleKey) {
        console.warn('Google AI key not configured, skipping memory extraction')
        return new Response('AI service not configured', { status: 503 })
      }
      const google = createGoogleGenerativeAI({ apiKey: googleKey })
      model = google('gemini-3.1-pro')
    } else {
      if (!opencodeKey) {
        console.warn('Opencode key not configured, skipping memory extraction')
        return new Response('AI service not configured', { status: 503 })
      }
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      const { aiBaseURL, aiModel } = await import('@/lib/ai-config')
      const opencodeGo = createOpenAICompatible({
        name: 'opencode',
        apiKey: opencodeKey,
        baseURL: aiBaseURL,
        headers: { 'User-Agent': 'novel-mvp/0.1.0' },
      })
      model = opencodeGo(aiModel)
    }

    const currentOutline = story.long_term_outline || '无'
    const currentLoreCardsText = (loreCards || []).length > 0 
      ? JSON.stringify(loreCards, null, 2)
      : '无'

    const systemPrompt = `你是一个顶级小说的大纲与人物状态分析师。你的任务是阅读小说的最新一章，并更新“人物状态词典”与“故事大纲”。
这并非重写原文，而是提取关键的、对后续章节有持续影响的事实（例如：某人受伤了、两人的关系取得了突破、获得了一个关键道具、暴露了一个秘密）。

[当前故事大纲]
${currentOutline}

[现有的人物词条状态]
${currentLoreCardsText}

[最新一章正文]
${content}

[任务与输出格式]
请根据最新一章的内容，输出 JSON 格式的结果，包含需要更新/新增的词条以及更新后的大纲。
`
    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: model as any,
      system: systemPrompt,
      prompt: '请输出更新后的大纲、需要更新/新增的词条，以及本章的标题。',
      schema: z.object({
        chapterTitle: z.string().optional().describe('为这一章提取一个短小精悍的标题，如“风雨欲来”，控制在 10 个字以内（不要包含“第x章”字样）'),
        updatedOutline: z.string().describe('（在保留原有核心事件的基础上，精简地追加本章发生的重要事件线索，控制在 1000 字以内）'),
        loreCards: z.array(z.object({
          action: z.enum(['create', 'update']),
          name: z.string().describe('词条名称（如角色名）'),
          category: z.string().describe('character/item/location'),
          aliases: z.array(z.string()).describe('别名'),
          content: z.string().describe('精炼描述该角色的最新状态、情绪倾向、身体状况或与其他角色的关系。需覆盖和替换旧状态中的冲突部分。'),
          entity_state: z.object({
            mental_state: z.string().optional().describe('心理防线、服从度、羞耻度等心理状态'),
            punishment_state: z.string().optional().describe('受罚部位状态、红肿程度、皮肉痛感积累等'),
            clothing_state: z.string().optional().describe('当前着装完整度、局部遮挡或褪去情况'),
            power_dynamic: z.string().optional().describe('角色间的主从关系、敬畏感与依附度'),
            health: z.string().optional().describe('常规伤势与健康状况'),
            location: z.string().optional().describe('当前所在地点与环境姿态（如罚站/伏撑等）'),
            inventory: z.array(z.string()).optional().describe('携带的常规物品或特殊管教道具')
          }).optional().describe('该角色的高精度动态状态机（必须极其精确，如无改变可留空）')
        })).describe('需要更新或创建的词条列表')
      })
    })

    // 2. Update Outline
    if (object.updatedOutline && object.updatedOutline !== currentOutline) {
      await supabase
        .from('stories')
        .update({ long_term_outline: object.updatedOutline })
        .eq('id', storyId)
    }

    // 3. Update Lore Cards
    for (const card of object.loreCards) {
      if (card.action === 'create' || card.action === 'update') {
        const { data: existingCard } = await supabase
          .from('lore_cards')
          .select('id')
          .eq('story_id', storyId)
          .eq('name', card.name)
          .single()

        if (existingCard) {
          await supabase
            .from('lore_cards')
            .update({
              aliases: card.aliases,
              category: card.category,
              content: card.content,
              entity_state: card.entity_state,
              updated_at: new Date().toISOString()
            })
            .eq('id', existingCard.id)
        } else {
          await supabase
            .from('lore_cards')
            .insert({
              story_id: storyId,
              name: card.name,
              aliases: card.aliases,
              category: card.category,
              content: card.content,
              entity_state: card.entity_state
            })
        }
      }
    }

    // 4. Update Segment Title
    if (segmentId && object.chapterTitle) {
      await supabase
        .from('story_segments')
        .update({ title: object.chapterTitle })
        .eq('id', segmentId)
    }

    return new Response(JSON.stringify({ success: true, extracted: object }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  } catch (error) {
    console.error('Extract memory error:', error)
    return new Response('Internal Server Error', { status: 500 })
  }
}
