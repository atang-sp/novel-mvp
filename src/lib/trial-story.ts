import { isAdvancedStory } from '@/lib/prompts/advanced'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isReviewedShareReady } from '@/lib/serial-continuity'

export async function trialStory(id: string) {
  const admin = getSupabaseAdmin()
  const [story, latest] = await Promise.all([
    admin.from('stories').select('title, settings, last_memory_sequence').eq('id', id).eq('is_public', true).maybeSingle(),
    admin.from('shared_story_segments').select('sequence').eq('story_id', id).order('sequence', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (story.error || latest.error) throw new Error('SHARE_UNAVAILABLE')
  if (!story.data || !latest.data) return null
  const { settings, last_memory_sequence } = story.data
  if (!isReviewedShareReady(settings?.serialState, last_memory_sequence, latest.data.sequence, isAdvancedStory(settings))) return null
  return { title: story.data.title as string }
}
