import { Suspense } from 'react'
import { getRequestSupabase, getRequestUser } from '@/utils/supabase/cached-auth'
import { Link } from '@/i18n/routing'
import { BookOpen, Feather, LogOut, Plus, Shield, Sparkles, User } from 'lucide-react'
import { isAdminUser } from '@/lib/admin-auth'
import BalanceBadge from './BalanceBadge'
import { getTranslations } from 'next-intl/server'
import LanguageSwitcher from './LanguageSwitcher'
import RefreshPageButton from './RefreshPageButton'

async function NavbarBalance({ userId }: { userId: string }) {
  const supabase = await getRequestSupabase()
  const { data: balance } = await supabase
    .from('user_balances')
    .select('credits')
    .eq('user_id', userId)
    .single()

  return <BalanceBadge initialCredits={balance?.credits ?? 0} />
}

export default async function Navbar() {
  const [{ user }, t] = await Promise.all([
    getRequestUser(),
    getTranslations('Navbar'),
  ])

  return (
    <header className="sticky top-0 z-40 w-full border-b border-stone-200/70 bg-[#faf9f6]/80 backdrop-blur-md transition-all">
      <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-2 px-4 py-2 sm:px-6">
        {/* Brand Logo */}
        <Link href={user ? '/stories' : '/'} className="flex shrink-0 items-center gap-2.5 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-600 to-stone-900 text-white shadow-sm shadow-amber-900/10 group-hover:scale-105 transition-transform">
            <Feather className="h-4.5 w-4.5" />
          </div>
          <div className="flex flex-col">
            <span className="text-base font-bold tracking-tight text-stone-900 leading-tight">
              {t('brandName')}
            </span>
            <span className="text-[10px] text-stone-400 font-medium tracking-wide">
              {t('brandSubtitle')}
            </span>
          </div>
        </Link>

        {/* Right Navigation */}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1 sm:gap-4">
          <RefreshPageButton />
          <LanguageSwitcher />
          
          {user ? (
            <>
              {/* 我的小说导航 */}
              <Link
                href="/stories"
                className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-stone-950 transition-colors px-2.5 py-1.5 rounded-lg hover:bg-stone-100"
              >
                <BookOpen className="h-3.5 w-3.5 text-stone-500" />
                {t('myStories')}
              </Link>

              {/* 额度胶囊 */}
              <Suspense fallback={<span className="inline-block h-6 w-20 rounded-full border border-amber-200/60 bg-amber-50/80" aria-hidden="true" />}>
                <NavbarBalance userId={user.id} />
              </Suspense>

              {/* 新建小说快捷入口 */}
              <Link
                href="/stories/new"
                className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-stone-800 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden xs:inline">{t('newStory')}</span>
              </Link>

              {/* 管理后台入口 */}
              {isAdminUser(user) && (
                <Link
                  href="/admin"
                  title={t('adminPanel')}
                  className="rounded-lg p-2 text-amber-500 hover:bg-amber-50 hover:text-amber-700 transition-colors"
                >
                  <Shield className="h-4 w-4" />
                </Link>
              )}

              {/* 个人中心 */}
              <Link
                href="/account"
                title={t('myAccount')}
                className="rounded-lg p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700 transition-colors"
              >
                <User className="h-4 w-4" />
              </Link>

              {/* 登出 */}
              <form action="/auth/signout" method="post" className="flex items-center">
                <button
                  type="submit"
                  title={t('logout')}
                  className="rounded-lg p-2 text-stone-400 hover:bg-stone-100 hover:text-stone-700 transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </form>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-stone-600 hover:text-stone-900 transition-colors"
              >
                {t('login')}
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-stone-800 transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                {t('startCreatingFree')}
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
