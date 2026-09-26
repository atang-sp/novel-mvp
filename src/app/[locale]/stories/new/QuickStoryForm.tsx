'use client'

import { useState } from 'react'
import { useLocale } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { getQuickStoryPresets } from '@/lib/quick-story-presets'
import { createStoryForGeneration } from './actions'
import CreateStorySubmit from './CreateStorySubmit'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

export default function QuickStoryForm() {
  const locale = useLocale()
  const router = useRouter()
  const { pairings, styles, scenarios } = getQuickStoryPresets(locale)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      const result = await createStoryForGeneration(new FormData(event.currentTarget))
      if ('error' in result) throw new Error(result.error)
      router.push(`/stories/${result.id}?init=multi`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建小说失败，请重试。')
      setPending(false)
    }
  }

  return <form onSubmit={submit} className="space-y-5 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
    <input type="hidden" name="creationMode" value="quick" />
    <input type="hidden" name="language" value={locale} />
    <h2 className="text-lg font-bold">快速创作</h2>
    <p className="text-sm text-stone-600">选择角色关系、文风和场景，再用补充偏好调整设定。</p>
    <label className="block space-y-2 text-sm font-medium">角色关系
      <select name="pairingId" className="w-full rounded-lg border border-stone-300 p-3" required>{pairings.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
    </label>
    <label className="block space-y-2 text-sm font-medium">文风
      <select name="styleId" className="w-full rounded-lg border border-stone-300 p-3" required>{styles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
    </label>
    <label className="block space-y-2 text-sm font-medium">开场场景
      <select name="scenarioId" className="w-full rounded-lg border border-stone-300 p-3" required>{scenarios.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
    </label>
    <label className="block space-y-2 text-sm font-medium">书名（可选）<Input name="title" maxLength={160} placeholder="留空使用场景标题" /></label>
    <label className="block space-y-2 text-sm font-medium">补充偏好（可选）<Textarea name="notes" maxLength={12000} rows={4} placeholder="写下想修改的剧情、设定和边界" /></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!pending && <><CreateStorySubmit /><p className="text-center text-xs text-stone-500">第一章分三阶段生成，每阶段预留 1 点；有输出后结算消耗，零输出退回预留。中断时正文保存在草稿中。</p></>}
    {pending && <p role="status">正在创建小说并进入三阶段生成…</p>}
  </form>
}
