import crypto from 'crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { confirmDiscourseConnection } from './actions'
import { getTranslations } from 'next-intl/server'

export default async function ConnectAccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'AccountConnect' })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/connect`)}&message=${encodeURIComponent(t('loginRequired'))}`)
  const token = (await cookies()).get('discourse_bind_token')?.value
  const hash = token ? crypto.createHash('sha256').update(token).digest('hex') : ''
  const { data: intent } = hash ? await getSupabaseAdmin().from('identity_binding_intents').select('email, username, expires_at').eq('token_hash', hash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle() : { data: null }

  if (!intent) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4 text-center">
          <h1 className="text-xl font-bold text-stone-900">{t('invalidTitle')}</h1>
          <p className="text-sm text-stone-500">{t('invalidDescription')}</p>
          <div className="pt-2">
            <Link href="/login" className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 transition-colors">
              {t('backToLogin')}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const isEmailMismatch = user.email && intent.email && user.email.toLowerCase() !== intent.email.toLowerCase()

  if (isEmailMismatch) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-6 shadow-sm space-y-4">
          <h1 className="text-xl font-bold text-amber-950">{t('emailMismatchTitle')}</h1>
          <p className="text-sm text-amber-900 leading-relaxed">
            {t('emailMismatch', { accountEmail: user.email || '', username: intent.username, forumEmail: intent.email })}
          </p>
          <p className="text-xs text-stone-500 leading-relaxed">
            {t('emailMismatchHelp')}
          </p>
          <div className="flex items-center gap-3 pt-2">
            <form action="/auth/signout" method="post">
              <button className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 transition-colors">
                {t('signOut')}
              </button>
            </form>
            <Link href="/stories" className="text-sm text-stone-500 hover:text-stone-800">
              {t('skip')}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg p-8">
      <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-5">
        <h1 className="text-2xl font-bold text-stone-900">{t('connectTitle')}</h1>
        <p className="text-sm text-stone-600 leading-relaxed">
          {t('connectDescription', { username: intent.username, forumEmail: intent.email, accountEmail: user.email || '' })}
        </p>
        <div className="flex items-center gap-3 pt-2">
          <form action={confirmDiscourseConnection}>
            <input type="hidden" name="locale" value={locale} />
            <button className="rounded-lg bg-stone-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-800 transition-colors">
              {t('confirm')}
            </button>
          </form>
          <Link href="/stories" className="text-sm text-stone-500 hover:text-stone-800">
            {t('skip')}
          </Link>
        </div>
      </div>
    </div>
  )
}
