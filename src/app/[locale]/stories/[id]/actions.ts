'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { aiModel } from '@/lib/ai-config'
import { z } from 'zod'

const uuidSchema = z.string().uuid()

export async function saveSegment(storyId: string, content: string, promptUsed: string, sequence: number, segmentId?: string, skipRevalidate?: boolean) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')
  if (!content.trim() || content.length > 50000 || !Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid segment')
  if (promptUsed.length > 4000 || !uuidSchema.safeParse(storyId).success) throw new Error('Invalid segment')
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
      if (!skipRevalidate) {
        revalidatePath(`/stories/${storyId}`)
        revalidatePath('/stories')
      }
      return existing as { id: string; content: string; sequence: number }
    }
  }
  if (error?.code === '23505') {
    const { data: latest } = await supabase.from('story_segments').select('sequence').eq('story_id', storyId).order('sequence', { ascending: false }).limit(1).maybeSingle()
    throw new Error(`CHAPTER_SEQUENCE_CONFLICT:${latest?.sequence || 0}`)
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

  if (!skipRevalidate) {
    revalidatePath(`/stories/${storyId}`)
    revalidatePath('/stories')
  }
  return data as { id: string; content: string; sequence: number; title?: string }
}

export async function replaceSavedSegment(storyId: string, segmentId: string, expectedContent: string, newContent: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('请先登录。')
  if (!uuidSchema.safeParse(storyId).success || !uuidSchema.safeParse(segmentId).success
    || !expectedContent || expectedContent.length > 50000 || !newContent.trim() || newContent.length > 50000) {
    throw new Error('局部修改内容无效。')
  }
  const { data, error } = await supabase.rpc('replace_story_segment', {
    p_story_id: storyId, p_segment_id: segmentId,
    p_expected_content: expectedContent, p_new_content: newContent,
  }).single()
  if (error || !data) {
    if (error?.code === 'P0001') throw new Error('章节已在其他位置修改，请刷新后重新划线。')
    console.error('[chapter.selection-rewrite.save]', error?.message || 'no row returned')
    throw new Error('局部修改保存失败，原文未改变。')
  }
  revalidatePath(`/stories/${storyId}`)
  revalidatePath('/stories')
  const saved = data as { segment_id: string; updated_content: string; segment_sequence: number }
  return { id: saved.segment_id, content: saved.updated_content, sequence: saved.segment_sequence }
}

export async function toggleStoryPublic(storyId: string, input: boolean | { isPublic: boolean; publicSummary?: string; adultsConfirmed?: boolean; consentConfirmed?: boolean }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('请先登录')

  const values = typeof input === 'boolean' ? { isPublic: input } : input
  const summary = values.publicSummary?.trim()
  if (values.isPublic && (!summary || summary.length > 1000 || !values.adultsConfirmed || !values.consentConfirmed)) {
    throw new Error('公开前必须填写简介并确认成年人与同意边界。')
  }

  const { error } = await supabase
    .from('stories')
    .update({
      is_public: values.isPublic,
      ...(values.isPublic ? {
        public_summary: summary,
        adults_confirmed: true,
        consent_confirmed: true,
        published_at: new Date().toISOString(),
      } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', storyId)
    .eq('user_id', user.id)

  if (error) {
    console.error('Failed to toggle public state', error.message)
    throw new Error('更新公开分享状态失败')
  }

  revalidatePath(`/stories/${storyId}`)
  revalidatePath('/stories')
  revalidatePath(`/share/${storyId}`)
  return { success: true, isPublic: values.isPublic }
}

export async function submitFeedback(storyId: string, type: 'thumbs_up' | 'thumbs_down' | 'text', content: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')

  const parsed = z.object({
    storyId: z.string().uuid(),
    type: z.enum(['thumbs_up', 'thumbs_down', 'text']),
    content: z.string().max(1000),
  }).safeParse({ storyId, type, content })
  if (!parsed.success || (type === 'text' && !content.trim())) throw new Error('反馈内容无效')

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

export type CloudDraft = { id: string; sequence: number; prompt: string; content: string; revision: number; device_id: string; updated_at?: string }

export async function saveDraftToCloud(storyId: string, draft: { id: string; sequence: number; prompt: string; content: string; cloudRevision: number; deviceId: string }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false as const, conflict: false as const }

  const parsed = z.object({ storyId: z.string().uuid(), id: z.string().uuid(), sequence: z.number().int().positive(), prompt: z.string().max(4000), content: z.string().max(50000), cloudRevision: z.number().int().nonnegative(), deviceId: z.string().min(1).max(200) }).safeParse({ storyId, ...draft })
  if (!parsed.success) return { success: false as const, conflict: false as const }
  const { data, error } = await supabase.rpc('save_story_draft', {
    p_story_id: storyId, p_id: draft.id, p_sequence: draft.sequence, p_prompt: draft.prompt,
    p_content: draft.content, p_device_id: draft.deviceId, p_expected_revision: draft.cloudRevision,
  }).single()

  if (error) {
    console.error('Failed to save cloud draft', error.message)
    return { success: false as const, conflict: false as const }
  }
  const result = data as unknown as (CloudDraft & { conflict: boolean }) | null
  if (result?.conflict) return { success: false as const, conflict: true as const, serverDraft: result }
  return { success: true as const, conflict: false as const, revision: Number(result?.revision || draft.cloudRevision + 1) }
}

export async function getCloudDraft(storyId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content, revision, device_id, updated_at')
    .eq('story_id', storyId)
    .single()

  if (error || !data) return null
  return data
}

export async function deleteCloudDraft(storyId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('delete_story_draft', { p_story_id: storyId })
  if (error) throw new Error('删除云草稿失败')
}
