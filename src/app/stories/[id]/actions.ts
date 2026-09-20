'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { aiModel } from '@/lib/ai-config'

export async function saveSegment(storyId: string, content: string, promptUsed: string, sequence: number, segmentId?: string) {
  const supabase = createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')
  if (!content.trim() || !Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid segment')
  if (segmentId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segmentId)) throw new Error('Invalid segment ID')

  // RLS will ensure they can only insert into their own story
  const { data, error } = await supabase
    .from('story_segments')
    .insert([
      {
        ...(segmentId ? { id: segmentId } : {}),
        story_id: storyId,
        sequence,
        prompt_used: promptUsed,
        content,
        model: aiModel,
      }
    ])
    .select('id, content, sequence')
    .single()

  if (error?.code === '23505' && segmentId) {
    const { data: existing } = await supabase.from('story_segments').select('id, content, sequence')
      .eq('id', segmentId).eq('story_id', storyId).single()
    if (existing?.content === content && existing.sequence === sequence) {
      revalidatePath(`/stories/${storyId}`)
      revalidatePath('/stories')
      return existing as { id: string; content: string; sequence: number }
    }
  }
  if (error || !data) {
    console.error('Failed to save segment', error)
    throw new Error('Failed to save segment')
  }

  // Update story's updated_at timestamp
  const { error: updateError } = await supabase
    .from('stories')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', storyId)

  if (updateError) console.error('Failed to update story timestamp', updateError.message)

  // 异步触发记忆提取（不阻塞前端）
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3001'
  fetch(`${siteUrl}/api/extract-memory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storyId, segmentId: data.id, content })
  }).catch(err => console.error('Failed to trigger extract-memory:', err))

  revalidatePath(`/stories/${storyId}`)
  revalidatePath('/stories')
  return data as { id: string; content: string; sequence: number; title?: string }
}

export async function toggleStoryPublic(storyId: string, isPublic: boolean) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('请先登录')

  const { error } = await supabase
    .from('stories')
    .update({ is_public: isPublic, updated_at: new Date().toISOString() })
    .eq('id', storyId)
    .eq('user_id', user.id)

  if (error) {
    console.error('Failed to toggle public state', error.message)
    throw new Error('更新公开分享状态失败')
  }

  revalidatePath(`/stories/${storyId}`)
  revalidatePath('/stories')
  revalidatePath(`/share/${storyId}`)
  return { success: true, isPublic }
}

export async function getStoryFullContent(storyId: string) {
  const supabase = createClient()
  const { data: story, error: storyError } = await supabase
    .from('stories')
    .select('id, title, premise, is_public')
    .eq('id', storyId)
    .single()

  if (storyError || !story) throw new Error('未找到小说')

  const { data: segments, error: segmentsError } = await supabase
    .from('story_segments')
    .select('id, sequence, title, content')
    .eq('story_id', storyId)
    .order('sequence', { ascending: true })

  if (segmentsError) throw new Error('读取章节失败')

  return {
    story,
    segments: segments || [],
  }
}

export async function submitFeedback(storyId: string, type: 'thumbs_up' | 'thumbs_down' | 'text', content: string) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')

  const { error } = await supabase
    .from('user_feedbacks')
    .insert([
      {
        user_id: user.id,
        story_id: storyId,
        feedback_type: type,
        content: content
      }
    ])

  if (error) {
    console.error('Failed to submit feedback', error)
    throw new Error('反馈提交失败')
  }

  return { success: true }
}

export async function saveDraftToCloud(storyId: string, draft: { id: string; sequence: number; prompt: string; content: string }) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false }

  const { error } = await supabase
    .from('story_drafts')
    .upsert({
      id: draft.id,
      story_id: storyId,
      sequence: draft.sequence,
      prompt: draft.prompt,
      content: draft.content,
      updated_at: new Date().toISOString()
    }, { onConflict: 'story_id' })

  if (error) {
    console.error('Failed to save cloud draft', error.message)
    return { success: false }
  }
  return { success: true }
}

export async function getCloudDraft(storyId: string) {
  const supabase = createClient()
  const { data, error } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content')
    .eq('story_id', storyId)
    .single()

  if (error || !data) return null
  return data
}

export async function deleteCloudDraft(storyId: string) {
  const supabase = createClient()
  await supabase
    .from('story_drafts')
    .delete()
    .eq('story_id', storyId)
}
