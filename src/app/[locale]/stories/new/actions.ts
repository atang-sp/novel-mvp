'use server'

import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { getStoryStarters, composeStoryPremise } from '@/lib/story-starters'
import { buildQuickStory } from '@/lib/quick-story-presets'
import { defaultSerialState } from '@/lib/serial-continuity'

import { getTranslations } from 'next-intl/server'

async function createStoryRecord(formData: FormData): Promise<{ id: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const t = await getTranslations('Actions.CreateStory')

  if (!user) return { error: t('loginRequired') }
  if (String(formData.get('adult_terms')) !== '2026-09-21') return { error: t('acceptTerms') }

  const mode = String(formData.get('creationMode') || 'advanced')
  if (mode !== 'quick' && mode !== 'advanced' && mode !== 'tag') return { error: t('invalidMode') }
  const language = String(formData.get('language') || 'zh')
  
  let title = String(formData.get('title') || '').trim()
  let background = String(formData.get('premise') || '')
  let characterCards = String(formData.get('characterCards') || '')
  let opening = String(formData.get('opening') || '')
  const starterId = String(formData.get('starterId') || '')
  const pairingId = String(formData.get('pairingId') || '')
  const styleId = String(formData.get('styleId') || '')
  const elementIds = formData.getAll('elementIds').map(String)
  const notes = String(formData.get('notes') || '').trim()
  const storyLength = String(formData.get('storyLength') || 'long')
  
  if (mode === 'quick') {
    const preset = buildQuickStory(pairingId, styleId, elementIds, language)
    if (!preset) return { error: t('invalidQuickOptions') }
    title = title || preset.title
    const notesLabel = language === 'zh-TW' ? '使用者補充偏好' : language === 'en' ? 'Additional user preferences' : '用户补充偏好'
    background = preset.background + (notes ? `\n\n[${notesLabel}]\n${notes}` : '')
    characterCards = ''
    opening = preset.opening
  } else if (mode === 'tag') {
    const { buildTagStoryPrompt } = await import('@/lib/tag-story-presets')
    const tagIds = formData.getAll('tagIds').map(String)
    title = title || '自定义标签故事'
    background = buildTagStoryPrompt(tagIds, title, notes)
    characterCards = ''
    opening = ''
  }
  const premise = composeStoryPremise(background, characterCards, opening, language)
  if (!title || !premise) return { error: t('missingFields') }
  if ([...premise].length > 40000) return { error: t('premiseTooLong') }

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
          storyLength,
          ...(mode === 'quick' ? { pairingId, styleId, elementIds, notes } : {}),
          ...(mode === 'tag' ? { tagIds: formData.getAll('tagIds').map(String), notes } : {}),
          characterCards,
          opening,
          background,
          starterId: mode === 'advanced' && starters.some(starter => starter.id === starterId) ? starterId : null,
          language,
          serialState: defaultSerialState(opening, premise),
        },
      }
    ])
    .select()
    .single()

  if (error || !data) {
    console.error('Error creating story', error)
    return { error: t('createFailed') }
  }

  return { id: data.id }
}

export async function createStoryForGeneration(formData: FormData) {
  return createStoryRecord(formData)
}

export async function createStory(_previousState: { error: string }, formData: FormData) {
  const result = await createStoryRecord(formData)
  if ('error' in result) return result
  const language = String(formData.get('language') || 'zh')
  redirect(`/${language}/stories/${result.id}?init=multi`)
}
