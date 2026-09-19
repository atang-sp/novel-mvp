'use client'

import { useState } from 'react'
import QuickStoryForm from './QuickStoryForm'
import AdvancedStoryForm from './AdvancedStoryForm'
import { Wand2, Zap } from 'lucide-react'

export default function StorySetupForm() {
  const [mode, setMode] = useState<'quick' | 'advanced'>('quick')

  return (
    <div className="space-y-8">
      {/* 创作模式切换器 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" role="group" aria-label="创作方式选择">
        <button
          type="button"
          aria-pressed={mode === 'quick'}
          onClick={() => setMode('quick')}
          className={`relative rounded-2xl border-2 p-5 text-left transition-all ${
            mode === 'quick'
              ? 'border-stone-950 bg-stone-950 text-white shadow-lg shadow-stone-950/10'
              : 'border-stone-200/90 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50/70 shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${mode === 'quick' ? 'bg-amber-500/20 text-amber-300' : 'bg-amber-100 text-amber-800'}`}>
                <Zap className="h-4 w-4" />
              </div>
              <span className="text-base sm:text-lg font-bold tracking-tight">快速灵感创作</span>
            </div>
            <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${mode === 'quick' ? 'bg-amber-400/20 text-amber-300 border border-amber-400/30' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
              推荐初次体验
            </span>
          </div>
          <p className={`text-xs sm:text-sm leading-relaxed ${mode === 'quick' ? 'text-stone-300' : 'text-stone-500'}`}>
            挑选喜欢的角色组合、文风与开篇情境，30 秒完成设定，马上开写第一章。
          </p>
        </button>

        <button
          type="button"
          aria-pressed={mode === 'advanced'}
          onClick={() => setMode('advanced')}
          className={`relative rounded-2xl border-2 p-5 text-left transition-all ${
            mode === 'advanced'
              ? 'border-stone-950 bg-stone-950 text-white shadow-lg shadow-stone-950/10'
              : 'border-stone-200/90 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50/70 shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${mode === 'advanced' ? 'bg-purple-500/20 text-purple-300' : 'bg-purple-100 text-purple-800'}`}>
                <Wand2 className="h-4 w-4" />
              </div>
              <span className="text-base sm:text-lg font-bold tracking-tight">进阶定制工坊</span>
            </div>
            <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${mode === 'advanced' ? 'bg-purple-400/20 text-purple-300 border border-purple-400/30' : 'bg-stone-100 text-stone-600'}`}>
              自由定制
            </span>
          </div>
          <p className={`text-xs sm:text-sm leading-relaxed ${mode === 'advanced' ? 'text-stone-300' : 'text-stone-500'}`}>
            参考或粘贴专属角色卡，自定义世界观大纲与复杂人物关系。
          </p>
        </button>
      </div>

      {/* 模式内容容器 */}
      <div id="quick-creation" hidden={mode !== 'quick'}>
        <QuickStoryForm />
      </div>
      <div id="advanced-creation" hidden={mode !== 'advanced'}>
        <AdvancedStoryForm />
      </div>
    </div>
  )
}
