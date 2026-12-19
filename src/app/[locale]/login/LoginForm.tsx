'use client'

import { useState, useTransition } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { login, signup, resendVerification } from './actions'
import { Feather, Loader2, Lock, Mail, Sparkles, UserPlus, LogIn, MessageCircle, ShieldCheck } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

export default function LoginForm({
  signupInitially = false,
  signupEnabled = true,
  errorMessage,
  infoMessage,
  discourseEnabled = false,
  nextPath = '/stories',
}: {
  signupInitially?: boolean
  signupEnabled?: boolean
  errorMessage?: string
  infoMessage?: string
  discourseEnabled?: boolean
  nextPath?: string
}) {
  const locale = useLocale()
  const t = useTranslations('LoginForm')
  const [tab, setTab] = useState<'login' | 'signup'>(signupEnabled && signupInitially ? 'signup' : 'login')
  const [isPending, startTransition] = useTransition()
  const [pendingAction, setPendingAction] = useState<'login' | 'signup' | 'resend' | null>(null)

  const handleAction = (
    kind: 'login' | 'signup' | 'resend',
    action: (formData: FormData) => Promise<void>,
  ) => (formData: FormData) => {
    if (isPending) return
    setPendingAction(kind)
    startTransition(async () => {
      try {
        await action(formData)
      } finally {
        setPendingAction(null)
      }
    })
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-stone-200/80 bg-white p-6 sm:p-8 shadow-xl shadow-stone-900/5 space-y-6 backdrop-blur-xs">
      {/* 顶部标题与 Logo */}
      <div className="text-center space-y-2">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-600 to-stone-900 text-white shadow-sm shadow-amber-900/10">
          <Feather className="h-5 w-5" />
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-stone-900">
          {tab === 'login' ? t('welcome') : t('signupTitle')}
        </h2>
        <p className="text-xs text-stone-500">
          {tab === 'login' ? t('loginDescription') : t('signupDescription')}
        </p>
      </div>

      {/* Tab 切换器 */}
      {signupEnabled && <div className="grid grid-cols-2 rounded-xl bg-stone-100 p-1 text-xs font-semibold text-stone-600">
        <button
          type="button"
          disabled={isPending}
          onClick={() => setTab('login')}
          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
            tab === 'login'
              ? 'bg-white text-stone-950 shadow-xs font-bold'
              : 'hover:text-stone-900'
          }`}
        >
          <LogIn className="h-3.5 w-3.5" /> {t('loginTab')}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => setTab('signup')}
          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
            tab === 'signup'
              ? 'bg-white text-stone-950 shadow-xs font-bold'
              : 'hover:text-stone-900'
          }`}
        >
          <UserPlus className="h-3.5 w-3.5" /> {t('signupTab')}
        </button>
      </div>}

      {/* 表单区域 */}
      <form className="space-y-4">
        <input type="hidden" name="next" value={nextPath} />
        <input type="hidden" name="locale" value={locale} />
        {/* 邮箱 */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-medium text-stone-700 flex items-center gap-1">
            <Mail className="h-3 w-3 text-stone-400" /> {t('email')}
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="author@example.com"
            required
            className="h-10 bg-stone-50/70 border-stone-200 focus:bg-white text-sm"
          />
        </div>

        {/* 密码 */}
        <div className="space-y-1.5">
          <Label htmlFor="password" className="text-xs font-medium text-stone-700 flex items-center gap-1">
            <Lock className="h-3 w-3 text-stone-400" /> {t('password')}
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            placeholder="••••••••"
            required
            className="h-10 bg-stone-50/70 border-stone-200 focus:bg-white text-sm"
          />
          {tab === 'login' && signupEnabled && (
            <a href={`/${locale}/forgot-password`} className="inline-block text-[11px] font-medium text-amber-800 hover:underline">
              {t('forgotPassword')}
            </a>
          )}
        </div>

        {/* 注册：成年确认，邀请码留到开始写作时使用 */}
        {signupEnabled && tab === 'signup' && (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 animate-in fade-in slide-in-from-top-2">
            <label className="flex items-start gap-2 text-xs text-amber-950">
              <input
                type="checkbox"
                name="adult_confirmed"
                value="2026-09-21"
                required
                className="mt-0.5 h-4 w-4 rounded border-amber-300 text-amber-700 focus:ring-amber-500"
              />
              <span className="leading-relaxed">
                <ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-amber-600" />
                {t('adultConfirm')}
              </span>
            </label>
            <p className="text-[11px] text-amber-900/80 leading-tight">{t('inviteLater')}</p>
          </div>
        )}

        {/* 错误与消息提示 */}
        {errorMessage && (
          <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 leading-relaxed animate-in fade-in">
            {errorMessage}
          </div>
        )}
        {infoMessage && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed animate-in fade-in">
            {infoMessage}
          </div>
        )}

        {/* 提交按钮 */}
        <div className="pt-2 space-y-3">
          {tab === 'login' ? (
            <>
              <button
                formAction={handleAction('login', login)}
                disabled={isPending}
                aria-busy={isPending && pendingAction === 'login'}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-stone-900 text-white text-sm font-semibold shadow-sm hover:bg-stone-800 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isPending && pendingAction === 'login' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('loggingIn')}
                  </>
                ) : (
                  t('login')
                )}
              </button>
              {discourseEnabled && <a href={`/api/auth/discourse-sso?next=${encodeURIComponent(nextPath)}&locale=${encodeURIComponent(locale)}`} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 text-sm font-bold text-amber-900"><MessageCircle className="h-4 w-4"/>{t('forumLogin')}</a>}
            </>
          ) : (
            <>
              <button
                formAction={handleAction('signup', signup)}
                disabled={isPending}
                aria-busy={isPending && pendingAction === 'signup'}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-700 to-amber-900 text-white text-sm font-semibold shadow-sm hover:from-amber-800 hover:to-amber-950 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isPending && pendingAction === 'signup' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('signingUp')}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 text-amber-300" />
                    {t('signup')}
                  </>
                )}
              </button>
              <button
                formAction={handleAction('resend', resendVerification)}
                formNoValidate
                disabled={isPending}
                aria-busy={isPending && pendingAction === 'resend'}
                className="w-full inline-flex items-center justify-center gap-1.5 text-center text-xs font-medium text-stone-500 hover:text-stone-900 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isPending && pendingAction === 'resend' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t('resending')}
                  </>
                ) : (
                  t('resendVerification')
                )}
              </button>
            </>
          )}
        </div>
      </form>

      {/* 底部小提示 */}
      <div className="text-center pt-1 border-t border-stone-100">
        {tab === 'login' ? (
          <p className="text-xs text-stone-500">
            {signupEnabled ? <>{t('firstVisit')}{' '}
              <button
                type="button"
                onClick={() => setTab('signup')}
                className="text-amber-800 font-semibold hover:underline"
              >
                {t('registerInvite')}
              </button></> : t('signupClosed')}
          </p>
        ) : (
          <p className="text-xs text-stone-500">
            {t('hasAccount')}{' '}
            <button
              type="button"
              onClick={() => setTab('login')}
              className="text-amber-800 font-semibold hover:underline"
            >
              {t('backToLogin')}
            </button>
          </p>
        )}
      </div>
    </div>
  )
}
