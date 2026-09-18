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

  revalidatePath(`/stories/${storyId}`)
  revalidatePath('/stories')
  return data as { id: string; content: string; sequence: number }
}
