'use client'

import AdvancedStoryForm from './AdvancedStoryForm'

export default function StorySetupForm() {
  return (
    <div className="space-y-8">
      {/* 统一入口：角色卡池抽卡与开局设定 */}
      <div className="relative">
        <AdvancedStoryForm />
      </div>
    </div>
  )
}
