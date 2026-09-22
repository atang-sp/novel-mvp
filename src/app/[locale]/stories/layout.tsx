import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'

export default async function StoriesLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  return <div className="min-h-screen bg-stone-50 text-stone-900">{children}</div>
}
