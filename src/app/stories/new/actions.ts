'use server'

import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'

export async function createStory(formData: FormData) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) throw new Error('Not logged in')

  const title = String(formData.get('title') || '').trim()
  const premise = String(formData.get('premise') || '').trim()
  if (!title || !premise) throw new Error('Title and premise are required')

  const { data, error } = await supabase
    .from('stories')
    .insert([
      {
        title,
        premise,
        user_id: user.id
      }
    ])
    .select()
    .single()

  if (error || !data) {
    console.error('Error creating story', error)
    throw new Error('Failed to create story')
  }

  // Redirect to the newly created story reader page
  redirect(`/stories/${data.id}?init=true`)
}
