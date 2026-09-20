'use client'

import { useState, useEffect } from 'react'
import { Sparkles, X, CheckCircle2 } from 'lucide-react'

export function WelcomeModal({
  username,
  forumScore,
  bonusCredits,
  baseCredits,
  totalCredits,
}: {
  username: string
  forumScore: string
  bonusCredits: string
  baseCredits: string
  totalCredits: string
}) {
  const [open, setOpen] = useState(true)

  useEffect(() => {
    // 自动清理 URL 中的相关查询参数，防止刷新重复弹窗
    const url = new URL(window.location.href)
    url.searchParams.delete('welcome')
    url.searchParams.delete('username')
    url.searchParams.delete('forumScore')
    url.searchParams.delete('bonusCredits')
    url.searchParams.delete('baseCredits')
    url.searchParams.delete('totalCredits')
    window.history.replaceState({}, '', url.pathname + url.search)
  }, [])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/40 backdrop-blur-sm animate-in fade-in duration-300">
      <div className="relative w-full max-w-sm bg-white rounded-3xl p-6 shadow-2xl animate-in zoom-in-95 duration-300">
        <button
          onClick={() => setOpen(false)}
          className="absolute right-4 top-4 rounded-full p-1.5 text-stone-400 hover:bg-stone-100 transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-col items-center text-center space-y-4 pt-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 shadow-inner shadow-amber-900/10">
            <Sparkles className="h-8 w-8 text-white" />
          </div>

          <div className="space-y-1">
            <h2 className="text-xl font-bold text-stone-900">
              欢迎窈歌论坛作家 <br/> <span className="text-amber-700">@{username}</span>
            </h2>
            <p className="text-sm font-medium text-stone-500">
              论坛账号连接成功，已为您同步积分
            </p>
          </div>

          <div className="w-full rounded-2xl border border-amber-200/60 bg-amber-50/50 p-4 space-y-3 text-left">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-1.5 text-stone-600">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> 新手基础礼包
              </span>
              <span className="font-semibold text-stone-900">+{baseCredits} 点</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-1.5 text-stone-600">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" /> 论坛积分折算 <span className="text-[10px] text-stone-400">({forumScore}分)</span>
              </span>
              <span className="font-semibold text-stone-900">+{bonusCredits} 点</span>
            </div>
            <div className="h-px w-full bg-amber-200/60 my-2" />
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-900">当前可用额度</span>
              <span className="text-lg font-extrabold text-amber-700">{totalCredits}</span>
            </div>
          </div>

          <button
            onClick={() => setOpen(false)}
            className="w-full h-11 rounded-xl bg-stone-900 text-white font-semibold text-sm shadow-sm hover:bg-stone-800 transition-colors mt-2"
          >
            开始第一场沉浸创作
          </button>
        </div>
      </div>
    </div>
  )
}
