import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { generateObject } from 'ai'
import { z } from 'zod'
import { createClient } from '@supabase/supabase-js'
import { getSystemConfig } from '@/lib/config-db'

export const maxDuration = 60
export const runtime = 'nodejs'

export async function POST(req: Request) {
  try {
    const { storyId, content } = await req.json()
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

    const googleKey = await getSystemConfig('GOOGLE_AI_API_KEY') || ''
    if (!googleKey) {
      console.warn('No GOOGLE_AI_API_KEY found, skipping memory extraction')
      return new Response('No Google AI Key', { status: 503 })
    }

    const google = createGoogleGenerativeAI({ apiKey: googleKey })
    const model = google('gemini-3.1-pro')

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
      model,
      system: systemPrompt,
      prompt: '请输出更新后的大纲与需要更新/新增的词条。',
      schema: z.object({
        updatedOutline: z.string().describe('（在保留原有核心事件的基础上，精简地追加本章发生的重要事件线索，控制在 1000 字以内）'),
        loreCards: z.array(z.object({
          action: z.enum(['create', 'update']),
          name: z.string().describe('词条名称（如角色名）'),
          category: z.string().describe('character/item/location'),
          aliases: z.array(z.string()).describe('别名'),
          content: z.string().describe('精炼描述该角色的最新状态、情绪倾向、身体状况或与其他角色的关系。需覆盖和替换旧状态中的冲突部分。')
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
              content: card.content
            })
        }
      }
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
