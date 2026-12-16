import { getRequestUser } from '@/utils/supabase/cached-auth'
import { redirect } from 'next/navigation'

export default async function StoriesLayout({ children }: { children: React.ReactNode }) {
  const { user } = await getRequestUser()

  if (!user) {
    redirect('/login')
  }

  return <div className="min-h-screen bg-stone-50 text-stone-900">{children}</div>
}
