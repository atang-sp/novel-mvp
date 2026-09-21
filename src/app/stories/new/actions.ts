'use server'

import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { composeStoryPremise, storyStarters } from '@/lib/story-starters'
import { buildQuickStory } from '@/lib/quick-story-presets'

export async function createStory(_previousState: { error: string }, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')
  if (String(formData.get('adult_terms')) !== '2026-09-21') return { error: '创作前请确认成人内容条款。' }

  const mode = String(formData.get('creationMode') || 'advanced')
  if (mode !== 'quick' && mode !== 'advanced') return { error: '请选择有效的创作方式。' }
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
    const preset = buildQuickStory(pairingId, styleId, scenarioId)
    if (!preset) return { error: '请选择有效的角色组合、风格和开场。' }
    title = title || preset.title
    background = preset.background + (notes ? `\n\n[用户补充偏好]\n${notes}` : '')
    characterCards = ''
    opening = preset.opening
  }
  const premise = composeStoryPremise(background, characterCards, opening)
  if (!title || !premise) return { error: '请填写标题，并选择开场或补充角色、背景设定。' }
  if (premise.length > 40000) return { error: '设定内容过长，请控制在 40000 字符以内。' }

  const { error: termsError } = await supabase.from('adult_terms_acceptances').upsert({ user_id: user.id, terms_version: '2026-09-21', accepted_at: new Date().toISOString() })
  if (termsError) return { error: '成人内容条款确认保存失败，请重试。' }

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
          starterId: mode === 'advanced' && storyStarters.some(starter => starter.id === starterId) ? starterId : null,
        },
      }
    ])
    .select()
    .single()

  if (error || !data) {
    console.error('Error creating story', error)
    return { error: '创建失败，请稍后重试。你填写的内容已保留。' }
  }

  // Redirect to the newly created story reader page
  redirect(`/stories/${data.id}?init=true`)
}
