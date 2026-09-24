import { generateText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getAiModel } from '@/lib/ai-provider'
import { getPromptProvider } from '@/lib/prompts'
import { LorebookSchema, type Lorebook } from '@/lib/memory-schema'

export const maxDuration = 60
export const runtime = 'nodejs'

const requestSchema = z.object({
  storyId: z.string().uuid(),
  sequence: z.number().int().min(1),
  content: z.string().min(10).max(50000),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  }
  const { storyId, sequence, content } = parsed.data

  const [{ data: story, error: storyError }, { data: existingCards, error: cardsError }] = await Promise.all([
    supabase
      .from('stories')
      .select('id, settings, long_term_outline')
      .eq('id', storyId)
      .eq('user_id', user.id)
      .single(),
    supabase
      .from('lore_cards')
      .select('id, name, normalized_name, category, entity_state')
      .eq('story_id', storyId),
  ])

  if (storyError || !story) {
    return new Response('小说不存在或无权访问。', { status: 404 })
  }
  if (cardsError) {
    return new Response('读取记忆库失败。', { status: 500 })
  }

  const locale = (story.settings as Record<string, unknown>)?.language as string || 'zh'
  const prompts = getPromptProvider(locale)

  let provider
  try {
    provider = await getAiModel()
  } catch (error) {
    console.error('[ai.memory.config]', error instanceof Error ? error.message : 'unknown configuration error')
    return new Response('AI 服务暂未配置。', { status: 503 })
  }

  try {
    const memorySystemPrompt = prompts.getMemoryJobSystemPrompt()
    const memoryPrompt = prompts.buildMemoryJobPrompt({
      outline: story.long_term_outline || '',
      lore: JSON.stringify(existingCards || []),
      sequence,
      content,
    })

    const { text: memoryRaw } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any,
      system: memorySystemPrompt,
      prompt: memoryPrompt,
      temperature: 0.2,
    })

    let cleanJson = memoryRaw.trim()
    if (cleanJson.startsWith('```json')) cleanJson = cleanJson.substring(7)
    if (cleanJson.startsWith('```')) cleanJson = cleanJson.substring(3)
    if (cleanJson.endsWith('```')) cleanJson = cleanJson.substring(0, cleanJson.length - 3)

    const rawParsed = JSON.parse(cleanJson.trim())
    const lorebook: Lorebook = LorebookSchema.parse({
      world_rules: Array.isArray(rawParsed.world_rules) ? rawParsed.world_rules : [],
      characters: typeof rawParsed.characters === 'object' && rawParsed.characters !== null ? rawParsed.characters : {},
      unresolved_plot_points: Array.isArray(rawParsed.unresolved_plot_points) ? rawParsed.unresolved_plot_points : [],
      latest_summary: typeof rawParsed.latest_summary === 'string' ? rawParsed.latest_summary : '第' + sequence + '章完成',
    })

    // Upsert characters into lore_cards
    const cardMap = new Map((existingCards || []).map(c => [c.normalized_name || c.name.toLowerCase().trim(), c]))

    for (const [charName, charInfo] of Object.entries(lorebook.characters)) {
      const normalized = charName.toLowerCase().trim()
      const existing = cardMap.get(normalized)
      const contentDesc = `身份: ${charInfo.role}\n生理伤情状态: ${charInfo.physical_state}\n心理精神状态: ${charInfo.mental_state}`
      const entityState = {
        role: charInfo.role,
        physical_state: charInfo.physical_state,
        mental_state: charInfo.mental_state,
        updated_at_chapter: sequence,
      }

      if (existing) {
        await supabase
          .from('lore_cards')
          .update({
            content: contentDesc,
            entity_state: entityState,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id)
      } else {
        await supabase
          .from('lore_cards')
          .insert({
            story_id: storyId,
            name: charName,
            category: 'character',
            content: contentDesc,
            entity_state: entityState,
          })
      }
    }

    // Upsert world rules
    for (const rule of lorebook.world_rules) {
      if (!rule || typeof rule !== 'string') continue
      const ruleName = rule.slice(0, 30).trim()
      const normalized = ruleName.toLowerCase().trim()
      const existing = cardMap.get(normalized)
      if (existing) {
        await supabase
          .from('lore_cards')
          .update({
            content: rule,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id)
      } else {
        await supabase
          .from('lore_cards')
          .insert({
            story_id: storyId,
            name: ruleName,
            category: 'rule',
            content: rule,
            entity_state: { rule_type: 'discipline' },
          })
      }
    }

    return Response.json({
      success: true,
      lorebook,
    })
  } catch (error) {
    console.error('[ai.memory.error]', error instanceof Error ? error.message : 'unknown error')
    return Response.json({
      success: false,
      error: '记忆提取未完全成功，但章节正文已安全保存。',
    }, { status: 200 })
  }
}
