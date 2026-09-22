'use client'

import { useState } from 'react'
import QuickStoryForm from './QuickStoryForm'
import AdvancedStoryForm from './AdvancedStoryForm'
import { Wand2, Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

export default function StorySetupForm() {
  const [activeTab, setActiveTab] = useState<'quick' | 'advanced'>('advanced')
  const t = useTranslations('StorySetupForm')

  return (
    <div className="space-y-8">
      {/* 创作模式切换器 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4" role="group" aria-label="{t('modeSelection')}">
        {/* 快速灵感创作卡片 */}
        <button
          type="button"
          onClick={() => setActiveTab('quick')}
          className={`relative rounded-2xl border-2 p-5 text-left transition-all duration-300 ${
            activeTab === 'quick'
              ? 'border-stone-950 bg-stone-950 text-white shadow-lg shadow-stone-950/10 scale-100'
              : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:bg-stone-50 scale-95 opacity-80'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${activeTab === 'quick' ? 'bg-amber-500/20 text-amber-300' : 'bg-stone-100 text-stone-500'}`}>
                <Zap className="h-4 w-4" />
              </div>
              <span className={`text-base sm:text-lg font-bold tracking-tight ${activeTab === 'quick' ? 'text-white' : 'text-stone-800'}`}>
                {t('quickMode')}
              </span>
            </div>
            {activeTab === 'quick' && (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30">
                {t('currentSelection')}
              </span>
            )}
          </div>
          <p className={`text-xs sm:text-sm leading-relaxed ${activeTab === 'quick' ? 'text-stone-300' : 'text-stone-500'}`}>
            {t('quickModeDesc')}
          </p>
        </button>

        {/* 角色卡工坊卡片 */}
        <button
          type="button"
          onClick={() => setActiveTab('advanced')}
          className={`relative rounded-2xl border-2 p-5 text-left transition-all duration-300 ${
            activeTab === 'advanced'
              ? 'border-stone-950 bg-stone-950 text-white shadow-lg shadow-stone-950/10 scale-100'
              : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:bg-stone-50 scale-95 opacity-80'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${activeTab === 'advanced' ? 'bg-amber-500/20 text-amber-300' : 'bg-stone-100 text-stone-500'}`}>
                <Wand2 className="h-4 w-4" />
              </div>
              <span className={`text-base sm:text-lg font-bold tracking-tight ${activeTab === 'advanced' ? 'text-white' : 'text-stone-800'}`}>
                {t('advancedMode')}
              </span>
            </div>
            {activeTab === 'advanced' && (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 flex items-center gap-1">
                <span className="relative flex h-2 w-2"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span><span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span></span>
                {t('newRelease')}
              </span>
            )}
          </div>
          <p className={`text-xs sm:text-sm leading-relaxed ${activeTab === 'advanced' ? 'text-stone-300' : 'text-stone-500'}`}>
            {t('advancedModeDesc')}
          </p>
        </button>
      </div>

      {/* 表单渲染区 */}
      <div className="relative mt-8">
        {activeTab === 'quick' ? <QuickStoryForm /> : <AdvancedStoryForm />}
      </div>
    </div>
  )
}

