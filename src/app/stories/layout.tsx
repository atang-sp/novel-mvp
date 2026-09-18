import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'

export default async function StoriesLayout({ children }: { children: React.ReactNode }) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/stories" className="font-bold text-lg hover:text-stone-600 transition-colors">
            AI 小说生成器
          </Link>
          <div className="text-sm text-stone-500 flex gap-4">
            <Link href="/stories" className="font-medium text-stone-900 hover:underline">我的小说</Link>
            <span className="hidden sm:inline">{user.email}</span>
            <form action="/auth/signout" method="post">
              <button className="hover:text-stone-900 transition-colors">登出</button>
            </form>
          </div>
        </div>
      </header>
      <main className="max-w-4xl mx-auto px-4 py-8">
        {children}
      </main>
    </div>
  )
}
