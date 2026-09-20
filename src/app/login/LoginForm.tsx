'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { login, signup, loginWithDiscourse } from './actions'
import { Feather, KeyRound, Lock, Mail, Sparkles, UserPlus, LogIn, MessageCircle } from 'lucide-react'

export default function LoginForm({
  errorMessage,
  infoMessage,
}: {
  errorMessage?: string
  infoMessage?: string
}) {
  const [tab, setTab] = useState<'login' | 'signup'>('login')

  return (
    <div className="w-full max-w-md rounded-2xl border border-stone-200/80 bg-white p-6 sm:p-8 shadow-xl shadow-stone-900/5 space-y-6 backdrop-blur-xs">
      {/* 顶部标题与 Logo */}
      <div className="text-center space-y-2">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-600 to-stone-900 text-white shadow-sm shadow-amber-900/10">
          <Feather className="h-5 w-5" />
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-stone-900">
          {tab === 'login' ? '欢迎回到窈歌AI' : '开启你的长篇创作之旅'}
        </h2>
        <p className="text-xs text-stone-500">
          {tab === 'login' ? '登录你的账号，继续未完成的故事' : '输入内测邀请码，立即获赠专属创作额度'}
        </p>
      </div>

      {/* Tab 切换器 */}
      <div className="grid grid-cols-2 rounded-xl bg-stone-100 p-1 text-xs font-semibold text-stone-600">
        <button
          type="button"
          onClick={() => setTab('login')}
          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all ${
            tab === 'login'
              ? 'bg-white text-stone-950 shadow-xs font-bold'
              : 'hover:text-stone-900'
          }`}
        >
          <LogIn className="h-3.5 w-3.5" /> 账号登录
        </button>
        <button
          type="button"
          onClick={() => setTab('signup')}
          className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all ${
            tab === 'signup'
              ? 'bg-white text-stone-950 shadow-xs font-bold'
              : 'hover:text-stone-900'
          }`}
        >
          <UserPlus className="h-3.5 w-3.5" /> 邀请码注册
        </button>
      </div>

      {/* 表单区域 */}
      <form className="space-y-4">
        {/* 邮箱 */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-medium text-stone-700 flex items-center gap-1">
            <Mail className="h-3 w-3 text-stone-400" /> 登录邮箱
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
            <Lock className="h-3 w-3 text-stone-400" /> 账号密码
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            placeholder="••••••••"
            required
            className="h-10 bg-stone-50/70 border-stone-200 focus:bg-white text-sm"
          />
        </div>

        {/* 邀请码输入框（仅注册 Tab 展示） */}
        {tab === 'signup' && (
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="invite_code" className="text-xs font-bold text-amber-950 flex items-center gap-1">
                <KeyRound className="h-3.5 w-3.5 text-amber-600" /> 内测邀请码
              </Label>
              <span className="text-[10px] text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-full font-medium">
                送 20 次创作额度
              </span>
            </div>
            <Input
              id="invite_code"
              name="invite_code"
              type="text"
              placeholder="例如：NOVEL-2026-BETA"
              required={tab === 'signup'}
              className="h-10 font-mono uppercase tracking-wider bg-white border-amber-200 text-sm focus:border-amber-500"
              autoComplete="off"
            />
            <p className="text-[11px] text-amber-900/80 leading-tight">
              当前处于限量内测阶段。通过专属邀请码注册，即可初始化个人作家钱包。
            </p>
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
                formAction={login}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-stone-900 text-white text-sm font-semibold shadow-sm hover:bg-stone-800 transition-colors"
              >
                登录我的小说工坊
              </button>

              <div className="relative flex items-center py-1">
                <div className="grow border-t border-stone-200"></div>
                <span className="shrink-0 px-3 text-xs text-stone-400">或者</span>
                <div className="grow border-t border-stone-200"></div>
              </div>

              <button
                formAction={loginWithDiscourse}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl border border-amber-200/60 bg-amber-50/50 text-amber-900 text-sm font-bold shadow-sm hover:bg-amber-100/60 transition-colors"
              >
                <MessageCircle className="h-4 w-4 text-amber-600" />
                使用窈歌论坛账号登录
              </button>
            </>
          ) : (
            <button
              formAction={signup}
              className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-700 to-amber-900 text-white text-sm font-semibold shadow-sm hover:from-amber-800 hover:to-amber-950 transition-colors"
            >
              <Sparkles className="h-4 w-4 text-amber-300" />
              注册并领取 20 次创作额度
            </button>
          )}
        </div>
      </form>

      {/* 底部小提示 */}
      <div className="text-center pt-1 border-t border-stone-100">
        {tab === 'login' ? (
          <p className="text-xs text-stone-500">
            初次来访？{' '}
            <button
              type="button"
              onClick={() => setTab('signup')}
              className="text-amber-800 font-semibold hover:underline"
            >
              凭邀请码注册
            </button>
          </p>
        ) : (
          <p className="text-xs text-stone-500">
            已有账号？{' '}
            <button
              type="button"
              onClick={() => setTab('login')}
              className="text-amber-800 font-semibold hover:underline"
            >
              返回直接登录
            </button>
          </p>
        )}
      </div>
    </div>
  )
}
