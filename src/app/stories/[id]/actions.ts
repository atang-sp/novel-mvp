'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { aiModel } from '@/lib/ai-config'

export async function saveSegment(storyId: string, content: string, promptUsed: string, sequence: number) {
  const supabase = createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')
  if (!content.trim() || !Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid segment')

  // RLS will ensure they can only insert into their own story
  const { data, error } = await supabase
    .from('story_segments')
    .insert([
      {
        story_id: storyId,
        sequence,
        prompt_used: promptUsed,
        content,
        model: aiModel,
      }
    ])
    .select('id, content, sequence')
    .single()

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
