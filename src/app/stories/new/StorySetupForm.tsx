'use client'

import { useState } from 'react'
import QuickStoryForm from './QuickStoryForm'
import AdvancedStoryForm from './AdvancedStoryForm'

export default function StorySetupForm() {
  const [mode, setMode] = useState<'quick' | 'advanced'>('quick')
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3" role="group" aria-label="创作方式">
        {([
          { id: 'quick', title: '快速创作', description: '选类型和风格，马上开写' },
          { id: 'advanced', title: '进阶创作', description: '参考角色卡，自定义世界与人物' },
        ] as const).map(item => (
          <button key={item.id} type="button" aria-pressed={mode === item.id} onClick={() => setMode(item.id)} aria-controls={`${item.id}-creation`}
            className={`rounded-xl border p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-700 ${mode === item.id ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-200 text-stone-600 hover:bg-stone-50'}`}>
            <span className="block font-medium">{item.title}</span>
            <span className="mt-1 block text-xs opacity-75">{item.description}</span>
          </button>
        ))}
      </div>
      <div id="quick-creation" hidden={mode !== 'quick'}><QuickStoryForm /></div>
      <div id="advanced-creation" hidden={mode !== 'advanced'}><AdvancedStoryForm /></div>
    </div>
  )
}
