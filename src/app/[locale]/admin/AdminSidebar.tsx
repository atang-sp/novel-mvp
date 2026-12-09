'use client'

import { usePathname } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { useTranslations } from 'next-intl'
import {
  LayoutDashboard,
  Users,
  BarChart3,
  FileText,
  Activity,
  Settings,
  Menu,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { cn } from 'cn'

type NavItem = {
  key: string
  href: string
  icon: typeof LayoutDashboard
  exact?: boolean
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', href: '/admin', icon: LayoutDashboard, exact: true },
  { key: 'users', href: '/admin/users', icon: Users },
  { key: 'analytics', href: '/admin/analytics', icon: BarChart3 },
  { key: 'audit', href: '/admin/audit', icon: FileText },
  { key: 'generationDiagnostics', href: '/admin/generation-diagnostics', icon: Activity },
  { key: 'settings', href: '/admin/settings', icon: Settings },
]

function isActive(pathname: string, href: string, exact?: boolean) {
  const stripped = pathname.replace(/^\/(zh|en|zh-TW|ja)/, '')
  if (exact) return stripped === href
  return stripped === href || stripped.startsWith(href + '/')
}

export function AdminSidebar() {
  const pathname = usePathname()
  const t = useTranslations('AdminNav')
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <>
      {/* Mobile toggle */}
      <div className="lg:hidden sticky top-16 z-30 flex items-center gap-2 border-b border-stone-200 bg-[#faf9f6]/90 backdrop-blur-sm px-4 py-2">
        <button
          onClick={() => setMobileOpen(!mobileOpen)}
          className="p-1.5 rounded-lg text-stone-600 hover:bg-stone-100 transition-colors"
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
        <span className="text-sm font-medium text-stone-700">{t('title')}</span>
      </div>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 top-[calc(4rem+2.75rem)] z-20 bg-black/20"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          'shrink-0 border-r border-stone-200 bg-white/80 backdrop-blur-sm',
          'lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:w-56 lg:block',
          mobileOpen
            ? 'fixed top-[calc(4rem+2.75rem)] left-0 z-20 w-64 h-[calc(100vh-4rem-2.75rem)] shadow-xl'
            : 'hidden'
        )}
      >
        <nav className="flex flex-col gap-1 p-3">
          {NAV_ITEMS.map(({ key, href, icon: Icon, exact }) => {
            const active = isActive(pathname, href, exact)
            return (
              <Link
                key={key}
                href={href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                  active
                    ? 'bg-stone-900 text-white shadow-sm'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                )}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{t(key)}</span>
              </Link>
            )
          })}
        </nav>
      </aside>
    </>
  )
}
