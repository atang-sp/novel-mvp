import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'
import ActivationForm from './ActivationForm'

export const dynamic = 'force-dynamic'

export default async function ActivatePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>
}) {
  const locale = await getLocale()
  const t = await getTranslations('Activation')
  const query = await searchParams
  const next = safeInternalPath(query.next || '/stories/new', '/stories/new')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/activate?next=${encodeURIComponent(next)}`)}`)
  }

  const { data: balance } = await supabase.from('user_balances').select('credits').eq('user_id', user.id).maybeSingle()
  if (balance) redirect(next)

  return (
    <div className="flex min-h-[calc(100vh-8rem)] items-center justify-center px-4 py-12">
      <div className="space-y-4">
        <ActivationForm next={next} errorMessage={query.error} />
        <p className="text-center text-xs text-stone-500">{t('noCode')}</p>
      </div>
    </div>
  )
}
