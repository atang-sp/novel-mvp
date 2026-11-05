'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { getTranslations } from 'next-intl/server'

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function deleteStory(storyId: string): Promise<{ success: boolean; error?: string }> {
  const t = await getTranslations('Actions.DeleteStory')
  if (!storyId || !uuidRegex.test(storyId)) {
    return { success: false, error: t('invalidStoryId') }
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { success: false, error: t('loginRequired') }
  }

  const { error } = await supabase.rpc('delete_story', { p_story_id: storyId })
  if (error) {
    console.error('[story.delete]', error.code, error.message)
    return { success: false, error: t('deleteFailed') }
  }

  revalidatePath('/stories')
  return { success: true }
}
