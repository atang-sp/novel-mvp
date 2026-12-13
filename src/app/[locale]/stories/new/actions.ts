'use server'

import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { composeStoryPremise } from '@/lib/story-starters'
import { buildQuickStory } from '@/lib/quick-story-presets'
import { z } from 'zod'
import { defaultSerialState } from '@/lib/serial-continuity'
import { seedLoreFromPremise } from '@/lib/premise-seed'
import { extractWorldRules } from '@/lib/world-rules-extraction'

import { getTranslations } from 'next-intl/server'
import { logAppError } from '@/lib/app-error-log'

async function createStoryRecord(formData: FormData): Promise<{ id: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const language = String(formData.get('language') || 'zh')
  const t = await getTranslations({ locale: ['zh', 'zh-TW', 'en', 'ja'].includes(language) ? language : 'zh', namespace: 'Actions.CreateStory' })

  if (!user) return { error: t('loginRequired') }
  if (String(formData.get('adult_terms')) !== '2026-09-21') return { error: t('acceptTerms') }
  const { data: wallet } = await supabase.from('user_balances').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!wallet) return { error: t('inviteRequired') }

  const mode = String(formData.get('creationMode') || 'advanced')
  if (mode !== 'quick' && mode !== 'advanced' && mode !== 'tag' && mode !== 'quick-start') return { error: t('invalidMode') }
  if (!['zh', 'zh-TW', 'en', 'ja'].includes(language)) return { error: t('invalidMode') }
  const requestedId = formData.get('storyId')
  if (requestedId && !z.string().uuid().safeParse(requestedId).success) return { error: t('createFailed') }
  
  let title = String(formData.get('title') || '').trim()
  let background = String(formData.get('premise') || '')
  let characterCards = String(formData.get('characterCards') || '')
  let opening = String(formData.get('opening') || '')
  const pairingId = String(formData.get('pairingId') || '')
  const styleId = String(formData.get('styleId') || '')
  const elementIds = formData.getAll('elementIds').map(String)
  const notes = String(formData.get('notes') || '').trim()
  const storyLength = String(formData.get('storyLength') || 'long')
  
  if (mode === 'quick') {
    const preset = buildQuickStory(pairingId, styleId, elementIds, language)
    if (!preset) return { error: t('invalidQuickOptions') }
    title = title || preset.title
    const notesLabel = language === 'ja' ? 'ユーザーの補足希望' : language === 'zh-TW' ? '使用者補充偏好' : language === 'en' ? 'Additional user preferences' : '用户补充偏好'
    background = preset.background + (notes ? `\n\n[${notesLabel}]\n${notes}` : '')
    characterCards = ''
    opening = preset.opening
  } else if (mode === 'tag') {
    const { buildTagStoryPrompt, tagCategories, tagStoryOpening } = await import('@/lib/tag-story-presets')
    const tagIds = formData.getAll('tagIds').map(String)
    const validTags = new Set(tagCategories.flatMap(category => category.options.map(option => option.id)))
    if (tagIds.some(id => !validTags.has(id)) || tagCategories.some(category => !category.multiSelect && category.options.filter(option => tagIds.includes(option.id)).length > 1)) return { error: t('invalidQuickOptions') }
    title = title || t('defaultTagTitle')
    const customTexts: Record<string, string> = {}
    for (const [key, value] of formData.entries()) {
      if (typeof key === 'string' && key.startsWith('customTag_') && typeof value === 'string' && value.trim()) {
        customTexts[key.replace('customTag_', '')] = value.trim().slice(0, 2000)
      }
    }
    background = buildTagStoryPrompt(tagIds, title, notes, language, customTexts)
    characterCards = ''
    opening = tagStoryOpening(language)
  } else if (mode === 'quick-start') {
    const { buildQuickStartPrompt, tagStoryOpening } = await import('@/lib/tag-story-presets')
    const quickStartTagIds = formData.getAll('quickStartTags').map(String)
    const userPremise = String(formData.get('premise') || '').trim()
    if (!userPremise) return { error: t('missingPrompt') }
    title = title || userPremise.slice(0, 20) + (userPremise.length > 20 ? '…' : '')
    background = buildQuickStartPrompt(userPremise, quickStartTagIds, language)
    characterCards = ''
    opening = tagStoryOpening(language)
  }
  if (mode === 'advanced' && ![background, characterCards, opening].some(value => value.trim())) return { error: t('missingPrompt') }
  const premise = mode === 'advanced' && !characterCards.trim() && !opening.trim()
    ? background.trim() : composeStoryPremise(background, characterCards, opening, language)
  if (title.length > 200 || !['long', 'short'].includes(storyLength)) return { error: t('missingFields') }
  if (!title || !premise) return { error: t('missingFields') }
  if ([...premise].length > 40000) return { error: t('premiseTooLong') }

  const rulesPromise = extractWorldRules(premise, background, language)

  const { error: termsError } = await supabase.from('adult_terms_acceptances').upsert({ user_id: user.id, terms_version: '2026-09-21', accepted_at: new Date().toISOString() })
  if (termsError) {
    await logAppError({ source: 'create_story', route: 'actions/createStoryRecord', errorCode: 'TERMS_UPSERT_FAILED', userId: user.id, error: termsError })
    return { error: t('termsSaveFailed') }
  }

  const worldRules = await rulesPromise

  const { data, error } = await supabase
    .from('stories')
    .insert([
      {
        ...(requestedId ? { id: String(requestedId) } : {}),
        title,
        premise,
        user_id: user.id,
        settings: {
          creationMode: mode,
          storyLength,
          ...(mode === 'quick' ? { pairingId, styleId, elementIds, notes } : {}),
          ...(mode === 'tag' ? { tagIds: formData.getAll('tagIds').map(String), notes } : {}),
          ...(mode === 'quick-start' ? { quickStartTags: formData.getAll('quickStartTags').map(String) } : {}),
          characterCards,
          opening,
          background,
          language,
          serialState: defaultSerialState(opening, premise, mode === 'advanced', { worldRules }),
        },
      }
    ])
    .select()
    .single()

  if (requestedId && (error || !data)) {
    const { data: existing } = await supabase.from('stories').select('id, title, premise, settings')
      .eq('id', String(requestedId)).eq('user_id', user.id).maybeSingle()
    if (existing?.title === title && existing.premise === premise && existing.settings?.language === language) return { id: existing.id }
  }

  if (error || !data) {
    await logAppError({ source: 'create_story', route: 'actions/createStoryRecord', errorCode: 'CREATE_STORY_FAILED', userId: user.id, storyId: requestedId ? String(requestedId) : null, error })
    return { error: t('createFailed') }
  }

  seedLoreFromPremise(supabase, data.id, {
    creationMode: mode,
    characterCards,
    background,
    ...(mode === 'tag' ? { tagIds: formData.getAll('tagIds').map(String) } : {}),
    ...(mode === 'quick' ? { pairingId } : {}),
    notes,
  }, worldRules).catch((seedError) => {
    void logAppError({ source: 'create_story_seed_lore', route: 'actions/createStoryRecord', level: 'warn', errorCode: 'SEED_LORE_FAILED', userId: user.id, storyId: data.id, error: seedError })
  })

  return { id: data.id }
}

export async function createStoryForGeneration(formData: FormData) {
  return createStoryRecord(formData)
}

export async function createStory(_previousState: { error: string }, formData: FormData) {
  const result = await createStoryRecord(formData)
  if ('error' in result) return result
  const language = String(formData.get('language') || 'zh')
  const creationMode = String(formData.get('creationMode') || 'advanced')
  const init = creationMode === 'advanced' ? 'true' : 'multi'
  redirect(`/${language}/stories/${result.id}?init=${init}`)
}
