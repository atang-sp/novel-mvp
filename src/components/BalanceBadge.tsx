'use client'

import { useCallback, useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { createClient } from '@/utils/supabase/client'
import type { CreditPhase } from '@/lib/credits-client'
import { useLocale, useTranslations } from 'next-intl'

export default function BalanceBadge({ initialCredits }: { initialCredits: number }) {
  const locale = useLocale()
  const t = useTranslations('BalanceBadge')
  const [credits, setCredits] = useState(initialCredits)
  const [phase, setPhase] = useState<CreditPhase | null>(null)
  const refresh = useCallback(async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data } = await supabase.from('user_balances').select('credits').eq('user_id', user.id).single()
    if (typeof data?.credits === 'number') setCredits(data.credits)
  }, [])

  useEffect(() => {
    const changed = (event: Event) => {
      setPhase((event as CustomEvent<{ phase: CreditPhase }>).detail.phase)
      void refresh()
    }
    const focused = () => { void refresh() }
    window.addEventListener('credits-changed', changed)
    window.addEventListener('focus', focused)
    const timer = window.setInterval(() => { if (!document.hidden) void refresh() }, 30_000)
    return () => {
      window.removeEventListener('credits-changed', changed)
      window.removeEventListener('focus', focused)
      window.clearInterval(timer)
    }
  }, [refresh])

  useEffect(() => {
    if (phase !== 'settled') return
    const timer = window.setTimeout(() => setPhase(null), 4000)
    return () => window.clearTimeout(timer)
  }, [phase])

  return <Link href="/account" title={t('title')} className="flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50/80 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100/70 transition-colors shadow-xs">
    <Sparkles className="h-3 w-3 text-amber-600" />
    <span>{t('available', { count: credits.toLocaleString(locale) })}</span>
    {phase === 'reserved' && <span className="text-amber-700">· {t('reserved')}</span>}
    {phase === 'settled' && <span className="text-amber-700">· {t('settled')}</span>}
  </Link>
}
