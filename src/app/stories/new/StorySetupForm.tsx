'use client'

import QuickStoryForm from './QuickStoryForm'
import { Wand2, Zap } from 'lucide-react'

export default function StorySetupForm() {
  return (
    <div className="space-y-8">
      {/* 创作模式切换器 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" role="group" aria-label="创作方式选择">
        {/* 快速灵感创作卡片（当前主推） */}
        <div
          className="relative rounded-2xl border-2 border-stone-950 bg-stone-950 text-white p-5 text-left shadow-lg shadow-stone-950/10"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300">
                <Zap className="h-4 w-4" />
              </div>
              <span className="text-base sm:text-lg font-bold tracking-tight">快速灵感创作</span>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30">
              当前可用 · 深度体验
            </span>
          </div>
          <p className="text-xs sm:text-sm leading-relaxed text-stone-300">
            挑选角色羁绊、SP 专属文风与戏剧冲突开场，30 秒快速构建第一章核心走向。
          </p>
        </div>

        {/* 进阶定制工坊卡片（灰度化 · 敬请期待） */}
        <div
          aria-disabled="true"
          className="relative rounded-2xl border-2 border-dashed border-stone-200/90 bg-stone-50/70 p-5 text-left text-stone-400 cursor-not-allowed select-none opacity-75"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-200/70 text-stone-400">
                <Wand2 className="h-4 w-4" />
              </div>
              <span className="text-base sm:text-lg font-bold tracking-tight text-stone-500">进阶定制工坊</span>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-stone-200 text-stone-600 border border-stone-300/80">
              开发中 · 敬请期待
            </span>
          </div>
          <p className="text-xs sm:text-sm leading-relaxed text-stone-400">
            自定义复杂世界观、多角色性格小传与私密契约规程，正在紧锣密鼓打磨中。
          </p>
        </div>
      </div>

      {/* 快速创作表单 */}
      <div id="quick-creation">
        <QuickStoryForm />
      </div>
    </div>
  )
}

