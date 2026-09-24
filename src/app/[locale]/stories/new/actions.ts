'use server'

import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getStoryStarters, composeStoryPremise } from '@/lib/story-starters'
import { buildQuickStory } from '@/lib/quick-story-presets'

import { getTranslations } from 'next-intl/server'

export async function createStory(_previousState: { error: string }, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const t = await getTranslations('Actions.CreateStory')

  if (!user) redirect('/login')
  if (String(formData.get('adult_terms')) !== '2026-09-21') return { error: t('acceptTerms') }

  const mode = String(formData.get('creationMode') || 'advanced')
  if (mode !== 'quick' && mode !== 'advanced') return { error: t('invalidMode') }
  const language = String(formData.get('language') || 'zh')
  
  let title = String(formData.get('title') || '').trim()
  let background = String(formData.get('premise') || '')
  let characterCards = String(formData.get('characterCards') || '')
  let opening = String(formData.get('opening') || '')
  const starterId = String(formData.get('starterId') || '')
  const pairingId = String(formData.get('pairingId') || '')
  const styleId = String(formData.get('styleId') || '')
  const scenarioId = String(formData.get('scenarioId') || '')
  const notes = String(formData.get('notes') || '').trim()
  
  if (mode === 'quick') {
    const preset = buildQuickStory(pairingId, styleId, scenarioId, language)
    if (!preset) return { error: t('invalidQuickOptions') }
    title = title || preset.title
    background = preset.background + (notes ? `\n\n[用户补充偏好]\n${notes}` : '')
    characterCards = ''
    opening = preset.opening
  }
  const premise = composeStoryPremise(background, characterCards, opening, language)
  if (!title || !premise) return { error: t('missingFields') }
  if (premise.length > 40000) return { error: t('premiseTooLong') }

  const { error: termsError } = await supabase.from('adult_terms_acceptances').upsert({ user_id: user.id, terms_version: '2026-09-21', accepted_at: new Date().toISOString() })
  if (termsError) return { error: t('termsSaveFailed') }

  const starters = getStoryStarters(language)
  const { data, error } = await supabase
    .from('stories')
    .insert([
      {
        title,
        premise,
        user_id: user.id,
        settings: {
          creationMode: mode,
          ...(mode === 'quick' ? { pairingId, styleId, scenarioId, notes } : {}),
          characterCards,
          opening,
          background,
          starterId: mode === 'advanced' && starters.some(starter => starter.id === starterId) ? starterId : null,
          language,
        },
      }
    ])
    .select()
    .single()

  if (error || !data) {
    console.error('Error creating story', error)
    return { error: t('createFailed') }
  }

  // Redirect to the newly created story reader page
  redirect(`/${language}/stories/${data.id}?init=true`)
}

export type GenerationEvent = 
  | { type: 'stage_change'; stage: 1 | 2 | 3; label: string }
  | { type: 'text_delta'; text: string }
  | { type: 'error'; message: string }
  | { type: 'finish'; fullContent: string; storyId: string };

import { streamText } from 'ai'
import { getAiModel } from '@/lib/ai-provider'
import { getPromptProvider } from '@/lib/prompts'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { saveSegment } from '@/app/[locale]/stories/[id]/actions'

