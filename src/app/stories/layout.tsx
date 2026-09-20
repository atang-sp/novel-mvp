import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'

export default async function StoriesLayout({ children }: { children: React.ReactNode }) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // 获取用户剩余额度
  const { data: balance } = await supabase
    .from('user_balances')
    .select('credits')
    .eq('user_id', user.id)
    .single()

  const credits = balance?.credits ?? null

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/stories" className="font-bold text-lg hover:text-stone-600 transition-colors">
            AI 小说生成器
          </Link>
          <div className="text-sm text-stone-500 flex items-center gap-4">
            <Link href="/stories" className="font-medium text-stone-900 hover:underline">我的小说</Link>
            {(user.id === process.env.ADMIN_USER_ID || user.email === 'rkz2013@126.com') && (
              <Link href="/admin" className="font-medium text-stone-900 hover:underline text-rose-600">后台管理</Link>
            )}

            {/* 余额显示 */}
            {credits !== null ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  credits <= 3
                    ? 'bg-red-100 text-red-700'
                    : credits <= 10
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                ✦ 剩余 {credits} 次
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-500">
                ✦ 无额度
              </span>
            )}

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