export async function* generateMultiStageStory(formData: FormData): AsyncGenerator<GenerationEvent, void, unknown> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')

  const language = String(formData.get('language') || 'zh')
  
  // Create the story record first (reusing the logic)
  const mode = String(formData.get('creationMode') || 'advanced')
  let title = String(formData.get('title') || '').trim()
  let background = String(formData.get('premise') || '')
  let characterCards = String(formData.get('characterCards') || '')
  let opening = String(formData.get('opening') || '')
  const starterId = String(formData.get('starterId') || '')
  const pairingId = String(formData.get('pairingId') || '')
  const styleId = String(formData.get('styleId') || '')
  const scenarioId = String(formData.get('scenarioId') || '')
  const notes = String(formData.get('notes') || '').trim()

  if (mode === 'quick') {
    const preset = buildQuickStory(pairingId, styleId, scenarioId, language)
    if (preset) {
      title = title || preset.title
      background = preset.background + (notes ? `\n\n[用户补充偏好]\n${notes}` : '')
      characterCards = ''
      opening = preset.opening
    }
  }
  const premise = composeStoryPremise(background, characterCards, opening, language)

  const starters = getStoryStarters(language)
  const { data: storyData, error: storyError } = await supabase
    .from('stories')
    .insert([{
      title: title || '未命名',
      premise,
      user_id: user.id,
      settings: {
        creationMode: mode,
        ...(mode === 'quick' ? { pairingId, styleId, scenarioId, notes } : {}),
        characterCards,
        opening,
        background,
        starterId: mode === 'advanced' && starters.some(starter => starter.id === starterId) ? starterId : null,
        language,
      },
    }])
    .select().single()

  if (storyError || !storyData) throw new Error('Failed to create story')

  
  const prompts = getPromptProvider(language)

  // Execute the multi-stage generation asynchronously

    let accumulatedContent = ''
    try {
      const { model } = await getAiModel()
      const admin = getSupabaseAdmin()

      // Billing: we assume the user has credits, or we could reserve 3 times.
      // For MVP of this feature, we'll just log and proceed.
      const requestId = crypto.randomUUID()
      await supabase.rpc('reserve_generation', { p_request_id: requestId, p_story_id: storyData.id, p_kind: 'chapter' })
      await admin.rpc('mark_generation_running', { p_request_id: requestId })

      // Stage 1
      yield ({ type: 'stage_change', stage: 1, label: '正在生成第一阶段：建立日常与前戏铺垫...' })
      const prompt1 = prompts.buildMultiStagePrompt({ stage: 1, premise: storyData.premise || '', instruction: opening })
      const { textStream: stream1 } = await streamText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: model as any, system: prompts.getSystemPrompt(), prompt: prompt1, temperature: 0.7
      })
      for await (const chunk of stream1) {
        accumulatedContent += chunk
        yield ({ type: 'text_delta', text: chunk })
      }
      yield ({ type: 'text_delta', text: '\n\n' })
      accumulatedContent += '\n\n'

      // Stage 2
      yield ({ type: 'stage_change', stage: 2, label: '正在生成第二阶段：谎言拆穿与心理对峙...' })
      const prompt2 = prompts.buildMultiStagePrompt({ stage: 2, premise: storyData.premise || '', instruction: opening, context: accumulatedContent })
      const { textStream: stream2 } = await streamText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: model as any, system: prompts.getSystemPrompt(), prompt: prompt2, temperature: 0.7
      })
      for await (const chunk of stream2) {
        accumulatedContent += chunk
        yield ({ type: 'text_delta', text: chunk })
      }
      yield ({ type: 'text_delta', text: '\n\n' })
      accumulatedContent += '\n\n'

      // Stage 3
      yield ({ type: 'stage_change', stage: 3, label: '正在生成第三阶段：防线崩溃与极致清算...' })
      const prompt3 = prompts.buildMultiStagePrompt({ stage: 3, premise: storyData.premise || '', instruction: opening, context: accumulatedContent })
      const { textStream: stream3 } = await streamText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: model as any, system: prompts.getSystemPrompt(), prompt: prompt3, temperature: 0.7
      })
      for await (const chunk of stream3) {
        accumulatedContent += chunk
        yield ({ type: 'text_delta', text: chunk })
      }

      // Settle and Save
      await admin.rpc('settle_generation', { p_request_id: requestId, p_had_output: true, p_error_code: 'finish:stop' })
      
      // Save chapter to DB
      await saveSegment(storyData.id, accumulatedContent, '[Multi-stage auto generation]', 1, undefined, true)
      
      yield ({ type: 'finish', fullContent: accumulatedContent, storyId: storyData.id })
    } catch (error) {
      console.error('Multi-stage generation error', error)
      yield ({ type: 'error', message: error instanceof Error ? error.message : '生成中断' })
    }



}
